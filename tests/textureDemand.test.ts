import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { mat4, vec3 } from 'gl-matrix';
import { readKtx2Index } from '../src/graphics/ktx2/ktx2Index';
import { createInlineTranscoder, type BasisModule, type Ktx2Transcoder } from '../src/graphics/ktx2/transcoder';
import type { TextureFormat } from '../src/graphics/rhi/types';
import { NullDevice } from '../src/graphics/rhi/null/nullDevice';
import { device, setDevice } from '../src/graphics/rhi/deviceHandle';
import { Texture } from '../src/graphics/texture';
import { TextureManager } from '../src/graphics/systems/textureManager';
import { TextureStreamer, type Ktx2RangeSource } from '../src/graphics/streaming/textureStreamer';
import { measureTextureDemand, uvSpan } from '../src/graphics/render/textureDemand';
import { Geometry } from '../src/core/geometry';
import { Model } from '../src/graphics/model';
import { Material } from '../src/graphics/material';
import { ModelNode } from '../src/core/scene/nodes/modelNode';
import { Frustum } from '../src/core/frustum';

/**
 * Streaming by how large a texture is drawn (milestone 8): the renderer measures the screen pixels one uv unit covers
 * (render/textureDemand.ts), the streamer reads the level whose texels match them, and when what is wanted passes the
 * budget it asks every measured texture for a level coarser, a step at a time. The fixture is 1024x512 with 11 levels;
 * its preview (128 texels a side at most) is level 3.
 */

const FIXTURE = new Uint8Array(fs.readFileSync(path.join(__dirname, 'fixtures', 'ktx2', 'gradient-1024-etc1s.ktx2')));
const INDEX = readKtx2Index(FIXTURE);
const BC1 = { format: 'bc1-rgba-unorm' as TextureFormat, target: 'BC1_RGB' as const };
const source = (): Ktx2RangeSource => ({ read: async (o, l) => FIXTURE.slice(o, o + l) });
const bc1Texture = () => new Texture({ format: 'bc1-rgba-unorm', mipMap: true, flipY: true });

let transcoder: Ktx2Transcoder;
const before = { device: undefined as unknown };
beforeAll(async () => {
    const dir = path.join(__dirname, '..', 'src', 'graphics', 'ktx2', 'basis');
    const BASIS = createRequire(__filename)(path.join(dir, 'basis_transcoder.js')) as (o: object) => Promise<BasisModule>;
    const basis = await BASIS({ wasmBinary: fs.readFileSync(path.join(dir, 'basis_transcoder.wasm')) });
    basis.initializeBasis();
    transcoder = createInlineTranscoder(basis);
    before.device = device;
    const bc = new NullDevice();
    Object.defineProperty(bc, 'capabilities', { value: { ...bc.capabilities, compressedFormats: new Set<TextureFormat>(['bc1-rgba-unorm', 'bc3-rgba-unorm', 'bc7-rgba-unorm']) } });
    setDevice(bc);
});
afterAll(() => setDevice(before.device as never));

/** Pump a frame at a time; `each` runs before each frame's update (the renderer's measure). */
async function pump(streamer: TextureStreamer, frames: number, from: number, each?: (frame: number) => void): Promise<number> {
    let frame = from;
    for (let i = 0; i < frames; i++, frame++) {
        each?.(frame);
        streamer.update(frame);
        await new Promise(resolve => setTimeout(resolve, 0));
    }
    return frame;
}

/** A flat quad `size` units a side, its uvs 0..1 across it. */
function quad(size: number): Geometry {
    return new Geometry([0, 0, 0, size, 0, 0, size, size, 0, 0, size, 0], [], [0, 0, 1, 0, 1, 1, 0, 1], [0, 1, 2, 0, 2, 3]);
}

describe('uvSpan', () => {
    it('is the size one uv unit spans on the mesh', () => {
        expect(uvSpan(quad(2))).toBeCloseTo(2, 6);
        expect(uvSpan(quad(0.5))).toBeCloseTo(0.5, 6);
        expect(uvSpan(new Geometry([0, 0, 0, 1, 0, 0, 1, 1, 0], [], [], [0, 1, 2]))).toBe(0);   // no uvs
    });
});

describe('streaming by size on screen', () => {
    it('reads the level whose texels match the pixels it is drawn at, and finer ones as it comes closer', async () => {
        const streamer = new TextureStreamer(() => transcoder, { handheld: false });
        const texture = bc1Texture();
        streamer.add('wall', texture, INDEX, source(), BC1, () => {});
        // 256 pixels across one uv unit: 1024 texels / 256 = level 2.
        let frame = await pump(streamer, 15, 0, f => streamer.want(texture, 256, f));
        expect(texture.chainBase).toBe(2);
        expect(texture.width).toBe(256);
        // Closer: 1024 pixels across, level 0.
        frame = await pump(streamer, 15, frame, f => streamer.want(texture, 1024, f));
        expect(texture.chainBase).toBe(0);
        // Smaller than its preview on screen: its preview stands, never coarser.
        expect(streamer.stats().wantedBytes).toBeGreaterThan(0);
    });

    it('keeps the largest of several draws in a frame', async () => {
        const streamer = new TextureStreamer(() => transcoder, { handheld: false });
        const texture = bc1Texture();
        streamer.add('tiles', texture, INDEX, source(), BC1, () => {});
        await pump(streamer, 15, 0, f => { streamer.want(texture, 128, f); streamer.want(texture, 512, f); streamer.want(texture, 64, f); });
        expect(texture.chainBase).toBe(1);
    });

    it('asks every measured texture for a level coarser when they do not fit, and steps back when they do', async () => {
        const streamer = new TextureStreamer(() => transcoder, { handheld: false });
        const a = bc1Texture(), b = bc1Texture();
        streamer.add('a', a, INDEX, source(), BC1, () => {});
        streamer.add('b', b, INDEX, source(), BC1, () => {});
        const full = textureBytes(0), atLevel1 = textureBytes(1);
        // Room for one whole chain and one a level down, not two whole chains.
        streamer.budget = full + atLevel1 + 1024;
        const close = (f: number) => { streamer.want(a, 1024, f); streamer.want(b, 1024, f); a.lastDrawn = f; b.lastDrawn = f; };
        let frame = await pump(streamer, 40, 0, close);
        expect(streamer.stats().bias).toBe(1);
        expect([a.chainBase, b.chainBase]).toEqual([1, 1]);
        expect(streamer.stats().residentBytes).toBeLessThanOrEqual(streamer.budget);
        // Room for both with a margin (it steps back only once that fits in 85% of the budget, so it does not swing):
        // the bias steps back, and both take their whole chains.
        streamer.budget = Math.ceil((2 * full) / 0.85) + 1024;
        frame = await pump(streamer, 60, frame, close);
        expect(streamer.stats().bias).toBe(0);
        expect([a.chainBase, b.chainBase]).toEqual([0, 0]);
    });

    it('reads softer by the detail setting, and sharper only down to the whole chain', async () => {
        const streamer = new TextureStreamer(() => transcoder, { handheld: false });
        const texture = bc1Texture();
        streamer.add('soft', texture, INDEX, source(), BC1, () => {});
        streamer.detailBias = 1;
        let frame = await pump(streamer, 15, 0, f => streamer.want(texture, 512, f));
        expect(texture.chainBase).toBe(2);   // level 1 asked, one softer
        streamer.detailBias = -2;
        frame = await pump(streamer, 15, frame, f => streamer.want(texture, 512, f));
        expect(texture.chainBase).toBe(0);
    });

    it('keeps what it holds once out of view, and gives the surplus back to a texture in view that needs room', async () => {
        const streamer = new TextureStreamer(() => transcoder, { handheld: false });
        const near = bc1Texture(), far = bc1Texture();
        streamer.add('near', near, INDEX, source(), BC1, () => {});
        streamer.add('far', far, INDEX, source(), BC1, () => {});
        streamer.budget = textureBytes(0) + textureBytes(2) + 1024;
        // The far one first holds its whole chain while near is barely measured.
        let frame = await pump(streamer, 15, 0, f => { streamer.want(far, 1024, f); streamer.want(near, 128, f); far.lastDrawn = f; near.lastDrawn = f; });
        expect([far.chainBase, near.chainBase]).toEqual([0, 3]);
        // Now near is close and far is small on screen: far's surplus goes back, near takes its whole chain.
        frame = await pump(streamer, 40, frame, f => { streamer.want(far, 256, f); streamer.want(near, 1024, f); far.lastDrawn = f; near.lastDrawn = f; });
        expect(near.chainBase).toBe(0);
        expect(far.chainBase).toBe(2);
        expect(streamer.stats().residentBytes).toBeLessThanOrEqual(streamer.budget);
    });
});

describe('measureTextureDemand', () => {
    it('measures a model in view by its uv density, its scale, its distance and its tiling', () => {
        TextureManager.Instance.setTranscoder(transcoder);
        try {
            const { id } = TextureManager.Instance.addStreamedTexture(INDEX, source(), undefined, 'measured');
            const texture = TextureManager.Instance.getTexture(id)!;
            const material = Material.Default();
            material.textures.set('baseColorTexture', id);
            const node = new ModelNode('Wall', new Model(quad(1), material));
            node.setScale(vec3.fromValues(4, 4, 4));   // a 4-unit wall: one uv unit spans 4 units
            node.updateTransforms(null);
            const projection = mat4.perspective(mat4.create(), Math.PI / 2, 1, 0.1, 100);   // p[5] = 1
            const sphere = node.getBoundingSphere();
            const eye = vec3.fromValues(sphere.center[0], sphere.center[1], sphere.center[2] + sphere.radius + 2);   // 2 units from its nearest point
            const frustum = new Frustum();
            frustum.setFromViewProjection(mat4.multiply(mat4.create(), projection, mat4.lookAt(mat4.create(), eye, sphere.center, [0, 1, 0])));
            const seen: number[] = [];
            const streamer = TextureManager.Instance.streamer;
            const original = streamer.want.bind(streamer);
            streamer.want = (t, uvPixels, f) => { if (t === texture) seen.push(uvPixels); original(t, uvPixels, f); };
            try {
                // 1000 pixels high: 1000 * 1 / (2 * 2) = 250 pixels per unit at 2 units; one uv unit spans 4: 1000 pixels.
                measureTextureDemand([node], { frustum, eye, projection, heightPx: 1000, frame: 1 });
                expect(seen[0]).toBeCloseTo(1000, 0);
                // Tiled 4 times, a uv unit is a quarter the size on screen.
                material.properties.set('uvTransform', [4, 4, 0, 0]);
                measureTextureDemand([node], { frustum, eye, projection, heightPx: 1000, frame: 2 });
                expect(seen[1]).toBeCloseTo(250, 0);
                // Out of view: not measured.
                const away = vec3.fromValues(eye[0], eye[1], eye[2] + 10);
                const behind = new Frustum();
                behind.setFromViewProjection(mat4.multiply(mat4.create(), projection, mat4.lookAt(mat4.create(), away, [away[0], away[1], away[2] + 1], [0, 1, 0])));
                measureTextureDemand([node], { frustum: behind, eye: away, projection, heightPx: 1000, frame: 3 });
                expect(seen).toHaveLength(2);
            } finally {
                streamer.want = original;
                TextureManager.Instance.removeTexture(id);
            }
        } finally {
            TextureManager.Instance.setTranscoder(null);
        }
    });
});

/** BC1 bytes of the fixture's chain from `base` down. */
function textureBytes(base: number): number {
    let bytes = 0;
    for (let l = base; l < INDEX.levelCount; l++) bytes += Math.ceil(Math.max(1, INDEX.width >> l) / 4) * Math.ceil(Math.max(1, INDEX.height >> l) / 4) * 8;
    return bytes;
}
