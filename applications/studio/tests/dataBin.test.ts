import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { packDataBin, PACK_HEADER_BYTES, PLAYER_CONTRACT } from '../src/features/publish/pack';
import { unpackDataBin, inflateSceneGeometry, inflateTerrainData } from '../src/player/unpack';

/**
 * Round-trip contract for the `data.bin` container that publishing emits.
 *
 * This format exists to be read with zero parsing: the player maps typed arrays directly onto the
 * downloaded ArrayBuffer. That makes two classes of bug silent rather than loud — a misaligned or
 * mis-sized chunk yields plausible-looking garbage vertices instead of throwing, and a geometry that
 * aliases another instance's buffer only shows up as a mesh deforming when something else is scaled.
 * Both are covered below.
 */

const model = (geometry: any) => ({ model: { geometry, material: { type: 'blinn' } }, children: [] });

const cube = () => ({
  positions: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0],
  normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
  tangents: [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0],
  bitangents: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
  texCoords: [0, 0, 1, 0, 1, 1, 0, 1],
  indices: [0, 1, 2, 0, 2, 3],
});

/** An application-data object in the shape buildMultiSceneAppData produces. */
const appWith = (children: any[], textureBytes: any[] = []) => ({
  version: 2,
  entry: 'main',
  scenes: { main: { name: 'Main', scene: { name: 'root', children } } },
  config: { graphics: { clearColor: [0, 0, 0, 1] }, render: { exposure: 1 } },
  textureBytes,
});

describe('data.bin round-trip', () => {
  it('restores every vertex attribute byte-for-byte', () => {
    const source = cube();
    const { buffer } = packDataBin(appWith([model(cube())]));
    const app = unpackDataBin(buffer);

    const ref = Object.keys(app.manifest.geometries)[0];
    const geometry = app.geometryFor(ref)!;

    expect(Array.from(geometry.positions!)).toEqual(source.positions);
    expect(Array.from(geometry.normals!)).toEqual(source.normals);
    expect(Array.from(geometry.tangents!)).toEqual(source.tangents);
    expect(Array.from(geometry.bitangents!)).toEqual(source.bitangents);
    expect(Array.from(geometry.texCoords!)).toEqual(source.texCoords);
    expect(Array.from(geometry.indices!)).toEqual(source.indices);
  });

  it('carries scenes, entry and config through the manifest', () => {
    const { buffer } = packDataBin(appWith([model(cube())]));
    const { manifest } = unpackDataBin(buffer);

    expect(manifest.format).toBe('cleopak');
    expect(manifest.entry).toBe('main');
    expect(manifest.scenes.main.name).toBe('Main');
    expect(manifest.config.render.exposure).toBe(1);
  });

  // The player applies these as it starts each scene: a dungeon must not be seen through the exposure
  // of the valley it was entered from.
  it("carries each scene's own render settings", () => {
    const data: any = appWith([model(cube())]);
    data.scenes.main.render = { exposure: 2, pointShadowsEnabled: true };
    data.scenes.dungeon = { name: 'Dungeon', scene: { name: 'root', children: [] }, render: { exposure: 11.3 } };
    const { manifest } = unpackDataBin(packDataBin(data).buffer);
    expect(manifest.scenes.main.render).toEqual({ exposure: 2, pointShadowsEnabled: true });
    expect(manifest.scenes.dungeon.render.exposure).toBe(11.3);
  });

  // The stamp publishing checks against public/player/build.json before it ships a bundle, and the
  // player re-checks at boot. Without it a player built before a packer change renders the application wrong
  // in silence — which is exactly how a month-stale bundle published flat terrain and dead animation
  // fields. Not asserting a literal: the point is that the number travels, not what it currently is.
  it('stamps the player contract into the manifest', () => {
    const { buffer } = packDataBin(appWith([model(cube())]));
    expect(unpackDataBin(buffer).manifest.contract).toBe(PLAYER_CONTRACT);
  });

  it('replaces inline geometry with a ref and puts it back on inflate', () => {
    const data = appWith([model(cube())]);
    const { buffer } = packDataBin(data);

    // packDataBin mutates its input, exactly as packAssets did.
    const packedNode = data.scenes.main.scene.children[0] as any;
    expect(packedNode.model.geometry).toBeUndefined();
    expect(typeof packedNode.model.geometryRef).toBe('string');

    const app = unpackDataBin(buffer);
    const scene = app.manifest.scenes.main.scene;
    inflateSceneGeometry(scene, app);

    const node = (scene as any).children[0];
    expect(node.model.geometryRef).toBeUndefined();
    expect(node.model.geometry.positions).toBeInstanceOf(Float32Array);
    expect(node.model.material.type).toBe('blinn'); // untouched by the pack
  });

  it('dedupes identical geometries to one chunk and keeps distinct ones apart', () => {
    const different = { ...cube(), positions: [9, 9, 9, 1, 0, 0, 1, 1, 0, 0, 1, 0] };
    const { buffer } = packDataBin(appWith([model(cube()), model(cube()), model(different)]));
    const app = unpackDataBin(buffer);

    expect(Object.keys(app.manifest.geometries)).toHaveLength(2);

    const scene = app.manifest.scenes.main.scene as any;
    const refs = scene.children.map((c: any) => c.model.geometryRef);
    expect(refs[0]).toBe(refs[1]);
    expect(refs[0]).not.toBe(refs[2]);
  });

  it('aligns every chunk to 4 bytes so typed-array views are constructible', () => {
    // Odd-length texture payloads are the realistic way to knock the blob out of alignment.
    const textures = [
      { id: 't1', mime: 'image/png', config: { flipY: true }, bytes: new Uint8Array([1, 2, 3]) },
      { id: 't2', mime: 'image/jpeg', config: {}, bytes: new Uint8Array([4, 5, 6, 7, 8]) },
    ];
    const { buffer } = packDataBin(appWith([model(cube())], textures));
    const { manifest } = unpackDataBin(buffer);

    const manifestLength = new DataView(buffer).getUint32(12, true);
    const blobStart = (PACK_HEADER_BYTES + manifestLength + 3) & ~3;
    expect(blobStart % 4).toBe(0);

    for (const geometry of Object.values(manifest.geometries)) {
      for (const chunk of Object.values(geometry) as any[]) expect(chunk.o % 4).toBe(0);
    }
  });

  it('round-trips texture bytes with their mime and config', () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff]);
    const { buffer } = packDataBin(appWith([model(cube())], [
      { id: 'tex-a', mime: 'image/png', config: { flipY: true, wrapping: 'repeat' }, bytes: png },
    ]));
    const { textures } = unpackDataBin(buffer);

    expect(textures).toHaveLength(1);
    expect(textures[0].id).toBe('tex-a');
    expect(textures[0].mime).toBe('image/png');
    expect(textures[0].config).toEqual({ flipY: true, wrapping: 'repeat' });
    expect(Array.from(textures[0].bytes)).toEqual(Array.from(png));
  });

  it('ships a KTX2 texture with its level index, and its bytes as they were', () => {
    const ktx2 = new Uint8Array(readFileSync(path.join(__dirname, '../../../tests/fixtures/ktx2/gradient-uastc.ktx2')));
    const { buffer } = packDataBin(appWith([model(cube())], [
      { id: 'tex-k', mime: 'image/ktx2', config: { wrapping: 'repeat' }, bytes: ktx2 },
      // Named KTX2 but not one: no index, so the player treats it as any image.
      { id: 'tex-x', mime: 'image/ktx2', config: {}, bytes: new Uint8Array([1, 2, 3, 4]) },
    ]));
    const { textures, manifest } = unpackDataBin(buffer);
    const packed = manifest.textures.find(t => t.id === 'tex-k')!;
    expect(packed.ktx2).toMatchObject({ width: 256, height: 128, levelCount: 9, mode: 'uastc' });
    expect(packed.ktx2!.levels[0].offset + packed.ktx2!.levels[0].length).toBe(ktx2.byteLength);
    expect(manifest.textures.find(t => t.id === 'tex-x')!.ktx2).toBeUndefined();
    expect(Array.from(textures.find(t => t.id === 'tex-k')!.bytes)).toEqual(Array.from(ktx2));
  });

  it('narrows indices to 16 bits, and widens to 32 only when a mesh needs it', () => {
    const small = { ...cube(), indices: [0, 1, 2] };
    // 65535 is the primitive-restart index, so it is deliberately treated as out of 16-bit range.
    const large = { ...cube(), indices: [0, 1, 70000] };

    const packSmall = unpackDataBin(packDataBin(appWith([model(small)])).buffer);
    const packLarge = unpackDataBin(packDataBin(appWith([model(large)])).buffer);

    const only = (g: any) => Object.values(g.manifest.geometries)[0] as any;
    expect(only(packSmall).indices.bits).toBe(16);
    expect(only(packLarge).indices.bits).toBe(32);

    const refLarge = Object.keys(packLarge.manifest.geometries)[0];
    expect(Array.from(packLarge.geometryFor(refLarge)!.indices!)).toEqual([0, 1, 70000]);
  });

  it('gives each reference to a shared geometry its own array', () => {
    // Geometry.scale() writes into _positions in place and toFlat() does not copy a Float32Array, so
    // handing two instances the same view would let one scaled mesh deform the other.
    const { buffer } = packDataBin(appWith([model(cube()), model(cube())]));
    const app = unpackDataBin(buffer);
    const ref = Object.keys(app.manifest.geometries)[0];

    const first = app.geometryFor(ref)!;
    const second = app.geometryFor(ref)!;

    first.positions![0] = 123;
    expect(second.positions![0]).toBe(0);
    expect(second.positions!.buffer).not.toBe(first.positions!.buffer);
  });

  it('rejects a file that is not a Cleo pack', () => {
    expect(() => unpackDataBin(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 0, 0, 0, 0, 0, 0, 0, 0]).buffer))
      .toThrow(/Not a Cleo data.bin/);
    expect(() => unpackDataBin(new ArrayBuffer(4))).toThrow(/truncated/);
  });

  it('interns foliage prototype geometry, and dedupes the nested and flat copies of it', async () => {
    // The same mesh reaches the packer twice in two DIFFERENT shapes: the terrain material's foliage
    // rule carries it as nested tuples (utils/foliageRules.ts bakes it that way) while the scattered
    // layer carries the flat Model.serialize() form. Both must normalize to the same bytes, or the
    // dedup silently ships the mesh twice — and `new Float32Array(number[][])` would fill it with NaN.
    const flat = cube();
    const nested = {
      positions: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]],
      normals: [[0, 0, 1], [0, 0, 1], [0, 0, 1], [0, 0, 1]],
      tangents: [[1, 0, 0], [1, 0, 0], [1, 0, 0], [1, 0, 0]],
      bitangents: [[0, 1, 0], [0, 1, 0], [0, 1, 0], [0, 1, 0]],
      texCoords: [[0, 0], [1, 0], [1, 1], [0, 1]],
      indices: [0, 1, 2, 0, 2, 3],
    };
    const terrainNode = {
      terrain: {
        foliage: [{ kind: 'mesh', name: 'oak', models: [{ geometry: flat, material: {} }] }],
        layers: [{ material: { foliageInclude: [{ kind: 'mesh', name: 'oak', models: [{ geometry: nested, material: {} }] }] } }],
      },
      children: [],
    };

    const data = appWith([terrainNode]);
    const { buffer } = packDataBin(data);

    // One chunk for both copies, and no vertex arrays left in the scene trees at all. (The geometry
    // TABLE legitimately keys its chunk refs by attribute name, so only the scenes are checked.)
    const app = unpackDataBin(buffer);
    expect(Object.keys(app.manifest.geometries)).toHaveLength(1);
    expect(JSON.stringify(app.manifest.scenes).includes('"positions"')).toBe(false);

    const scene = app.manifest.scenes.main.scene as any;
    inflateSceneGeometry(scene, app);
    const t = scene.children[0].terrain;
    const fromLayer = t.foliage[0].models[0].geometry;
    const fromRule = t.layers[0].material.foliageInclude[0].models[0].geometry;

    expect(Array.from(fromLayer.positions)).toEqual(flat.positions);
    expect(Array.from(fromRule.positions)).toEqual(flat.positions);
    // Distinct arrays: FoliageLayer builds separate Model objects from each, and Geometry.scale()
    // writes positions in place.
    expect(fromRule.positions.buffer).not.toBe(fromLayer.positions.buffer);
  });

  it('round-trips deflated terrain heights and splat through the blob', async () => {
    const heights = new Uint16Array([0, 1234, 65535, 42, 7, 900, 12, 3]);
    const splat = new Uint8Array(64);
    for (let i = 0; i < 16; i++) { splat[i * 4] = 200; splat[i * 4 + 1] = 55; } // alpha stays 0 on purpose

    const deflate = async (bytes: Uint8Array) => new Uint8Array(await new Response(
      new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());

    const node = {
      terrain: {
        resolution: 3, splatRes: 4, heightFormat: 'u16', heightMin: 0, heightMax: 10,
        heightBytes: await deflate(new Uint8Array(heights.buffer)),
        splatBytes: await deflate(splat),
      },
      children: [],
    };

    const { buffer } = packDataBin(appWith([node]));
    const app = unpackDataBin(buffer);
    const scene = app.manifest.scenes.main.scene as any;
    await inflateTerrainData(scene, app);

    const t = scene.children[0].terrain;
    expect(Array.from(t.heightsU16)).toEqual(Array.from(heights));
    // Byte-exact including the zero alpha — the reason this is DEFLATE and not a canvas PNG encode.
    expect(Array.from(t.splatData)).toEqual(Array.from(splat));
    expect(t.splatChunk).toBeUndefined();
    expect(t.heightChunk).toBeUndefined();
  });

  it('leaves a terrain with only base64 payloads untouched (old data.bin still loads)', async () => {
    const node = { terrain: { heights: 'AAAA', splat: 'BBBB', splatRes: 2 }, children: [] };
    const { buffer } = packDataBin(appWith([node]));
    const app = unpackDataBin(buffer);
    const scene = app.manifest.scenes.main.scene as any;
    await inflateTerrainData(scene, app);

    expect(scene.children[0].terrain.heights).toBe('AAAA');
    expect(scene.children[0].terrain.splat).toBe('BBBB');
  });

  it('is dramatically smaller than the JSON it replaces', () => {
    // 3000 vertices of realistic float data — full-precision values (the case the format exists for),
    // which JSON.stringify writes as ~18-char decimal strings but the pack writes as 4 bytes each.
    const f = (i: number) => Math.sin(i) * 12.3456789;
    const big = {
      positions: Array.from({ length: 9000 }, (_, i) => f(i)),
      normals: Array.from({ length: 9000 }, (_, i) => f(i + 1)),
      tangents: Array.from({ length: 9000 }, (_, i) => f(i + 2)),
      bitangents: Array.from({ length: 9000 }, (_, i) => f(i + 3)),
      texCoords: Array.from({ length: 6000 }, (_, i) => f(i + 4)),
      indices: Array.from({ length: 3000 }, (_, i) => i),
    };
    const asJson = JSON.stringify(appWith([model(big)])).length;
    const asBin = packDataBin(appWith([model(big)])).buffer.byteLength;

    expect(asBin).toBeLessThan(asJson / 2);
  });
});

/**
 * `Model.serialize` writes vertex buffers and per-vertex bone data as TYPED arrays now (a plain number[]
 * costs 8 bytes an element and doubled every stored mesh). That is invisible to geometry, which was
 * already chunked — but a skinned model's `jointIndices`/`jointWeights` used to ride along in the
 * manifest JSON, where a typed array stringifies as `{"0":…}` and loads back as nothing. They are
 * chunked now, which is what PLAYER_CONTRACT 6 marks.
 */
describe('data.bin — skinned models and typed arrays', () => {
  const typedCube = () => ({
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    texCoords: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
  });

  const JOINTS = [0, 1, 0, 0, 1, 2, 0, 0, 2, 3, 0, 0, 3, 0, 0, 0];
  const WEIGHTS = [1, 0, 0, 0, 0.5, 0.5, 0, 0, 0.25, 0.75, 0, 0, 1, 0, 0, 0];

  const skinned = (typed: boolean) => ({
    model: {
      geometry: typed ? typedCube() : cube(),
      material: { type: 'pbr' },
      jointIndices: typed ? new Float32Array(JOINTS) : JOINTS.slice(),
      jointWeights: typed ? new Float32Array(WEIGHTS) : WEIGHTS.slice(),
      skin: { name: 'Armature', joints: [{ nodeIndex: 0, inverseBindMatrix: new Float32Array(16), parentIndex: -1 }] },
    },
    children: [],
  });

  it('packs typed geometry byte-for-byte', () => {
    const { buffer } = packDataBin(appWith([skinned(true)]));
    const app = unpackDataBin(buffer);
    const geometry = app.geometryFor(Object.keys(app.manifest.geometries)[0])!;
    expect(Array.from(geometry.positions!)).toEqual([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]);
    expect(Array.from(geometry.indices!)).toEqual([0, 1, 2, 0, 2, 3]);
  });

  it('restores bone data through the scene inflate', () => {
    const data = appWith([skinned(true)]);
    const { buffer } = packDataBin(data);
    const app = unpackDataBin(buffer);
    const scene = app.manifest.scenes.main.scene;
    inflateSceneGeometry(scene, app);

    const model = (scene as any).children[0].model;
    expect(Array.from(model.jointIndices)).toEqual(JOINTS);
    expect(Array.from(model.jointWeights)).toEqual(WEIGHTS);
    // The marker must be gone, or AnimatedModel.parse sees a field it does not know.
    expect(model.jointIndicesChunk).toBeUndefined();
    expect(model.jointWeightsChunk).toBeUndefined();
  });

  it('works the same for a model that still carries plain arrays', () => {
    const data = appWith([skinned(false)]);
    const { buffer } = packDataBin(data);
    const app = unpackDataBin(buffer);
    const scene = app.manifest.scenes.main.scene;
    inflateSceneGeometry(scene, app);
    expect(Array.from((scene as any).children[0].model.jointIndices)).toEqual(JOINTS);
  });

  it('leaves NO typed array in the manifest JSON', () => {
    // The failure this guards: `{"0":0,"1":1,…}` in the manifest, which the player reads as an empty
    // buffer and renders as a character collapsed onto the origin, silently.
    const { buffer } = packDataBin(appWith([skinned(true)]));
    const app = unpackDataBin(buffer);
    const json = JSON.stringify(app.manifest);
    expect(json.includes('"0":')).toBe(false);
    expect(json.includes('jointIndices"')).toBe(false);
    // The skin's inverse-bind matrices are small enough to stay inline, but as a plain ARRAY.
    const skin = (app.manifest.scenes.main.scene as any).children[0].model.skin;
    expect(Array.isArray(skin.joints[0].inverseBindMatrix)).toBe(true);
  });

  it('is stamped with the contract that introduced the joint chunks', () => {
    const { buffer } = packDataBin(appWith([skinned(true)]));
    expect(unpackDataBin(buffer).manifest.contract).toBe(PLAYER_CONTRACT);
    expect(PLAYER_CONTRACT).toBeGreaterThanOrEqual(6);
  });
});

describe('GI bakes in data.bin', () => {
  it('round-trip byte-for-byte, 4-byte aligned for an in-place read', () => {
    const a = new Uint8Array(1001).map((_, i) => (i * 7) & 0xff);
    const b = new Uint8Array(64).fill(9);
    const data: any = appWith([model(cube())]);
    data.giBakes = [{ id: 'gi-a', bytes: a }, { id: 'gi-b', bytes: b }];
    const app = unpackDataBin(packDataBin(data).buffer);
    expect(app.giBakes.map(x => x.id)).toEqual(['gi-a', 'gi-b']);
    expect([...app.giBakes[0].bytes]).toEqual([...a]);
    expect([...app.giBakes[1].bytes]).toEqual([...b]);
    for (const x of app.giBakes) expect(x.bytes.byteOffset % 4).toBe(0);
  });

  it('read as none from a game that carries none', () => {
    const app = unpackDataBin(packDataBin(appWith([model(cube())])).buffer);
    expect(app.giBakes).toEqual([]);
    expect(app.manifest.giBakes).toBeUndefined();
  });
});
