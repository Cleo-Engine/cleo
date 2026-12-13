import { describe, expect, it } from 'vitest';
import type { GltfMeshDescriptor } from 'cleo/graphics/utils/gltfLoader';
import { GLTFLoader } from 'cleo';
import { bakeParts, dedupe, orientation } from '../src/motion/rig/bake';
import { newRig, normaliseRig, normaliseBones, uniqueName } from '../src/motion/rig/rigDoc';
import { normaliseCharacter } from '../src/motion/character';
import { vec3 } from 'gl-matrix';

// The Rigger's ground: a static model baked into the character's space (Y up, facing +Z, metres, on the floor),
// its copied vertices merged and its seams welded, the same way every time; and the rig document made whole.

const empty = new Float32Array(0);
function part(positions: number[], opts: Partial<GltfMeshDescriptor['geometry']> & { name?: string; transform?: GltfMeshDescriptor['transform']; indices?: number[] } = {}): GltfMeshDescriptor {
  return {
    name: opts.name ?? 'Part', materialIndex: 0, transform: opts.transform,
    geometry: {
      positions: new Float32Array(positions), normals: opts.normals ?? empty, uvs: opts.uvs ?? empty,
      tangents: opts.tangents ?? empty, bitangents: opts.bitangents ?? empty,
      indices: new Uint32Array(opts.indices ?? []),
    },
  };
}
const opts = { turn: 0, upright: 'none' as const, units: 'm' as const, floor: false };

// A quad in the XY plane as an .fbx arrives through assimp: two triangles, six vertices, nothing shared.
const verboseQuad = [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0];

describe('baking a static model', () => {
  it('merges exact copies, keeping the first of each in order', () => {
    const { keep, remap } = dedupe(6, [[new Float32Array(verboseQuad), 3]]);
    expect([...keep]).toEqual([0, 1, 2, 5]);
    expect([...remap]).toEqual([0, 1, 2, 0, 2, 3]);
    const b = bakeParts([part(verboseQuad)], opts);
    expect(b.parts[0].positions.length / 3).toBe(4);
    expect([...b.parts[0].indices]).toEqual([0, 1, 2, 0, 2, 3]);
  });

  it('keeps vertices apart that differ in any attribute (a uv seam)', () => {
    const uvs = [0, 0, 1, 0, 1, 1, 0.5, 0, 1, 1, 0, 1];
    const b = bakeParts([part(verboseQuad, { uvs: new Float32Array(uvs) })], opts);
    // The first corner is copied with another uv: five vertices, but one weld id for the two at (0,0,0).
    expect(b.parts[0].positions.length / 3).toBe(5);
    expect(b.weldCount).toBe(4);
  });

  it('gives a part without normals smooth ones', () => {
    const b = bakeParts([part(verboseQuad)], opts);
    const n = b.parts[0].normals;
    for (let v = 0; v < n.length; v += 3) expect([n[v], n[v + 1], n[v + 2]].map(x => Math.round(x * 1e6) / 1e6)).toEqual([0, 0, 1]);
  });

  it('applies each part’s node, stands it up and turns it to face +Z', () => {
    // A unit triangle under a node one unit up X; turned a quarter to its left (+X goes to -Z).
    const tri = part([0, 0, 0, 1, 0, 0, 0, 1, 0], { indices: [0, 1, 2], transform: { translation: [1, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } });
    const b = bakeParts([tri], { ...opts, turn: 1 });
    const p = b.parts[0].positions;
    expect([...p.slice(0, 3)].map(x => Math.round(x * 1e6) / 1e6)).toEqual([0, 0, -1]);
    // A model lying head-forward (Z up) stands up with 'x-'.
    const m = orientation(0, 'x-');
    const up = vec3.transformMat4(vec3.create(), [0, 0, 1], m);
    expect([...up].map(x => Math.round(x))).toEqual([0, 1, 0]);
  });

  it('finds centimetres from the size, and stands the model on the floor over the origin', () => {
    const tall = part([-20, 10, 5, 20, 10, 5, 0, 190, 5], { indices: [0, 1, 2] });
    const b = bakeParts([tall], { ...opts, units: 'auto', floor: true });
    expect(b.unitScale).toBe(0.01);
    expect(b.min[1]).toBeCloseTo(0);
    expect(b.max[1]).toBeCloseTo(1.8);
    expect(b.min[0]).toBeCloseTo(-0.2);
    expect(b.max[0]).toBeCloseTo(0.2);
    expect(b.min[2]).toBeCloseTo(0);
    expect(b.height).toBeCloseTo(1.8);
  });

  it('welds vertices at one position across parts', () => {
    const a = part([0, 0, 0, 1, 0, 0, 0, 1, 0], { indices: [0, 1, 2] });
    const c = part([1, 0, 0, 0, 1, 0, 1, 1, 0], { indices: [0, 1, 2] });
    const b = bakeParts([a, c], opts);
    expect(b.weldCount).toBe(4);
    expect(b.parts[1].weld[0]).toBe(b.parts[0].weld[1]);
    expect(b.parts[1].weld[1]).toBe(b.parts[0].weld[2]);
  });

  it('is deterministic, and its key follows the vertices', () => {
    const one = bakeParts([part(verboseQuad)], opts), two = bakeParts([part(verboseQuad)], opts);
    expect(one.key).toBe(two.key);
    expect([...one.parts[0].positions]).toEqual([...two.parts[0].positions]);
    const moved = bakeParts([part(verboseQuad)], { ...opts, turn: 2 });
    expect(moved.key).not.toBe(one.key);
  });

  it('never writes into the parse’s arrays', () => {
    const src = part(verboseQuad, { transform: { translation: [5, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } });
    const before = [...src.geometry.positions];
    bakeParts([src], opts);
    expect([...src.geometry.positions]).toEqual(before);
  });

  it('reads a non-indexed primitive with no normals through the glTF reader', async () => {
    const floats = new Float32Array(verboseQuad);
    const gltf = {
      asset: { version: '2.0' },
      buffers: [{ uri: `data:application/octet-stream;base64,${Buffer.from(floats.buffer).toString('base64')}`, byteLength: floats.byteLength }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: floats.byteLength }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 6, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
      meshes: [{ name: 'Quad', primitives: [{ attributes: { POSITION: 0 } }] }],
      nodes: [{ mesh: 0, scale: [-1, 1, 1] }],
      scenes: [{ nodes: [0] }],
    };
    const parsed = await new GLTFLoader().parseDescriptorsFromFiles([new File([JSON.stringify(gltf)], 'quad.gltf')], true, { keepMaterialJson: true });
    const b = bakeParts(parsed.meshes, opts);
    expect(b.parts).toHaveLength(1);
    expect(b.parts[0].positions.length / 3).toBe(4);
    // Mirrored by its node (folded into the geometry by the reader): X runs negative.
    expect(b.min[0]).toBeCloseTo(-1);
  });
});

describe('the rig document', () => {
  it('defaults what is missing, and keeps what is good', () => {
    expect(normaliseRig(null)).toEqual(newRig());
    const r = normaliseRig({ turn: 5, upright: 'x-', units: 'cm', floor: false, fingers: 3, quality: 'fine', mirror: false, markers: { chin: [0, 1.6, 0.1], groin: 'no' } });
    expect(r).toMatchObject({ turn: 1, upright: 'x-', units: 'cm', floor: false, fingers: 3, quality: 'fine', mirror: false, markers: { chin: [0, 1.6, 0.1] } });
    expect(r.markers.groin).toBeUndefined();
  });

  it('keeps its state honest: no bones is pending, bones without weights are not bound', () => {
    const bones = [{ id: 'a', name: 'Hips', parent: null, head: [0, 1, 0] }];
    expect(normaliseRig({ state: 'bound', bones: [] }).state).toBe('pending');
    expect(normaliseRig({ state: 'pending', bones }).state).toBe('skeleton');
    expect(normaliseRig({ state: 'bound', bones }).state).toBe('skeleton');
    expect(normaliseRig({ state: 'bound', bones, weights: { bakeKey: 'k', bones: ['a'] } }).state).toBe('bound');
  });

  it('makes the bones one tree, parents first, names unique', () => {
    const bones = normaliseBones([
      { id: 'c', name: 'Hand', parent: 'b', head: [0, 1, 0] },
      { id: 'b', name: 'Arm', parent: 'a', head: [0, 1, 0] },
      { id: 'a', name: 'Arm', parent: 'c', head: [0, 1, 0] },     // a cycle: c -> b -> a -> c, broken above c
      { id: 'd', name: 'Tail', parent: 'missing', head: [0, 1, 0] },
      { id: 'e', name: 'Bad', parent: null, head: [0, 'x', 0] },
    ]);
    // c is the root (its parent closed the loop), then a under it, b under a; d (its parent unknown) hangs from c.
    expect(bones.map(b => [b.id, b.parent])).toEqual([['c', null], ['a', 'c'], ['b', 'a'], ['d', 'c']]);
    expect(bones.filter(b => b.parent === null)).toHaveLength(1);
    expect(new Set(bones.map(b => b.name)).size).toBe(4);
    expect(bones.find(b => b.id === 'a')!.name).toBe('Arm.001');
    expect(uniqueName('Bone', new Set(['Bone', 'Bone.001']))).toBe('Bone.002');
  });

  it('rides on the character, and survives its normaliser', () => {
    const c = normaliseCharacter({ name: 'Statue', sourceFiles: ['statue.glb'], clips: [], poses: [], rig: newRig() });
    expect(c.rig).toEqual(newRig());
    expect(normaliseCharacter(JSON.parse(JSON.stringify(c)))).toEqual(c);
    expect(normaliseCharacter({ name: 'Hero', clips: [], poses: [] }).rig).toBeUndefined();
  });
});
