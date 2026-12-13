import { describe, expect, it } from 'vitest';
import { mapFileName, materialAssetFiles, materialFromAsset, materialToAsset, readMaterialAsset } from '../src/core/materialAsset';

// A Material asset carries its maps as image files, not texture ids (which only mean something inside one page):
// written from a serialized material and read back into one, with the same maps in the same slots.

const png = (n: number) => ({ bytes: new Uint8Array([n]), mime: 'image/png', config: { colorSpace: n === 1 ? 'srgb' : 'linear' } });

const serialized = () => ({
  type: 'pbr', baseColor: [1, 0.5, 0.25], roughness: 0.6,
  textures: { baseColorTexture: 'Skin_BaseColor.png', normalMap: 'textures/Skin_Normal.png (2)', occlusionMap: null, emissiveMap: 'Skin_BaseColor.png', mask: 'gone' },
});
const bytesOf = (id: string) => (id === 'Skin_BaseColor.png' ? png(1) : id === 'textures/Skin_Normal.png (2)' ? png(2) : null);

describe('Material assets', () => {
  it('names a map after its image, safely and once', () => {
    const taken = new Set<string>();
    expect(mapFileName('textures/Skin Normal.png (2)', 'image/png', taken)).toBe('Skin Normal.png');
    expect(mapFileName('Skin Normal.png', 'image/png', taken)).toBe('Skin Normal (2).png');
    expect(mapFileName('a:b*c', 'image/jpeg', taken)).toBe('a_b_c.jpg');
    expect(mapFileName('uuid-1234', 'image/webp', taken)).toBe('uuid-1234.webp');
  });

  it('writes the maps as files, a texture two slots share once, and empties the slots', () => {
    const { json, images } = materialToAsset(serialized(), bytesOf);
    expect(images.map(i => i.name)).toEqual(['Skin_BaseColor.png', 'Skin_Normal.png']);
    expect(json.textures).toEqual({
      baseColorTexture: { file: 'Skin_BaseColor.png', config: { colorSpace: 'srgb' } },
      normalMap: { file: 'Skin_Normal.png', config: { colorSpace: 'linear' } },
      emissiveMap: { file: 'Skin_BaseColor.png', config: { colorSpace: 'srgb' } },
    });
    // A map whose bytes are not kept is left out; every slot in the material itself is empty.
    expect(Object.values(json.material.textures as object).every(v => v === null)).toBe(true);
    expect(json.material.baseColor).toEqual([1, 0.5, 0.25]);
  });

  it('reads back into a material with each map registered once, in its slots', () => {
    const { json } = materialToAsset(serialized(), bytesOf);
    const registered: string[] = [];
    const back = materialFromAsset(readMaterialAsset(JSON.parse(JSON.stringify(json)))!, (file, config) => {
      registered.push(`${file}:${(config as { colorSpace?: string })?.colorSpace}`);
      return `creator.mat.x/${file}`;
    });
    expect(registered).toEqual(['Skin_BaseColor.png:srgb', 'Skin_Normal.png:linear']);
    expect(back.textures).toEqual({
      baseColorTexture: 'creator.mat.x/Skin_BaseColor.png', normalMap: 'creator.mat.x/Skin_Normal.png', occlusionMap: null,
      emissiveMap: 'creator.mat.x/Skin_BaseColor.png', mask: null,
    });
    // A missing file leaves its slot empty.
    expect(materialFromAsset(json, () => null).textures).toMatchObject({ baseColorTexture: null, normalMap: null });
  });

  it('writes the JSON, the images and a sidecar naming them', () => {
    const { json, images } = materialToAsset(serialized(), bytesOf);
    const files = materialAssetFiles('Hero Skin', json, images);
    expect(files.map(f => f.name)).toEqual(['Hero_Skin.material.json', 'Skin_BaseColor.png', 'Skin_Normal.png', 'Hero_Skin.json']);
    const side = JSON.parse(new TextDecoder().decode(files[3].bytes));
    expect(side).toMatchObject({ generator: 'material', output: { material: 'Hero_Skin.material.json', textures: ['Skin_BaseColor.png', 'Skin_Normal.png'] } });
    expect(readMaterialAsset(null)).toBeNull();
    expect(readMaterialAsset({ version: 1 })).toBeNull();
  });
});
