import { describe, it, expect } from 'vitest';
import { Node, InstancedModelNode } from 'cleo';
import { packGameBin, packGameBinCompressed } from '../src/features/publish/pack';
import { encodeChunk } from '../src/features/publish/chunkCodec';
import { unpackGameBin, inflateSceneGeometry, readGameHeader, readChunkSet, collectSceneRefs } from '../src/player/unpack';
import { bufferSource } from '../src/player/gameSource';

/**
 * An Instanced Model embeds the model it draws, flattened into the shape of a mesh foliage rule (core
 * InstancedModelNode `prototype`), and a published application carries it like a landscape's plants: its geometry
 * interned into game.bin's one geometry table (pack.ts) and put back by the player (unpack.ts), which must walk
 * the same fields. Missed on either side, the props ship as vertex arrays in the manifest, or load with no mesh.
 *
 * The node serializes its LIVE prototype by reference, and when the project worker is unavailable the packer is
 * handed the caller's own build: so packing must never write into the prototype it was given.
 */

const cube = () => ({
  positions: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0],
  normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
  tangents: [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0],
  bitangents: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
  texCoords: [0, 0, 1, 0, 1, 1, 0, 1],
  indices: [0, 1, 2, 0, 2, 3],
});

/** A coarser level: a different mesh, so it is a geometry of its own. */
const tri = () => ({ positions: [0, 0, 0, 2, 0, 0, 0, 2, 0], normals: [0, 0, 1, 0, 0, 1, 0, 0, 1], indices: [0, 1, 2] });

const prototype = () => ({
  kind: 'mesh', name: 'Crate', modelId: 'crate',
  models: [{ geometry: cube(), material: { type: 'pbr', textures: { baseTexture: 'wood' } } }],
  lods: [{ models: [{ geometry: tri(), material: { type: 'pbr' } }], distance: 30 }],
  billboard: { textureId: 'crate_impostor', distance: 80 },
  cullDistance: 120,
  pivot: [0, 0.5, 0],
});

/** Stride-8 instance records, base64 as the node writes them. */
const instances = (count: number) => {
  const r = new Float32Array(count * 8);
  for (let i = 0; i < count; i++) r.set([i * 2, 0, -i, 0, 0, 0, 1, 1 + i * 0.25], i * 8);
  return Buffer.from(r.buffer).toString('base64');
};

const instanced = (name: string, proto: any, count = 3) => ({
  type: 'instancedModel', name, id: name, children: [],
  instancedModel: { modelId: 'crate', prototype: proto, instances: instances(count), collision: { shape: 'box', radius: 0.5 } },
});

const placed = () => ({ type: 'model', name: 'Placed', id: 'placed', model: { geometry: cube(), material: { type: 'pbr' } }, children: [] });

const gameWith = (children: any[], templates?: any[]) => ({
  version: 2,
  entry: 'main',
  scenes: { main: { name: 'Main', scene: { name: 'root', children } } },
  ...(templates ? { templates } : {}),
  config: { graphics: { clearColor: [0, 0, 0, 1] } },
  textureBytes: [],
});

const positionsOf = (model: any) => Array.from(model.geometry.positions as ArrayLike<number>);

describe('an Instanced Model in game.bin', () => {
  it('interns its prototype, LOD levels included, and shares chunks with the same mesh placed elsewhere', () => {
    const shared = prototype();
    // Two nodes drawing one prototype object, a third with an identical copy, and the same mesh placed as a model.
    const data = gameWith([instanced('A', shared), instanced('B', shared), instanced('C', prototype()), placed()]);
    const game = unpackGameBin(packGameBin(data).buffer);

    // One geometry for the cube (LOD0 everywhere, and the placed model), one for the coarser level.
    expect(Object.keys(game.manifest.geometries)).toHaveLength(2);
    expect(JSON.stringify(game.manifest.scenes).includes('"positions"')).toBe(false);
    const nodes = (game.manifest.scenes.main.scene as any).children;
    const lod0 = nodes[3].model.geometryRef;
    for (const n of nodes.slice(0, 3)) {
      expect(n.instancedModel.prototype.models[0].geometryRef).toBe(lod0);
      expect(n.instancedModel.prototype.lods[0].models[0].geometryRef).not.toBe(lod0);
    }

    const scene = game.manifest.scenes.main.scene as any;
    inflateSceneGeometry(scene, game);
    const [a, b] = scene.children.map((n: any) => n.instancedModel);
    expect(positionsOf(a.prototype.models[0])).toEqual(cube().positions);
    expect(Array.from(a.prototype.models[0].geometry.indices)).toEqual(cube().indices);
    expect(positionsOf(a.prototype.lods[0].models[0])).toEqual(tri().positions);
    expect(a.prototype.lods[0].distance).toBe(30);
    // What is not geometry rides as it went in.
    expect(a.prototype.billboard).toEqual(shared.billboard);
    expect(a.prototype.pivot).toEqual([0, 0.5, 0]);
    expect(a.instances).toBe(instances(3));
    expect(a.collision).toEqual({ shape: 'box', radius: 0.5 });
    // Each claimant its own arrays: a Model scales its positions in place.
    expect(b.prototype.models[0].geometry.positions.buffer).not.toBe(a.prototype.models[0].geometry.positions.buffer);
  });

  it('never writes into the prototype it was given, in a scene or a template', () => {
    const live = prototype();
    const geometry = live.models[0].geometry;
    const before = JSON.stringify(live);
    packGameBin(gameWith([instanced('A', live)], [{ id: 't', name: 'Props', node: instanced('T', live) }]));
    expect(live.models[0].geometry).toBe(geometry);
    expect('geometryRef' in live.models[0]).toBe(false);
    expect(JSON.stringify(live)).toBe(before);
  });

  it('names its chunks among the scene\'s, so a game read by range inflates it', async () => {
    const data = gameWith([instanced('A', prototype())], [{ id: 't', name: 'Props', node: instanced('T', prototype()) }]);
    const source = bufferSource(packGameBin(data).buffer);
    const header = await readGameHeader(source);
    const scene = header.manifest.scenes.main.scene as any;
    const set = await readChunkSet(source, header, collectSceneRefs(scene, header.manifest));
    inflateSceneGeometry(scene, set);
    expect(positionsOf(scene.children[0].instancedModel.prototype.models[0])).toEqual(cube().positions);
    expect(positionsOf(scene.children[0].instancedModel.prototype.lods[0].models[0])).toEqual(tri().positions);

    // A template is inflated for its geometry alone, as boot does.
    const template = header.manifest.templates![0].node as any;
    const tset = await readChunkSet(source, header, collectSceneRefs(template, header.manifest, { data: false }));
    inflateSceneGeometry(template, tset);
    expect(positionsOf(template.instancedModel.prototype.models[0])).toEqual(cube().positions);
  });

  it('reads back from a compressed game.bin with its instances and its geometry', async () => {
    const records = instances(40); // past the payload threshold: it moves into the payloads chunk
    const node = { ...instanced('A', prototype()), instancedModel: { ...instanced('A', prototype()).instancedModel, instances: records } };
    const { buffer } = await packGameBinCompressed(gameWith([node]), encodeChunk);
    const source = bufferSource(buffer);
    const header = await readGameHeader(source);
    const scene = header.manifest.scenes.main.scene as any;
    expect(scene.children[0].instancedModel.instances).toBe(records);
    const set = await readChunkSet(source, header, collectSceneRefs(scene, header.manifest));
    inflateSceneGeometry(scene, set);
    expect(positionsOf(scene.children[0].instancedModel.prototype.models[0])).toEqual(cube().positions);
  });

  it('carries a real node through a pack and back to the same node', async () => {
    const node = new InstancedModelNode('Crates');
    node.modelId = 'crate';
    node.setPrototype(prototype() as any);
    node.addInstance([1, 0, 2]);
    node.addInstance([-3, 0, 4], [0, Math.SQRT1_2, 0, Math.SQRT1_2], 2);
    node.collision = { shape: 'cylinder', radius: 0.4, height: 1 };
    const json = await node.serialize();
    // By reference, as the node documents: what packing must leave alone.
    expect(json.instancedModel.prototype).toBe(node.prototype);

    const game = unpackGameBin(packGameBin(gameWith([json])).buffer);
    expect(node.prototype!.models[0].geometry).toBeDefined();
    expect(node.prototype!.models[0].geometryRef).toBeUndefined();

    const scene = game.manifest.scenes.main.scene as any;
    inflateSceneGeometry(scene, game);
    const parent = new Node('root');
    InstancedModelNode.parse(parent, scene.children[0]);
    const back = parent.children[0] as InstancedModelNode;
    expect(back).toBeInstanceOf(InstancedModelNode);
    expect(back.modelId).toBe('crate');
    expect(back.instanceCount).toBe(2);
    expect(Array.from(back.getRecords())).toEqual(Array.from(node.getRecords()));
    expect(back.collision).toEqual({ shape: 'cylinder', radius: 0.4, height: 1 });
    expect(positionsOf(back.prototype!.models[0])).toEqual(cube().positions);
    expect(positionsOf(back.prototype!.lods![0].models[0])).toEqual(tri().positions);
  });
});
