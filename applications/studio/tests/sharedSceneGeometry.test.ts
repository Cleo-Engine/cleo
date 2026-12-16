import { describe, it, expect } from 'vitest';
import { packGameBin } from '../src/features/publish/pack';
import { readGameHeader, readChunkSet, collectSceneRefs, inflateSceneGeometry, keySharedModels, type GeometryArrays } from '../src/player/unpack';
import { bufferSource } from '../src/player/gameSource';
import { keyPlayGeometry } from '../src/utils/playGeometryKeys';

/**
 * Scenes that place the same asset share it (the engine's SharedGeometry): a scene built while another is alive (the
 * one being played, or one built ahead by App.preloadScene) neither reads nor decodes geometry that scene already
 * has, at whatever transform it places it. Here: the player's side, which keys static models by the application file's
 * geometry ids and leaves unread what is resident; and Studio's Play, which keys them by content.
 */

const quad = () => ({
  positions: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0],
  normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
  texCoords: [0, 0, 1, 0, 1, 1, 0, 1],
  indices: [0, 1, 2, 0, 2, 3],
});
const tri = () => ({ positions: [0, 0, 0, 2, 0, 0, 0, 2, 0], indices: [0, 1, 2] });
const placed = (name: string, geometry: any, position = [0, 0, 0]) =>
  ({ name, type: 'model', position, model: { geometry, material: { type: 'pbr' } }, children: [] });

/** Two scenes: both place the rock (anywhere), only the second the tree; a skinned model keeps its own. */
function game(): any {
  const skinned = {
    name: 'Guard', type: 'model', children: [],
    model: {
      geometry: tri(), material: { type: 'pbr' },
      jointIndices: new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
      jointWeights: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]),
    },
  };
  return {
    version: 2,
    entry: 'valley',
    scenes: {
      valley: { name: 'Valley', scene: { name: 'root', children: [placed('Rock', quad(), [4, 0, 2])] } },
      crypt: { name: 'Crypt', scene: { name: 'root', children: [placed('Rock', quad(), [-9, 1, 0]), placed('Rock 2', quad()), placed('Tree', tri()), skinned] } },
    },
    templates: [],
    config: { graphics: { clearColor: [0, 0, 0, 1] } },
    textureBytes: [],
  };
}

const key = (r: { o: number; l: number }) => `${r.o}:${r.l}`;

describe("a scene's models keyed by geometry (the player)", () => {
  it('keys the static Model nodes by the game file geometry id, and only those', async () => {
    const file = new Uint8Array(packGameBin(game()).buffer);
    const header = await readGameHeader(bufferSource(file.slice().buffer));
    const valley = structuredClone(header.manifest.scenes.valley.scene);
    const crypt = structuredClone(header.manifest.scenes.crypt.scene);
    const rockInValley = keySharedModels(valley);
    const inCrypt = keySharedModels(crypt);
    // Equal content in two scenes is one geometry id, whatever the transforms.
    expect([...rockInValley]).toEqual([valley.children[0].model.geometryRef]);
    expect(inCrypt.has(valley.children[0].model.geometryRef)).toBe(true);
    expect(inCrypt.size).toBe(2); // the rock and the tree, not the skinned guard
    expect(crypt.children[3].model.geometryKey).toBeUndefined();
  });

  it('leaves unread the geometry a live scene has, and hands what it reads over once per key', async () => {
    const file = new Uint8Array(packGameBin(game()).buffer);
    const source = bufferSource(file.slice().buffer);
    const header = await readGameHeader(source);
    const crypt = structuredClone(header.manifest.scenes.crypt.scene);
    keySharedModels(crypt);
    const rockKey = crypt.children[0].model.geometryKey as string;
    const treeKey = crypt.children[2].model.geometryKey as string;
    const resident = new Set([rockKey]); // the valley being played has the rock

    const all = new Set(collectSceneRefs(structuredClone(header.manifest.scenes.crypt.scene), header.manifest).chunks.map(key));
    const refs = collectSceneRefs(crypt, header.manifest, { resident: k => resident.has(k) });
    const rockChunks = header.manifest.geometries![rockKey];
    expect(refs.chunks.map(key)).not.toContain(key(rockChunks.positions!));
    expect(refs.chunks.length).toBeLessThan(all.size);

    const provided = new Map<string, GeometryArrays>();
    const set = await readChunkSet(source, header, refs);
    inflateSceneGeometry(crypt, set, {
      resident: k => resident.has(k) || provided.has(k),
      provide: (k, arrays) => { provided.set(k, arrays); },
    });
    expect([...provided.keys()]).toEqual([treeKey]);
    expect(Array.from(provided.get(treeKey)!.positions!)).toEqual(tri().positions);
    // Keyed models carry the key and no arrays; the skinned one its own arrays as before.
    for (const i of [0, 1, 2]) {
      expect(crypt.children[i].model.geometry).toBeUndefined();
      expect(crypt.children[i].model.geometryRef).toBeUndefined();
    }
    expect(crypt.children[0].model.geometryKey).toBe(rockKey);
    expect(Array.from(crypt.children[3].model.geometry.positions)).toEqual(tri().positions);
  });

  it('inflates exactly as before for a caller that shares nothing (templates, older hosts)', async () => {
    const file = new Uint8Array(packGameBin(game()).buffer);
    const source = bufferSource(file.slice().buffer);
    const header = await readGameHeader(source);
    const crypt = structuredClone(header.manifest.scenes.crypt.scene);
    keySharedModels(crypt);
    inflateSceneGeometry(crypt, await readChunkSet(source, header, collectSceneRefs(crypt, header.manifest)));
    expect(crypt.children[0].model.geometryKey).toBeUndefined();
    expect(Array.from(crypt.children[0].model.geometry.positions)).toEqual(quad().positions);
  });
});

describe("a Play scene's models keyed by content (Studio)", () => {
  it('gives equal geometry the equal key across scenes, at any transform, and skips skinned models', () => {
    const valley = { name: 'root', children: [placed('Rock', quad(), [3, 0, 0])] };
    const crypt = { name: 'root', children: [placed('Rock', quad(), [-5, 2, 1]), placed('Tree', tri())] };
    const skinned = { name: 'Guard', type: 'model', children: [], model: { geometry: tri(), skin: {}, material: {} } };
    (crypt.children as any[]).push(skinned);
    expect(keyPlayGeometry(valley)).toBe(1);
    expect(keyPlayGeometry(crypt)).toBe(2);
    const rock = (valley.children[0].model as any).geometryKey;
    expect(rock).toBeTruthy();
    expect((crypt.children[0].model as any).geometryKey).toBe(rock);
    expect((crypt.children[1].model as any).geometryKey).not.toBe(rock);
    expect((skinned.model as any).geometryKey).toBeUndefined();
    // The arrays stay beside the key: the first model to need the geometry builds it from them.
    expect(crypt.children[0].model.geometry).toBeDefined();
  });
});
