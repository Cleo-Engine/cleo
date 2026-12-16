import { describe, expect, it } from 'vitest';
import { studioModelGlb } from '@cleo/app-kit/gltf/modelGlb';
import { parseRiggedDescriptors, riggedSkeleton } from '../src/core/riggedImport';
import { studioModelStamp, summariseStudioModel } from '@cleo/app-kit/creatorLibrary/studioModels';

// A Studio model (its stored node subtree) written as a .glb the Creator reads like an upload: the skeleton at the
// same node indices and names, the parts skinned, their morphs and materials, the clips on the skeleton.

const ident = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const at = (x: number, y: number, z: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];

/** A strip of two quads on a two-bone skeleton (nodes 1 and 2 under node 0), with a face shape, as Studio stores it. */
function studioModel() {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0, 0, 2, 0, 1, 2, 0]);
  const skin = {
    name: 'Rig',
    joints: [{ nodeIndex: 1, inverseBindMatrix: new Float32Array(ident()) }, { nodeIndex: 2, inverseBindMatrix: new Float32Array(at(0, -1, 0)) }],
    skeleton: 1,
    nodeParents: [[1, 0], [2, 1]],
    nodeTransforms: [[0, new Float32Array(ident())], [1, new Float32Array(ident())], [2, new Float32Array(at(0, 1, 0))]],
    nodeNames: [[0, 'Armature'], [1, 'Hips'], [2, 'Head']],
  };
  const part = {
    name: 'Body', type: 'ModelNode', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], children: [],
    variables: { __materialId: { type: 'string', value: 'mat_skin', access: 'public' } },
    model: {
      geometry: {
        positions, normals: new Float32Array(18).map((_, i) => (i % 3 === 2 ? 1 : 0)),
        texCoords: new Float32Array([0, 1, 1, 1, 0, 0.5, 1, 0.5, 0, 0, 1, 0]),
        tangents: new Float32Array(0), bitangents: new Float32Array(0),
        indices: new Uint32Array([0, 1, 3, 0, 3, 2, 2, 3, 5, 2, 5, 4]),
      },
      material: { type: 'pbr', baseColor: [0.8, 0.6, 0.5], metallic: 0, roughness: 0.7, opacity: 1, textures: { baseColorTexture: 'tex_skin', normalMap: 'tex_skin_n' }, config: { side: 'front' } },
      skin,
      jointIndices: new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]),
      jointWeights: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 0.5, 0.5, 0, 0, 0.5, 0.5, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]),
      morphs: { names: ['browInnerUp', 'jawOpen'], offsets: [0, 2, 3], vertices: [4, 5, 0], deltas: [0, -0.1, 0, 0, -0.1, 0, 0, -0.2, 0] },
    },
  };
  return { id: 'm1', name: 'Hero', rigId: 'rig_1', nodeJson: { name: 'Hero', type: 'Node', position: [5, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], children: [part] } };
}

// A 1x1 PNG.
const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), c => c.charCodeAt(0));

describe('a Studio model as a .glb', () => {
  it('reads back like an upload: skeleton at its indices, skinned part, face shapes, material, clip', async () => {
    const model = studioModel();
    const { glb, materials } = studioModelGlb({
      nodeJson: model.nodeJson,
      textures: [{ id: 'tex_skin', bytes: png, mime: 'image/png' }, { id: 'tex_skin_n', bytes: png, mime: 'image/png' }],
      materials: [{ id: 'mat_skin', name: 'Skin', material: { type: 'pbr', roughness: 0.65 } }],
      clips: [{ name: 'Nod', samplers: [{ input: [0, 1], output: [0, 0, 0, 1, 0.38, 0, 0, 0.92], interpolation: 'LINEAR' }], channels: [{ samplerIndex: 0, targetNodeIndex: 2, targetPath: 'rotation' }] }],
    });
    // The material written under the library material's name, its engine form handed back for the Material asset.
    expect(materials.map(m => m.name)).toEqual(['Skin']);
    expect((materials[0].material as any).roughness).toBe(0.65);

    const parse = await parseRiggedDescriptors([new File([glb as BlobPart], 'Hero.glb', { type: 'model/gltf-binary' })]);
    const p = parse.parsed;
    expect(p.meshes).toHaveLength(1);
    expect(p.meshes[0].morph?.targets.names).toEqual(['browInnerUp', 'jawOpen']);
    const { skin, animations } = riggedSkeleton(parse, 'Hero.glb');
    // The same node indices and names: the skeleton is the one Studio's rig knows.
    expect(skin.joints.map(j => j.nodeIndex)).toEqual([1, 2]);
    expect(skin.nodeNames?.get(1)).toBe('Hips');
    expect(skin.nodeNames?.get(2)).toBe('Head');
    expect(animations.map(a => a.name)).toEqual(['Nod']);
    expect(p.materials).toHaveLength(1);
    expect(p.materials[0].name).toBe('Skin');
    expect(p.images.length).toBe(2);
  });

  it('summarises and stamps a stored model; the stamp follows its changes', () => {
    const model = studioModel();
    const s = summariseStudioModel(model, 1);
    expect(s).toMatchObject({ id: 'm1', name: 'Hero', rigged: true, morphs: 2, parts: 1, clips: 1 });
    const before = studioModelStamp(model);
    expect(studioModelStamp(studioModel())).toBe(before);
    const edited = studioModel();
    (edited.nodeJson.children[0].model.material as any).roughness = 0.2;
    expect(studioModelStamp(edited)).not.toBe(before);
  });
});
