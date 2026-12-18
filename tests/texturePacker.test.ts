import { describe, expect, it } from 'vitest';
import { TexturePacker, PackSpec } from '../src/graphics/systems/texturePacker';

/**
 * The packed texture's WRAP MODE belongs to the caller, not to whichever source happens to be first.
 *
 * A pack is sampled at the CALLER's tiling, and its sources' own wrap modes say nothing about that.
 * `Texture` defaults to `clamp`; a terrain layer samples its pack at `baseUv * u_tiling{i}` with tiling
 * typically 20-50. Inheriting `clamp` therefore showed one instance of the normal+height in the first
 * tile and a stretched edge texel across the whole rest of the terrain — the height appearing tens of
 * times larger than the albedo beside it, which repeats. That is the "way too big / doesn't align with
 * the other maps" report, and nothing about the source textures looks wrong when you inspect them.
 *
 * The key matters as much as the field: the wrap mode is baked into the output's sampler, so without it
 * in the key the first caller to request a given source/channel combination silently decides the mode
 * for every later one.
 */

const specKey = (spec: PackSpec): string => (TexturePacker.Instance as any)._specKey(spec);

const base = (): PackSpec => ({
    r: { textureId: 'normal', channel: 0 },
    g: { textureId: 'normal', channel: 1 },
    b: { textureId: 'normal', channel: 2 },
    a: { textureId: 'height', channel: 0 },
});

describe('the cache key', () => {
    it('separates two specs that differ only in wrapping', () => {
        expect(specKey({ ...base(), wrapping: 'repeat' }))
            .not.toBe(specKey({ ...base(), wrapping: 'clamp' }));
    });

    it('is stable for the same spec', () => {
        expect(specKey({ ...base(), wrapping: 'repeat' })).toBe(specKey({ ...base(), wrapping: 'repeat' }));
    });

    it('distinguishes an unstated wrapping from a stated one', () => {
        // "inherit from the sources" and "repeat" can resolve to different textures, so they cannot
        // share a cache entry even when the sources are identical.
        expect(specKey(base())).not.toBe(specKey({ ...base(), wrapping: 'repeat' }));
    });

    it('still separates different sources and channels', () => {
        const other = { ...base(), a: { textureId: 'height2', channel: 0 } } as PackSpec;
        expect(specKey(base())).not.toBe(specKey(other));
        const chan = { ...base(), a: { textureId: 'height', channel: 1 } } as PackSpec;
        expect(specKey(base())).not.toBe(specKey(chan));
    });

    it('separates a constant channel from a sourced one', () => {
        const flat = { ...base(), a: { constant: 0.0, ignored: true } } as PackSpec;
        expect(specKey(base())).not.toBe(specKey(flat));
    });
});

describe('terrain states its wrap mode rather than inheriting it', () => {
    it("asks for repeat, for both of a surface's packs", async () => {
        // A landscape surface is tiled across the whole terrain, so its packs must repeat; inheriting a
        // source's clamp would show one tile and a stretched edge over the rest. The specs are built in
        // terrain/terrainSurfaceArrays.ts and baked into array layers.
        const { albedoPackSpec, normalPackSpec } = await import('../src/terrain/terrainSurfaceArrays');
        const surface = { albedoId: 'a', aoId: null, normalId: 'n', heightId: 'h', invertHeight: false,
                          color: [1, 1, 1], metallic: 0, roughness: 1, tiling: 20 };
        expect(albedoPackSpec(surface).wrapping).toBe('repeat');
        expect(normalPackSpec(surface).wrapping).toBe('repeat');
    });
});

describe('a pack of streamed textures', () => {
    it('is baked again once a source takes finer levels, and never from one with no levels yet', async () => {
        const { NullDevice } = await import('../src/graphics/rhi/null/nullDevice');
        const { device, setDevice } = await import('../src/graphics/rhi/deviceHandle');
        const { Texture } = await import('../src/graphics/texture');
        const { TextureManager } = await import('../src/graphics/systems/textureManager');
        const saved = device;
        setDevice(new NullDevice());
        try {
            const chain = (t: InstanceType<typeof Texture>, base: number) => t.setCompressedChain(64, 64, base,
                Array.from({ length: 5 - base }, (_, i) => new Uint8Array(Math.max(1, (64 >> (base + i)) / 4) ** 2 * 16)));
            const rough = new Texture({ format: 'bc7-rgba-unorm', mipMap: true });
            const metal = new Texture({ format: 'bc7-rgba-unorm', mipMap: true });
            TextureManager.Instance.addTexture(rough, 'stream-rough');
            TextureManager.Instance.addTexture(metal, 'stream-metal');
            const spec: PackSpec = {
                r: { constant: 1, ignored: true }, g: { textureId: 'stream-rough', channel: 0 },
                b: { textureId: 'stream-metal', channel: 0 }, a: { constant: 1, ignored: true },
            };
            const packer = TexturePacker.Instance as any;
            const bakes: string[] = [];
            const realBake = packer._bake;
            // The bake itself needs a GPU; what is under test is when it happens.
            packer._bake = function (key: string, s: PackSpec, _sources: string[], frame: number) {
                const texture = new Texture({ mipMap: false });
                bakes.push(key);
                TextureManager.Instance.addTexture(texture, 'packed-test');
                this._cache.set(key, { id: 'packed-test', texture, lastFrame: frame, residency: this._specResidency(s) });
                return 'packed-test';
            };
            try {
                rough.allocateCompressed(64, 64, 5);   // sized, nothing written
                chain(metal, 2);
                expect(TexturePacker.Instance.resolve(spec, 1)).toBeNull();
                chain(rough, 2);
                expect(TexturePacker.Instance.resolve(spec, 2)).toBe('packed-test');
                expect(TexturePacker.Instance.resolve(spec, 3)).toBe('packed-test');
                expect(bakes).toHaveLength(1);
                chain(rough, 0);   // the whole chain arrived
                expect(TexturePacker.Instance.resolve(spec, 4)).toBe('packed-test');
                expect(bakes).toHaveLength(2);
            } finally {
                packer._bake = realBake;
                packer._cache.clear();
                for (const id of ['stream-rough', 'stream-metal', 'packed-test']) TextureManager.Instance.removeTexture(id);
            }
        } finally {
            setDevice(saved as never);
        }
    });
});
