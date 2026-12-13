import { describe, expect, it } from 'vitest';
import { GLTFLoader } from 'cleo';
import { bakeParts } from '../src/motion/rig/bake';
import { nearestWeights } from '../src/motion/rig/nearestWeights';
import { normaliseBones } from '../src/motion/rig/rigDoc';
import { buildRigSkin } from '../src/motion/rig/skinFromRig';
import { writeSkinnedGlb } from '../src/motion/rig/skinnedGlb';
import { storedSkin } from '../src/motion/exportMotion';
import { characterModelName, exportCharacter } from '../src/motion/character';
import { buildRig } from '../src/motion/motionRig';

// A character rigged here, written as a skinned .glb and read back by the engine's own reader: the same vertices
// in the same order, the same weights, the same skin (so Studio puts the model and its clips on one rig), and the
// file's own materials with their images.

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]);

/** A static .gltf: a tall box (two parts, the top one textured with a texture transform), tangents on the bottom. */
function staticModel(): File {
  const box = (y0: number, y1: number) => {
    const p = [-0.2, y0, -0.1, 0.2, y0, -0.1, 0.2, y1, -0.1, -0.2, y1, -0.1, -0.2, y0, 0.1, 0.2, y0, 0.1, 0.2, y1, 0.1, -0.2, y1, 0.1];
    const idx = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5];
    return { p, idx };
  };
  const a = box(0, 1), b = box(1, 1.8);
  const floats = new Float32Array([
    ...a.p, ...b.p,
    ...Array.from({ length: 8 }, (_, i) => [i % 2, Math.floor(i / 4)]).flat(), // uvs (8 verts)
    ...Array.from({ length: 8 }, () => [1, 0, 0, 1]).flat(),                    // tangents (8 verts)
    ...Array.from({ length: 8 }, (_, i) => [0, 0, i < 4 ? -1 : 1]).flat(),     // normals (8 verts)
  ]);
  const idx = new Uint16Array([...a.idx, ...b.idx]);
  const bin = new Uint8Array(floats.byteLength + idx.byteLength + PNG.byteLength + 4);
  bin.set(new Uint8Array(floats.buffer), 0);
  bin.set(new Uint8Array(idx.buffer), floats.byteLength);
  const pngAt = floats.byteLength + idx.byteLength;
  bin.set(PNG, pngAt);
  const gltf = {
    asset: { version: '2.0' },
    buffers: [{ byteLength: bin.byteLength, uri: `data:application/octet-stream;base64,${Buffer.from(bin).toString('base64')}` }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 96 }, { buffer: 0, byteOffset: 96, byteLength: 96 },
      { buffer: 0, byteOffset: 192, byteLength: 64 }, { buffer: 0, byteOffset: 256, byteLength: 128 },
      { buffer: 0, byteOffset: floats.byteLength, byteLength: 72 }, { buffer: 0, byteOffset: floats.byteLength + 72, byteLength: 72 },
      { buffer: 0, byteOffset: pngAt, byteLength: PNG.byteLength },
      { buffer: 0, byteOffset: 384, byteLength: 96 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 8, type: 'VEC3', min: [-0.2, 0, -0.1], max: [0.2, 1, 0.1] },
      { bufferView: 1, componentType: 5126, count: 8, type: 'VEC3', min: [-0.2, 1, -0.1], max: [0.2, 1.8, 0.1] },
      { bufferView: 2, componentType: 5126, count: 8, type: 'VEC2' },
      { bufferView: 3, componentType: 5126, count: 8, type: 'VEC4' },
      { bufferView: 4, componentType: 5123, count: 36, type: 'SCALAR' },
      { bufferView: 5, componentType: 5123, count: 36, type: 'SCALAR' },
      { bufferView: 7, componentType: 5126, count: 8, type: 'VEC3' },
    ],
    images: [{ bufferView: 6, mimeType: 'image/png', name: 'Skin' }],
    textures: [{ source: 0 }],
    materials: [
      { name: 'Legs', pbrMetallicRoughness: { baseColorFactor: [0.8, 0.2, 0.2, 1], roughnessFactor: 0.7 } },
      { name: 'Body', pbrMetallicRoughness: { baseColorTexture: { index: 0, extensions: { KHR_texture_transform: { scale: [2, 2] } } } },
        extensions: { KHR_materials_emissive_strength: { emissiveStrength: 3 } }, emissiveFactor: [1, 1, 1] },
    ],
    meshes: [
      { name: 'Legs', primitives: [{ attributes: { POSITION: 0, NORMAL: 6, TEXCOORD_0: 2, TANGENT: 3 }, indices: 4, material: 0 }] },
      { name: 'Body', primitives: [{ attributes: { POSITION: 1, TEXCOORD_0: 2 }, indices: 5, material: 1 }] },
    ],
    nodes: [{ mesh: 0, name: 'Legs' }, { mesh: 1, name: 'Body' }],
    scenes: [{ nodes: [0, 1] }],
  };
  return new File([JSON.stringify(gltf)], 'statue.gltf');
}

const bones = normaliseBones([
  { id: 'root', name: 'Hips', parent: null, head: [0, 0.9, 0] },
  { id: 'spine', name: 'Spine', parent: 'root', head: [0, 1.2, 0] },
  { id: 'head', name: 'Head', parent: 'spine', head: [0, 1.6, 0] },
  { id: 'end', name: 'HeadTop_End', parent: 'head', head: [0, 1.8, 0] },
  { id: 'leg', name: 'Leg', parent: 'root', head: [0, 0.5, 0] },
  { id: 'foot', name: 'Foot', parent: 'leg', head: [0, 0.05, 0] },
]);

async function roundTrip() {
  const parsed = await new GLTFLoader().parseDescriptorsFromFiles([staticModel()], true, { keepMaterialJson: true });
  const bake = bakeParts(parsed.meshes, { turn: 0, upright: 'none', units: 'm', floor: false });
  const rigSkin = buildRigSkin(bones, 'Statue');
  const joints = nearestWeights(bake.parts, rigSkin.segments);
  const glb = await writeSkinnedGlb({
    bake, rigSkin, joints, files: [],
    materials: { json: parsed.materialJson!, textureImages: parsed.textureImages!, images: parsed.images, imageNames: parsed.imageNames },
  });
  const back = await new GLTFLoader().parseDescriptorsFromFiles([new File([glb as BlobPart], 'statue.glb')], true, { keepMaterialJson: true });
  return { parsed, bake, rigSkin, joints, glb, back };
}

describe('the rigged character as a .glb', () => {
  it('reads back with the same vertices, in the same order, and the same weights', async () => {
    const { bake, joints, back } = await roundTrip();
    expect(back.meshes).toHaveLength(bake.parts.length);
    back.meshes.forEach((m, i) => {
      const part = bake.parts[i];
      expect([...m.geometry.positions]).toEqual([...part.positions]);
      m.geometry.uvs.forEach((v, k) => expect(v).toBeCloseTo(part.uvs[k], 6));
      expect([...m.jointIndices!]).toEqual([...joints[i].indices]);
      m.jointWeights!.forEach((v, k) => expect(v).toBeCloseTo(joints[i].weights[k], 6));
      expect([...m.geometry.indices]).toEqual([...part.indices]);
    });
  });

  it('keeps the tangents’ handedness', async () => {
    const { bake, back } = await roundTrip();
    const part = bake.parts[0], m = back.meshes[0];
    expect(part.tangents.length).toBeGreaterThan(0);
    m.geometry.bitangents.forEach((v, k) => expect(v).toBeCloseTo(part.bitangents[k], 5));
  });

  it('carries the very skin the clips name: joints, parents, inverse binds, root', async () => {
    const { rigSkin, back } = await roundTrip();
    const ours = storedSkin(rigSkin.skin as any), theirs = storedSkin(back.skins[0] as any);
    expect(theirs.joints).toEqual(ours.joints);
    expect(theirs.skeleton).toBe(0);
    expect(back.skins[0]!.nodeNames!.get(2)).toBe('Head');
    // And the Motion Creator reads it as the same skeleton.
    expect(buildRig(back.skins[0] as any).bones.map(b => b.name)).toEqual(buildRig(rigSkin.skin as any).bones.map(b => b.name));
  });

  it('passes the file’s materials through, re-pointed at its images, the texture transform taken out', async () => {
    const { glb, back, parsed } = await roundTrip();
    const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + new DataView(glb.buffer).getUint32(12, true))));
    expect(JSON.stringify(json)).not.toContain('KHR_texture_transform');
    expect(json.extensionsUsed).toEqual(['KHR_materials_emissive_strength']);
    const body = back.materialJson!.find(m => m?.name === 'Body') as any;
    expect(body.extensions.KHR_materials_emissive_strength.emissiveStrength).toBe(3);
    const img = back.images[back.textureImages![body.pbrMetallicRoughness.baseColorTexture.index]!];
    expect(img).toMatchObject({ kind: 'bytes', mime: 'image/png' });
    expect([...(img as { bytes: Uint8Array }).bytes]).toEqual([...PNG]);
    expect(back.materials.find(m => m.name === 'Legs')!.baseColor.map(v => Math.round(v * 100) / 100)).toEqual(parsed.materials[0].baseColor.map(v => Math.round(v * 100) / 100));
  });

  it('is named in the character’s sidecar for Studio', () => {
    const doc = { name: 'Old Statue', sourceFiles: ['statue.gltf'], clips: [], poses: [] };
    const rig = buildRig(buildRigSkin(bones).skin as any);
    const files = exportCharacter(doc, rig, buildRigSkin(bones).skin as any, [], { model: characterModelName(doc) });
    const sidecar = JSON.parse(new TextDecoder().decode(files.find(f => f.name.endsWith('.character.json'))!.bytes));
    expect(characterModelName(doc)).toBe('Old_Statue.rigged.glb');
    expect(sidecar.output.model).toBe('Old_Statue.rigged.glb');
    // Never an uploaded file's name: they share the asset's store.
    expect(characterModelName({ name: 'statue', sourceFiles: ['statue.rigged.glb'] })).toBe('statue.rigged2.glb');
  });
});
