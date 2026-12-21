import { describe, it, expect } from 'vitest';
import { packDataBin, packDataBinCompressed } from '../src/features/publish/pack';
import { encodeChunk } from '../src/features/publish/chunkCodec';
import { unpackDataBin, readDataHeader, readChunkSet, collectSceneRefs } from '../src/player/unpack';
import { bufferSource } from '../src/player/dataBinSource';
import { collectGiBakeIds } from '../src/utils/references';

/**
 * Baked occlusion maps in a published application: a mesh's lightmap uv set travels with its geometry (both pack
 * layouts), and a GI Volume's occlusion bake is collected and read like its probe bake.
 */

const quad = () => ({
  positions: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0],
  normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
  texCoords: [0, 0, 1, 0, 1, 1, 0, 1],
  lightmapUVs: [0.1, 0.1, 0.9, 0.1, 0.9, 0.9, 0.1, 0.9],
  indices: [0, 1, 2, 0, 2, 3],
});

const app = () => ({
  version: 2,
  entry: 'main',
  scenes: { main: { name: 'Main', scene: { name: 'root', children: [
    { name: 'Floor', model: { geometry: quad(), material: { type: 'pbr' } }, children: [] },
    { name: 'GI', type: 'giVolume', giVolume: { bakeId: 'gi-probes', occlusion: { bakeId: 'gi-occlusion' } }, children: [] },
  ] } } },
  config: {},
  textureBytes: [],
  giBakes: [{ id: 'gi-probes', bytes: new Uint8Array(40).fill(1) }, { id: 'gi-occlusion', bytes: new Uint8Array(80).fill(2) }],
});

describe('a published application with baked occlusion', () => {
  it('keeps a mesh\'s lightmap uvs in both layouts', async () => {
    const whole = unpackDataBin(packDataBin(app()).buffer);
    const ref = Object.keys(whole.manifest.geometries)[0];
    expect([...whole.geometryFor(ref)!.lightmapUVs!].map(v => +v.toFixed(2))).toEqual([0.1, 0.1, 0.9, 0.1, 0.9, 0.9, 0.1, 0.9]);

    const { buffer } = await packDataBinCompressed(app(), encodeChunk);
    const source = bufferSource(buffer);
    const header = await readDataHeader(source);
    const scene = header.manifest.scenes.main.scene;
    const refs = collectSceneRefs(scene, header.manifest);
    // Both of the volume's bakes are read with the scene.
    expect(refs.giBakeIds.sort()).toEqual(['gi-occlusion', 'gi-probes']);
    const set = await readChunkSet(source, header, refs);
    const g = set.geometryFor(scene.children[0].model.geometryRef)!;
    expect(g.lightmapUVs!.length).toBe(8);
    expect([...set.giBakes.find(b => b.id === 'gi-occlusion')!.bytes]).toEqual(new Array(80).fill(2));
  });

  it('collects the occlusion bake for publishing', () => {
    const ids = new Set<string>();
    collectGiBakeIds(app().scenes.main.scene, ids);
    expect([...ids].sort()).toEqual(['gi-occlusion', 'gi-probes']);
  });
});
