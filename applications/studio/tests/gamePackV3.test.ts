import { describe, it, expect } from 'vitest';
import {
  packGameBin, packGameBinCompressed, packGameBinV3, packGameBinV3ForPlay, storeChunks, PACK_VERSION_PACKED,
  type PackedGame,
} from '../src/features/publish/pack';
import { encodeChunk } from '../src/features/publish/chunkCodec';
import {
  readGameHeader, readSceneJson, readChunkSet, collectSceneRefs, inflateSceneGeometry, inflateTerrainData, sceneDeps,
  bootDeps, loadAnimationAssets, releaseAnimationAssets, unpackGameBin, type GameHeader,
} from '../src/player/unpack';
import { bufferSource, packsSource, type GameSource } from '../src/player/gameSource';
import { installElementModelAssets } from '../src/player/gameContent';
import { elementModelAssetResolver, setElementModelAssetResolver } from 'cleo';

/**
 * Layout version 3 (features/publish/pack.ts): an index whose scenes, templates and clips are records read when they
 * are needed, laid out by who needs them, inline or over pack files. Whatever the player reads back must be exactly
 * what version 1 carries; and a publish that leaves a scene alone must leave its packs as they were.
 */

function grid(side: number, lift = 0) {
  const positions: number[] = [], normals: number[] = [], texCoords: number[] = [], indices: number[] = [];
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    positions.push(x * 0.25, Math.sin(x * 0.3) * Math.cos(y * 0.2) + lift, y * 0.25);
    normals.push(0, 1, 0);
    texCoords.push(x / (side - 1), y / (side - 1));
  }
  for (let y = 0; y < side - 1; y++) for (let x = 0; x < side - 1; x++) {
    const i = y * side + x;
    indices.push(i, i + side, i + 1, i + 1, i + side, i + side + 1);
  }
  return { positions, normals, texCoords, indices };
}

const model = (geometry: any, modelId?: string) => ({
  type: 'model', model: { geometry, material: { type: 'pbr', textures: {} } }, children: [],
  ...(modelId ? { variables: { __modelId: { value: modelId } } } : {}),
});

const deflate = async (bytes: Uint8Array) => new Uint8Array(await new Response(
  new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());

const random = (n: number, seed: number) => new Uint8Array(n).map(() => (seed = (seed * 1103515245 + 12345) >>> 0) >>> 24);

function clip(name: string, frames: number) {
  const input = Array.from({ length: frames }, (_, i) => i / 30);
  const output = Array.from({ length: frames * 4 }, (_, i) => Math.fround(Math.sin(i * 0.01)));
  output[3] = 0.1;
  return { name, duration: frames / 30, samplers: [{ input, output, interpolation: 'LINEAR' }], channels: [{ sampler: 0, target: { node: 'hips', path: 'rotation' } }] };
}

/** An application of three scenes: two share a mesh, one has a landscape, the boot set has a template and a sound. */
async function game(options: { otherLift?: number } = {}): Promise<any> {
  const heights = new Uint16Array(64).map((_, i) => i * 997);
  const terrain = {
    type: 'terrain',
    terrain: { resolution: 8, heightFormat: 'u16', heightMin: 0, heightMax: 10, heightBytes: await deflate(new Uint8Array(heights.buffer)) },
    children: [],
  };
  return {
    version: 2,
    entry: 'main',
    scenes: {
      main: { name: 'Main', scene: { name: 'root', children: [model(grid(40), 'hero'), model(grid(12)), terrain] }, render: { exposure: 1 } },
      other: { name: 'Other', scene: { name: 'root', children: [model(grid(12)), model(grid(30, options.otherLift ?? 0))] } },
      third: { name: 'Third', scene: { name: 'root', children: [model(grid(36, 2))] } },
    },
    templates: [{ id: 't1', name: 'Crate', node: { name: 'Crate', children: [model(grid(20, 5))] } }],
    animations: [{ id: 'walk', name: 'Walk', clips: [clip('walk', 300)], sourceSkin: { joints: [] } }],
    modelAnimations: { hero: ['walk'] },
    assets: { materials: { brass: { type: 'pbr', textures: { baseColorTexture: 'brass.jpg' } } } },
    config: { graphics: { clearColor: [0, 0, 0, 1] } },
    textureBytes: [
      { id: 'main.jpg', mime: 'image/jpeg', bytes: random(5000, 7), config: {} },
      { id: 'other.jpg', mime: 'image/jpeg', bytes: random(4000, 9), config: {} },
      { id: 'brass.jpg', mime: 'image/jpeg', bytes: random(3000, 3), config: {} },
    ],
    soundBytes: [{ id: 'hit.ogg', mime: 'audio/ogg', bytes: random(3000, 11), settings: {} }],
    shaderLibrary: { 'pbr.wgsl': { base: { text: 'fn main() {}' } } },
    uiTextures: ['main.jpg'],
    deps: {
      boot: { textures: ['brass.jpg'], sounds: ['hit.ogg'], animations: [] },
      scenes: {
        main: { textures: ['main.jpg'], sounds: [], animations: ['walk'] },
        other: { textures: ['other.jpg'], sounds: [] },
        third: {},
      },
    },
  };
}

/** A source over a packed game's files, from memory. */
function sourceOf(packed: PackedGame): { index: GameSource; open: (packs: readonly any[]) => GameSource; reads: Map<string, number> } {
  const files = new Map(packed.packs.map(p => [p.file, p.bytes]));
  const reads = new Map<string, number>();
  return {
    index: bufferSource(packed.buffer),
    reads,
    open: packs => packsSource(packs, pack => {
      const bytes = files.get(pack.file);
      if (!bytes) throw new Error(`no ${pack.file}`);
      const inner = bufferSource(bytes.slice().buffer, false);
      return {
        ...inner,
        readMany: async ranges => { reads.set(pack.file, (reads.get(pack.file) ?? 0) + 1); return (await inner.readMany(ranges)).map(b => b.slice()); },
        read: async (o, l) => { reads.set(pack.file, (reads.get(pack.file) ?? 0) + 1); return (await inner.read(o, l)).slice(); },
        ownsReads: true,
      };
    }),
  };
}

/** Scene `id` read and inflated from `header`, as the player builds it (geometry and landscape put back). */
async function inflatedScene(header: GameHeader, id: string): Promise<any> {
  const json = await readSceneJson(header, id);
  const chunks = await readChunkSet(header.source, header, collectSceneRefs(json, header.manifest));
  inflateSceneGeometry(json, chunks);
  await inflateTerrainData(json, chunks);
  return json;
}

/** Every typed array in a tree as a plain array, for comparing what two readers put back. */
const plain = (v: any): any => JSON.parse(JSON.stringify(v, (_k, x) => (ArrayBuffer.isView(x) ? Array.from(x as any) : x)));

describe('layout version 3', () => {
  it('reads back, inline, the scenes, templates, textures and clips version 1 carries', async () => {
    const reference = unpackGameBin(packGameBin(await game()).buffer);
    const { buffer } = await packGameBinV3(await game(), storeChunks, { maxPack: false });
    const header = await readGameHeader(bufferSource(buffer));
    expect(header.manifest.version).toBe(PACK_VERSION_PACKED);
    expect(header.manifest.packs).toBeUndefined();
    // The boot record is back on the manifest: the templates and the asset table, and the shader library.
    expect(header.manifest.templates?.map(t => t.name)).toEqual(['Crate']);
    expect(header.manifest.assets).toEqual(reference.manifest.assets);
    expect(header.manifest.shaders).toEqual({ 'pbr.wgsl': { base: { text: 'fn main() {}' } } });
    // A scene's body is not in the index.
    expect(header.manifest.scenes.main.scene).toBeUndefined();
    expect(header.manifest.scenes.main.render).toEqual({ exposure: 1 });
    for (const id of ['main', 'other', 'third']) {
      const ours = await inflatedScene(header, id);
      const json = structuredClone(reference.manifest.scenes[id].scene);
      inflateSceneGeometry(json, reference);
      await inflateTerrainData(json, reference);
      expect(plain(ours)).toEqual(plain(json));
    }
    for (const t of reference.textures) {
      const ours = header.manifest.textures.find(x => x.id === t.id)!;
      expect([...await header.source.read(header.blobStart + ours.o, ours.l)]).toEqual([...t.bytes]);
    }
  });

  it('keeps what each scene and the boot set need, and the textures UI images show', async () => {
    const { buffer } = await packGameBinV3(await game(), storeChunks, { maxPack: false });
    const header = await readGameHeader(bufferSource(buffer));
    expect(sceneDeps(header, 'main')).toEqual({ textures: ['main.jpg'], sounds: [], animations: ['walk'] });
    expect(bootDeps(header)).toEqual({ textures: ['brass.jpg'], sounds: ['hit.ogg'], animations: [] });
    expect(header.manifest.uiTextures).toEqual(['main.jpg']);
  });

  it('loads everything at start for data that does not say what each scene needs', async () => {
    // projectGameData's (the NetSync host's example builds): no deps, no uiTextures.
    const data = await game();
    delete data.deps;
    delete data.uiTextures;
    data.scenes.main.scene.children.push({ type: 'uiImage', ui: { textureId: 'other.jpg' }, children: [] });
    const { buffer } = await packGameBinV3(data, storeChunks, { maxPack: false });
    const header = await readGameHeader(bufferSource(buffer));
    expect(bootDeps(header)).toEqual({ textures: ['main.jpg', 'other.jpg', 'brass.jpg'], sounds: ['hit.ogg'], animations: ['walk'], giBakes: [] });
    expect(sceneDeps(header, 'main')).toEqual({});
    expect(header.manifest.uiTextures).toEqual(['other.jpg']);
  });

  it('reads an animation asset\'s clips when asked, and lets them go', async () => {
    const { buffer } = await packGameBinV3(await game(), storeChunks, { maxPack: false });
    const header = await readGameHeader(bufferSource(buffer));
    const walk = header.manifest.animations!.find(a => a.id === 'walk')!;
    expect(walk.clips).toBeUndefined();
    await loadAnimationAssets(header, ['walk']);
    expect(walk.clips?.[0].name).toBe('walk');
    expect(walk.clips?.[0].samplers[0].output[3]).toBe(0.1);
    releaseAnimationAssets(header, ['walk']);
    expect(walk.clips).toBeUndefined();
    expect(walk.name).toBe('Walk');
  });

  it('spreads the blob over pack files no larger than maxPack, and reads the same through them', async () => {
    const maxPack = 4096;
    const packed = await packGameBinV3(await game(), storeChunks, { maxPack });
    expect(packed.packs.length).toBeGreaterThan(3);
    for (const p of packed.packs) {
      expect(p.file).toMatch(/^packs\/[0-9a-f]{20}\.bin$/);
      expect(p.bytes.byteLength).toBeLessThanOrEqual(maxPack);
    }
    const inline = await readGameHeader(bufferSource((await packGameBinV3(await game(), storeChunks, { maxPack: false })).buffer));
    const { index, open } = sourceOf(packed);
    const header = await readGameHeader(index, null, { openPacks: open });
    expect(header.manifest.packs?.length).toBeGreaterThan(0);
    for (const id of ['main', 'other', 'third']) expect(plain(await inflatedScene(header, id))).toEqual(plain(await inflatedScene(inline, id)));
    // A texture larger than a pack is cut across packs and read back joined.
    const big = header.manifest.textures.find(t => t.id === 'main.jpg')!;
    expect(big.l).toBe(5000);
    expect([...await header.source.read(big.o, big.l)]).toEqual([...(await game()).textureBytes[0].bytes]);
    const blob = await header.source.readBlob(big.o, big.l, 'image/jpeg');
    expect(blob.size).toBe(5000);
  });

  it('reads one scene from the packs that hold it, not every pack', async () => {
    const packed = await packGameBinV3(await game(), storeChunks, { maxPack: 16 * 1024 });
    const { index, open, reads } = sourceOf(packed);
    const header = await readGameHeader(index, null, { openPacks: open });
    reads.clear();
    await inflatedScene(header, 'third');
    expect(reads.size).toBeGreaterThan(0);
    expect(reads.size).toBeLessThan(new Set(header.manifest.packs!.map(p => p.file)).size / 2);
  });

  it('names the same packs for the same application, and changes only an edited scene\'s', async () => {
    const opts = { maxPack: 64 * 1024 };
    const a = await packGameBinV3(await game(), storeChunks, opts);
    const b = await packGameBinV3(await game(), storeChunks, opts);
    expect(b.packs.map(p => p.file)).toEqual(a.packs.map(p => p.file));
    expect(new Uint8Array(b.buffer)).toEqual(new Uint8Array(a.buffer));
    // Scene "other" moves a mesh: its pack and the records' change, the rest stay.
    const c = await packGameBinV3(await game({ otherLift: 1 }), storeChunks, opts);
    const before = new Set(a.packs.map(p => p.file));
    const changed = c.packs.filter(p => !before.has(p.file));
    expect(changed.length).toBeGreaterThan(0);
    expect(changed.length).toBeLessThanOrEqual(2);
    expect(c.packs.length - changed.length).toBeGreaterThan(0);
  });

  it('fingerprints a packed game by its index, which names every pack', async () => {
    const opts = { maxPack: 64 * 1024 };
    const a = await readGameHeader(bufferSource((await packGameBinV3(await game(), storeChunks, opts)).buffer), null, { indexOnly: true });
    const b = await readGameHeader(bufferSource((await packGameBinV3(await game(), storeChunks, opts)).buffer), null, { indexOnly: true });
    const c = await readGameHeader(bufferSource((await packGameBinV3(await game({ otherLift: 1 }), storeChunks, opts)).buffer), null, { indexOnly: true });
    expect(a.manifest.contentHash).toMatch(/^[0-9a-f]{16}$/);
    expect(b.manifest.contentHash).toBe(a.manifest.contentHash);
    expect(c.manifest.contentHash).not.toBe(a.manifest.contentHash);
  });

  it('compresses as version 2 does, losslessly', async () => {
    const packed = await packGameBinV3(await game(), encodeChunk, { maxPack: 64 * 1024 });
    const { index, open } = sourceOf(packed);
    const header = await readGameHeader(index, null, { openPacks: open });
    const inline = await readGameHeader(bufferSource((await packGameBinV3ForPlay(await game())).buffer));
    for (const id of ['main', 'other', 'third']) expect(plain(await inflatedScene(header, id))).toEqual(plain(await inflatedScene(inline, id)));
  });

  it('refuses a packed game.bin without a way to its packs', async () => {
    const packed = await packGameBinV3(await game(), storeChunks);
    await expect(readGameHeader(bufferSource(packed.buffer))).rejects.toThrow(/pack files/);
  });

  it('reads versions 1 and 2 with a boot set that needs everything', async () => {
    for (const buffer of [packGameBin(await game()).buffer, (await packGameBinCompressed(await game(), storeChunks)).buffer]) {
      const header = await readGameHeader(bufferSource(buffer));
      expect(bootDeps(header).textures?.sort()).toEqual(['brass.jpg', 'main.jpg', 'other.jpg']);
      expect(bootDeps(header).sounds).toEqual(['hit.ogg']);
      expect(sceneDeps(header, 'main')).toEqual({});
      expect((await readSceneJson(header, 'main')).name).toBe('root');
    }
  });
});

describe('Element Model assets a binding names', () => {
  // The library's Element Models a Data Binding may show (utils/elementModelAssets.ts): each a record of its own, its
  // geometry in packs no scene and not the boot set reads, read when a binding first names it (player/gameContent.ts).
  const ranges = (count: number) => btoa(String.fromCharCode(...new Uint8Array(new Uint32Array([0, 0, count]).buffer)))
  const withModels = async () => {
    const data = await game()
    const duplex = grid(48, 7)
    data.elementModels = [
      { id: 'em-duplex', name: 'Duplex', node: { type: 'elementModel', name: 'Duplex', elementModel: {
        models: [{ geometry: duplex, material: { type: 'pbr', textures: {} } }], ranges: [ranges(duplex.indices.length)],
        elements: { globalIds: ['W1'], names: ['Wall'], types: ['IfcWall'], storey: [-1], storeys: [], properties: [null] }, origin: [0, 0, 0],
      } } },
    ]
    return { data, duplex }
  }

  it('packs each a record of its own, laid out apart from the scenes and the boot set, and reads it when asked', async () => {
    const { data, duplex } = await withModels()
    const packed = await packGameBinV3(data, storeChunks, { maxPack: 16 * 1024 })
    const { index, open, reads } = sourceOf(packed)
    const header = await readGameHeader(index, null, { openPacks: open })
    const entry = header.manifest.elementModels![0]
    expect(entry).toMatchObject({ id: 'em-duplex', name: 'Duplex' })
    expect(entry.node).toBeUndefined()
    expect(entry.body).toBeDefined()
    const atBoot = new Set(reads.keys())
    for (const id of ['main', 'other', 'third']) await inflatedScene(header, id)
    const byScenes = new Set(reads.keys())
    reads.clear()
    installElementModelAssets({ source: header.source, header, claimed: new Set() }, header.manifest)
    const read = await elementModelAssetResolver()!('Duplex') as any
    expect(Array.from(read.models[0].geometry.positions)).toEqual(duplex.positions.map(v => Math.fround(v)))
    expect(read.elements.types).toEqual(['IfcWall'])
    expect(read.ranges[0]).toBe(ranges(duplex.indices.length))
    // Its geometry lies in packs of its own: neither the boot set nor any scene read them.
    expect([...reads.keys()].some(file => !atBoot.has(file) && !byScenes.has(file))).toBe(true)
    expect(await elementModelAssetResolver()!('em-duplex')).not.toBeNull()
    expect(await elementModelAssetResolver()!('Bridge')).toBeNull()
    setElementModelAssetResolver(null)
  })

  it('keeps it inline in versions 1 and 2, read the same way', async () => {
    for (const pack of [async (d: any) => packGameBin(d).buffer, async (d: any) => (await packGameBinCompressed(d, storeChunks)).buffer]) {
      const { data, duplex } = await withModels()
      const header = await readGameHeader(bufferSource(await pack(data)))
      installElementModelAssets({ source: header.source, header, claimed: new Set() }, header.manifest)
      const read = await elementModelAssetResolver()!('em-duplex') as any
      expect(read.models[0].geometry.indices.length).toBe(duplex.indices.length)
      setElementModelAssetResolver(null)
    }
  })
})
