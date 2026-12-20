import { describe, it, expect } from 'vitest';
import { packGameBin, packGameBinCompressed, packGameBinForPlay, PACK_VERSION_COMPRESSED } from '../src/features/publish/pack';
import { encodeChunk } from '../src/features/publish/chunkCodec';
import { decodeChunk } from '../src/player/chunkDecode';
import { convertTexturesToWebp, pngConvertible, pngKey, type WebpCache } from '../src/features/publish/losslessTextures';
import {
  unpackGameBin, inflateSceneGeometry, inflateTerrainData, readGameHeader, readChunkSet, collectSceneRefs,
  type ChunkLookup,
} from '../src/player/unpack';
import { bufferSource, blobSource, type GameSource } from '../src/player/gameSource';
import { packPayloads, inflatePayloads, type PayloadSink, type PayloadSource } from '../src/utils/payloads';

/**
 * A published game.bin is compressed, LOSSLESSLY (pack.ts layout version 2, publish/chunkCodec.ts and
 * player/chunkDecode.ts): whatever the player reads back from one must be exactly what the uncompressed pack
 * carries -- the manifest, every scene inflated, every texture's bytes. Pinned here against version 1, which the
 * other pack tests cover.
 */

/** A `side` x `side` grid of vertices: what meshoptimizer's codecs are for. */
function grid(side: number) {
  const positions: number[] = [], normals: number[] = [], texCoords: number[] = [], indices: number[] = [];
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    positions.push(x * 0.25, Math.sin(x * 0.3) * Math.cos(y * 0.2), y * 0.25);
    normals.push(0, 1, 0);
    texCoords.push(x / (side - 1), y / (side - 1));
  }
  for (let y = 0; y < side - 1; y++) for (let x = 0; x < side - 1; x++) {
    const i = y * side + x;
    indices.push(i, i + side, i + 1, i + 1, i + side, i + side + 1);
  }
  return { positions, normals, texCoords, indices };
}

const tri = () => ({ positions: [0, 0, 0, 2, 0, 0, 0, 2, 0], indices: [0, 1, 2] });
const model = (geometry: any) => ({ model: { geometry, material: { type: 'pbr' } }, children: [] });

const deflate = async (bytes: Uint8Array) => new Uint8Array(await new Response(
  new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());

/** An animation clip whose samplers are big enough to leave the manifest. */
function clip(name: string, frames: number) {
  const input = Array.from({ length: frames }, (_, i) => i / 30);
  const output = Array.from({ length: frames * 4 }, (_, i) => Math.fround(Math.sin(i * 0.01)));
  // A value float32 cannot hold: it must come back as the same double.
  output[3] = 0.1;
  return { name, duration: frames / 30, samplers: [{ input, output, interpolation: 'LINEAR' }], channels: [{ sampler: 0, target: { node: 'hips', path: 'rotation' } }] };
}

async function game(): Promise<any> {
  const heights = new Uint16Array(64).map((_, i) => i * 997);
  const skinned = {
    model: {
      geometry: tri(), material: { type: 'pbr' },
      jointIndices: new Float32Array([0, 1, 0, 0, 1, 2, 0, 0, 2, 3, 0, 0]),
      jointWeights: new Float32Array([1, 0, 0, 0, 0.5, 0.5, 0, 0, 0.25, 0.75, 0, 0]),
    },
    children: [],
  };
  const terrain = {
    terrain: { resolution: 8, heightFormat: 'u16', heightMin: 0, heightMax: 10, heightBytes: await deflate(new Uint8Array(heights.buffer)) },
    children: [],
  };
  const random = (n: number, seed: number) => new Uint8Array(n).map(() => (seed = (seed * 1103515245 + 12345) >>> 0) >>> 24);
  return {
    version: 2,
    entry: 'main',
    scenes: {
      main: { name: 'Main', scene: { name: 'root', children: [model(grid(48)), model(grid(48)), model(tri()), skinned, terrain] } },
      other: { name: 'Other', scene: { name: 'root', children: [model(grid(20))] } },
    },
    templates: [{ id: 't1', name: 'Crate', node: { name: 'Crate', children: [model(grid(20))] } }],
    animations: [clip('walk', 300), clip('blink', 4)],
    modelAnimations: { hero: ['walk'] },
    assets: [{ id: 'rig', type: 'rig', data: { skin: { joints: [{ name: 'hips', inverseBindMatrix: Array.from({ length: 16 }, (_, i) => (i % 5 ? 0 : 1)) }] } } }],
    config: { graphics: { clearColor: [0, 0, 0, 1] } },
    textureBytes: [{ id: 'noise.jpg', mime: 'image/jpeg', bytes: random(5000, 7), config: { wrap: 'repeat' } }],
    soundBytes: [{ id: 'hit.ogg', mime: 'audio/ogg', bytes: random(3000, 11), settings: {} }],
    giBakes: [{ id: 'gi', bytes: new Uint8Array(2000).map((_, i) => i % 7) }],
  };
}

/** Typed arrays as plain arrays, so two inflated trees compare by value. */
function plain(x: any): any {
  if (ArrayBuffer.isView(x)) return Array.from(x as any);
  if (Array.isArray(x)) return x.map(plain);
  if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, plain(v)]));
  return x;
}

/** A scene inflated by a lookup, chunk refs left out (they say where bytes are, which the two layouts differ in). */
async function inflated(scene: any, lookup: ChunkLookup): Promise<any> {
  const copy = structuredClone(scene);
  inflateSceneGeometry(copy, lookup);
  await inflateTerrainData(copy, lookup);
  return plain(copy);
}

const sources = (file: Uint8Array): [string, GameSource][] => [
  ['buffer', bufferSource(file.slice().buffer)],
  ['blob', blobSource(new Blob([file as BlobPart]))],
];

describe('a compressed game.bin', () => {
  it('reads back exactly what the uncompressed pack carries, and is smaller', async () => {
    const v1 = new Uint8Array(packGameBin(await game()).buffer);
    const { buffer, stats } = await packGameBinCompressed(await game(), encodeChunk);
    const v2 = new Uint8Array(buffer);
    expect(new DataView(buffer).getUint32(8, true)).toBe(PACK_VERSION_COMPRESSED);
    expect(v2.byteLength).toBeLessThan(v1.byteLength * 0.8);
    expect(stats.decodedBytes).toBeGreaterThan(stats.bytes);

    const whole = unpackGameBin(v1.slice().buffer);
    for (const [kind, source] of sources(v2)) {
      const header = await readGameHeader(source);
      const m = header.manifest;
      // The payloads that left the manifest are back, value for value (the double in a clip included).
      expect(m.animations, kind).toEqual(whole.manifest.animations);
      expect((m.animations as any)[0].samplers[0].output[3], kind).toBe(0.1);
      expect(m.assets, kind).toEqual(whole.manifest.assets);
      expect(m.modelAnimations, kind).toEqual(whole.manifest.modelAnimations);
      expect(m.config, kind).toEqual(whole.manifest.config);
      expect(Object.keys(m.geometries), kind).toEqual(Object.keys(whole.manifest.geometries));

      for (const name of Object.keys(m.scenes)) {
        const scene = m.scenes[name].scene;
        const set = await readChunkSet(source, header, collectSceneRefs(scene, m));
        expect(await inflated(scene, set), `${kind} ${name}`).toEqual(await inflated(whole.manifest.scenes[name].scene, whole));
      }
      for (const [i, t] of (m.templates ?? []).entries()) {
        const set = await readChunkSet(source, header, collectSceneRefs(t.node, m, { data: false }));
        expect(await inflated(t.node, set), kind).toEqual(await inflated(whole.manifest.templates![i].node, whole));
      }

      // Textures, sounds and GI bakes are stored as they are: read straight by range, as boot.tsx does.
      for (const [i, t] of m.textures.entries()) {
        expect(t.mime).toBe(whole.textures[i].mime);
        expect(Array.from(await source.read(header.blobStart + t.o, t.l)), kind).toEqual(Array.from(whole.textures[i].bytes));
      }
      for (const [i, s] of (m.sounds ?? []).entries())
        expect(Array.from(await source.read(header.blobStart + s.o, s.l)), kind).toEqual(Array.from(whole.sounds[i].bytes));
      const set = await readChunkSet(source, header, { chunks: [], giBakeIds: ['gi'] });
      expect(Array.from(set.giBakes[0].bytes), kind).toEqual(Array.from(whole.giBakes[0].bytes));
    }
  });

  it('compresses meshes with meshoptimizer, and names each codec on the reference', async () => {
    const { buffer } = await packGameBinCompressed(await game(), encodeChunk);
    const { manifest } = await readGameHeader(bufferSource(buffer));
    const big = Object.values(manifest.geometries).find(g => (g.positions?.u ?? 0) >= 48 * 48 * 12)!;
    expect(big.indices?.c).toBe('mi');
    expect(big.indices?.s).toBe(2);
    expect(['mv', 'z']).toContain(big.positions?.c);
    expect(big.positions!.l).toBeLessThan(big.positions!.u!);
    // Already-compressed data is stored as it is.
    expect((manifest.scenes.main.scene.children[4] as any).terrain.heightChunk.c).toBeUndefined();
  });

  it('is refused by the whole-file reader, which cannot wait for DEFLATE', async () => {
    const { buffer } = await packGameBinCompressed(await game(), encodeChunk);
    expect(() => unpackGameBin(buffer)).toThrow(/readGameHeader/);
  });

  it("is what Play in window writes, every chunk stored as it is and the numbers out of the manifest", async () => {
    const v1 = packGameBin(await game()).buffer;
    const { buffer } = await packGameBinForPlay(await game());
    expect(new DataView(buffer).getUint32(8, true)).toBe(PACK_VERSION_COMPRESSED);
    // The manifest as stored (DEFLATEd) and as read: the clip's numbers are in the payloads chunk, not its JSON,
    // whose one string would pass the engine's limit on a project with long clips.
    const storedLength = (b: ArrayBuffer) => new DataView(b).getUint32(12, true);
    const json = new TextDecoder().decode(await new Response(new Blob([new Uint8Array(buffer, 16, storedLength(buffer)) as BlobPart])
      .stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
    expect(json.length).toBeLessThan(storedLength(v1) / 4);
    const header = await readGameHeader(bufferSource(buffer));
    const whole = unpackGameBin(v1.slice(0));
    expect(header.manifest.animations).toEqual(whole.manifest.animations);
    for (const g of Object.values(header.manifest.geometries)) for (const ref of Object.values(g as Record<string, any>))
      if (ref && typeof ref === 'object' && 'o' in ref) expect(ref.c).toBeUndefined();
  });

  it('packs the same game to the same bytes', async () => {
    const a = new Uint8Array((await packGameBinCompressed(await game(), encodeChunk)).buffer);
    const b = new Uint8Array((await packGameBinCompressed(await game(), encodeChunk)).buffer);
    expect(a.byteLength).toBe(b.byteLength);
    expect(a.every((v, i) => v === b[i])).toBe(true);
  });
});

describe('chunk codecs', () => {
  const roundTrip = async (view: ArrayBufferView, how: Parameters<typeof encodeChunk>[1]) => {
    const e = await encodeChunk(view, how);
    const ref = { o: 0, l: e.bytes.byteLength, ...(e.c ? { c: e.c, u: e.u, s: e.s } : {}) };
    const back = await decodeChunk(e.bytes.slice(), ref);
    expect(Array.from(back)).toEqual(Array.from(new Uint8Array(view.buffer, view.byteOffset, view.byteLength)));
    return e;
  };

  it('decodes every codec to the exact bytes', async () => {
    const g = grid(40);
    expect((await roundTrip(new Uint16Array(g.indices), { kind: 'indices', size: 2 })).c).toBe('mi');
    expect((await roundTrip(new Uint32Array(g.indices), { kind: 'indices', size: 4 })).c).toBe('mi');
    expect((await roundTrip(new Float32Array(g.texCoords), { kind: 'vertices', stride: 8 })).c).toMatch(/^(mv|z)$/);
    expect((await roundTrip(new Float32Array(g.normals), { kind: 'vertices', stride: 12 })).c).toMatch(/^(mv|z)$/);
    expect((await roundTrip(new Uint8Array(4096).fill(3), { kind: 'bytes' })).c).toBe('z');
  });

  it('stores what would not shrink, what is too small, and what is already compressed', async () => {
    let seed = 1;
    const noise = new Uint8Array(4096).map(() => (seed = (seed * 1103515245 + 12345) >>> 0) >>> 24);
    expect((await roundTrip(noise, { kind: 'bytes' })).c).toBeUndefined();
    expect((await roundTrip(new Uint8Array(32), { kind: 'bytes' })).c).toBeUndefined();
    expect((await roundTrip(new Uint8Array(4096), { kind: 'store' })).c).toBeUndefined();
    // An offset view keeps its own bytes only.
    const backing = new Uint8Array(5000).fill(9);
    expect((await roundTrip(new Uint8Array(backing.buffer, 100, 4000), { kind: 'bytes' })).u).toBe(4000);
  });

  it('refuses a chunk it cannot decode, rather than handing back garbage', async () => {
    const e = await encodeChunk(new Uint8Array(4096).fill(1), { kind: 'bytes' });
    await expect(decodeChunk(e.bytes, { o: 0, l: e.bytes.byteLength, c: 'z', u: 4095 })).rejects.toThrow(/decoded to/);
    await expect(decodeChunk(e.bytes, { o: 0, l: e.bytes.byteLength, c: 'q' as any, u: 4096, s: 4 })).rejects.toThrow(/unknown codec/);
  });
});

describe('lossless WebP textures', () => {
  const png = (depth: number, colourType: number, chunks: string[] = ['IDAT']): Uint8Array => {
    const bytes = new Uint8Array(33 + chunks.length * 12);
    bytes.set([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A], 0);
    bytes.set([0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 8);
    bytes[24] = depth;
    bytes[25] = colourType;
    chunks.forEach((c, k) => { for (let i = 0; i < 4; i++) bytes[33 + k * 12 + 4 + i] = c.charCodeAt(i); });
    return bytes;
  };

  it('takes 8-bit PNGs with no colour profile (whether they are opaque is for their pixels to say)', () => {
    expect(pngConvertible(png(8, 2))).toBe(true);
    expect(pngConvertible(png(8, 3, ['PLTE', 'IDAT']))).toBe(true);
    expect(pngConvertible(png(8, 6))).toBe(true);
    expect(pngConvertible(png(8, 3, ['PLTE', 'tRNS', 'IDAT']))).toBe(true);
    expect(pngConvertible(png(16, 2))).toBe(false);
    expect(pngConvertible(png(16, 6))).toBe(false);
    for (const c of ['gAMA', 'iCCP', 'cHRM']) expect(pngConvertible(png(8, 2, [c, 'IDAT']))).toBe(false);
    expect(pngConvertible(new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0]))).toBeNull();
  });

  it('keys a PNG by its content', () => {
    const a = png(8, 2), b = png(8, 2);
    expect(pngKey(a)).toBe(pngKey(b));
    b[30] = 1;
    expect(pngKey(a)).not.toBe(pngKey(b));
  });

  it('uses a cached conversion, remembers what cannot convert, and leaves every other texture alone', async () => {
    const opaque = png(8, 2), deep = png(16, 6), jpeg = new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3]);
    const webp = new Uint8Array([1, 2, 3]);
    const store = new Map<string, Uint8Array | null>([[pngKey(opaque), webp]]);
    const cache: WebpCache = { get: async k => store.get(k), set: async (k, v) => { store.set(k, v); } };
    const textures = [
      { id: 'a.png', mime: 'image/png', bytes: opaque },
      { id: 'b.png', mime: 'image/png', bytes: deep },
      { id: 'c.jpg', mime: 'image/jpeg', bytes: jpeg },
      { id: 'd.png', mime: 'image/png', bytes: png(8, 0) },
    ];
    const saved = await convertTexturesToWebp(textures, cache);
    expect(saved).toBe(opaque.byteLength - webp.byteLength);
    expect(textures[0]).toMatchObject({ mime: 'image/webp', bytes: webp });
    expect(textures[1]).toMatchObject({ mime: 'image/png', bytes: deep });
    expect(textures[2]).toMatchObject({ mime: 'image/jpeg', bytes: jpeg });
    // No canvas here (Node): the grey PNG cannot be encoded, and the cache says so for next time.
    expect(textures[3].mime).toBe('image/png');
    expect(store.get(pngKey(textures[3].bytes))).toBeNull();
    expect(store.has(pngKey(deep))).toBe(false);
  });
});

describe('payload markers', () => {
  // References are objects, as every real sink's are (a marker is told by its reference being truthy).
  const memorySink = () => {
    const stored: Uint8Array[] = [];
    const sink: PayloadSink<{ i: number }> = {
      minBytes: 0,
      deflate: false,
      add(view) { stored.push(new Uint8Array(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength))); return { i: stored.length - 1 }; },
      geometry: record => record,
    };
    const source: PayloadSource<{ i: number }> = {
      bytes: r => stored[r.i],
      floats: r => new Float32Array(stored[r.i].buffer),
      u16: r => new Uint16Array(stored[r.i].buffer),
      u32: r => new Uint32Array(stored[r.i].buffer),
      geometry: () => undefined,
    };
    return { sink, source };
  };

  it('bring a float64 typed array back as one', async () => {
    const { sink, source } = memorySink();
    const values = new Float64Array([0.1, 0.2, 1 / 3]);
    const root = { model: { jointWeights: values, jointIndices: new Float32Array([1, 2]) } };
    await packPayloads([root], sink);
    await inflatePayloads([root], source);
    expect(root.model.jointWeights).toBeInstanceOf(Float64Array);
    expect(Array.from(root.model.jointWeights)).toEqual(Array.from(values));
    expect(root.model.jointIndices).toBeInstanceOf(Float32Array);
  });

  // A clip's keys are plain numbers in every file; Studio holds a library's long runs typed only to keep them off the
  // JavaScript heap (animationStore.ts typedAnimationKeys). So they pack as plain ones do, and come back plain.
  it("bring a clip's keys back as plain numbers, typed or not", async () => {
    const { sink, source } = memorySink();
    const values = new Float64Array([0.1, 0.2, 1 / 3]);
    const root = { clip: { samplers: [{ input: values, output: new Float32Array([1, 2]) }] } };
    await packPayloads([root], sink);
    expect(JSON.stringify(root)).not.toContain('"t"');
    await inflatePayloads([root], source);
    const [s] = root.clip.samplers as any[];
    expect(Array.isArray(s.input) && Array.isArray(s.output)).toBe(true);
    expect(s.input).toEqual(Array.from(values));
    expect(s.output).toEqual([1, 2]);
  });
});
