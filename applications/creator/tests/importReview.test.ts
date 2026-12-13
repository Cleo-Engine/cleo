import { describe, expect, it } from 'vitest';
import type { GltfParseResult } from 'cleo/graphics/utils/gltfLoader';
import { detectWrinkleMaps, matchMissing, reviewImport } from '../src/motion/import/importReview';

// The character import review: what a model is, which maps each of its materials draws and which the upload
// lacks, and the wrinkle maps found among the files by name.

const geometry = { positions: new Float32Array(9), normals: new Float32Array(9), uvs: new Float32Array(6), tangents: new Float32Array(0), bitangents: new Float32Array(0), indices: new Uint32Array([0, 1, 2]) };
const material = (name: string, textures: Record<string, number>) => ({
  name, baseColor: [1, 1, 1], metallic: 0, roughness: 0.5, opacity: 1, emissiveFactor: [0, 0, 0], emissiveIntensity: 1,
  doubleSided: false, transparent: false, textures,
});

function parse(over: Partial<GltfParseResult> = {}): GltfParseResult {
  return {
    meshes: [
      { name: 'Body', geometry, materialIndex: 0, jointIndices: new Float32Array(12), jointWeights: new Float32Array(12),
        morph: { targets: { names: ['jawOpen', 'blink_L'] } as never, defaults: {} } },
      { name: 'Head', geometry, materialIndex: 1, morph: { targets: { names: ['jawOpen', 'smile'] } as never, defaults: {} } },
    ],
    materials: [
      material('Skin', { baseColorTexture: 0, normalMap: 1 }) as never,
      material('Eyes', { baseColorTexture: 2 }) as never,
      material('Unused', { baseColorTexture: 0 }) as never,
    ],
    images: [
      { kind: 'file', fileName: 'textures/Skin_BaseColor.png' },
      { kind: 'missing', uri: 'Skin_Normal.png' },
      { kind: 'bytes', bytes: new Uint8Array(1), mime: 'image/png' },
    ],
    imageNames: [undefined, undefined, 'Eye.png'],
    skins: [{ joints: new Array(52).fill({}) } as never],
    animations: [{ name: 'Idle' }, { name: 'Walk' }, { name: 'Idle' }] as never,
    ...over,
  };
}

describe('the character import review', () => {
  it('says what the model is: rigged, its bones, meshes, clips and face shapes', () => {
    const r = reviewImport(parse(), ['Hero.fbx', 'Skin_BaseColor.png'], 'Hero.fbx');
    expect(r).toMatchObject({ name: 'Hero', rigged: true, bones: 52, meshes: 2, clips: ['Idle', 'Walk'], morphs: 3 });
    const statik = reviewImport(parse({ meshes: [{ name: 'Statue', geometry, materialIndex: 0 }], skins: [] }), ['Statue.obj'], 'Statue.obj');
    expect(statik.rigged).toBe(false);
    expect(statik.bones).toBe(0);
  });

  it('lists the maps of the materials the meshes use, and the images the upload lacks', () => {
    const r = reviewImport(parse(), ['Hero.fbx', 'Skin_BaseColor.png'], 'Hero.fbx');
    expect(r.materials.map(m => m.name)).toEqual(['Skin', 'Eyes']);
    expect(r.materials[0].slots).toEqual([
      { slot: 'baseColorTexture', label: 'Base colour', image: 'Skin_BaseColor.png', missing: false },
      { slot: 'normalMap', label: 'Normal', image: 'Skin_Normal.png', missing: true },
    ]);
    expect(r.materials[1].slots[0]).toMatchObject({ image: 'Eye.png', missing: false });
    expect(r.missing).toEqual(['Skin_Normal.png']);
  });

  it('adds the maps an .fbx names that its conversion left unwired, found or missing', () => {
    const r = reviewImport(parse({ embedded: [{ name: 'Skin_Spec.png', bytes: new Uint8Array(1), mime: 'image/png' }] }),
      ['Hero.fbx'], 'Hero.fbx', [{ specularMap: 'C:/art/Skin_Spec.png', occlusionMap: 'Skin_AO.png' }, {}]);
    const slots = r.materials[0].slots;
    expect(slots.find(s => s.slot === 'specularMap')).toMatchObject({ image: 'Skin_Spec.png', missing: false });
    expect(slots.find(s => s.slot === 'occlusionMap')).toMatchObject({ image: 'Skin_AO.png', missing: true });
    expect(r.missing).toContain('Skin_AO.png');
  });

  it('finds wrinkle maps by name', () => {
    expect(detectWrinkleMaps(['Head_Wrinkle_Normal.png', 'Head_Wrinkle_Mask.tga', 'Head_Normal.png'])).toEqual({
      normal: 'Head_Wrinkle_Normal.png', mask: 'Head_Wrinkle_Mask.tga',
    });
    expect(detectWrinkleMaps(['face_wrinkle_nrm.jpg'])).toEqual({ normal: 'face_wrinkle_nrm.jpg' });
    expect(detectWrinkleMaps(['wrinkles.png'])).toEqual({ normal: 'wrinkles.png' });
    expect(detectWrinkleMaps(['wrinkle_regions.png'])).toEqual({ mask: 'wrinkle_regions.png' });
    expect(detectWrinkleMaps(['Head_Normal.png', 'notes_wrinkle.txt'])).toEqual({});
  });

  it('matches supplied images to the missing names, whatever their case', () => {
    const f = (n: string) => new File([new Uint8Array(1)], n);
    const { files, ignored } = matchMissing(['Skin_Normal.png'], [f('skin_normal.PNG'), f('other.png')]);
    expect(files.map(x => x.name)).toEqual(['skin_normal.PNG']);
    expect(ignored).toBe(1);
  });
});
