import { describe, expect, it } from 'vitest';
import { GLTFLoader } from '../src/graphics/utils/gltfLoader';

// `keepMaterialJson`: the descriptor parse also hands back each material as the file wrote it, and the image
// behind every texture those materials name, so a writer (the Creator's rigged-model export) can re-emit the
// materials as authored. A texture named only inside an extension must be found too.

const JPEG = new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 0, 0x10]);

function file(materials: object[], images: { uri: string }[], textures: { source: number }[], primitiveMaterials: (number | undefined)[]): File {
  const floats = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const json = {
    asset: { version: '2.0' },
    buffers: [{ uri: `data:application/octet-stream;base64,${Buffer.from(floats.buffer).toString('base64')}`, byteLength: 36 }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
    images, textures, materials,
    meshes: [{ primitives: primitiveMaterials.map(material => ({ attributes: { POSITION: 0 }, ...(material !== undefined ? { material } : {}) })) }],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
  };
  return new File([JSON.stringify(json)], 'model.gltf');
}

const materials = [
  { name: 'Coat', pbrMetallicRoughness: { baseColorTexture: { index: 0, extensions: { KHR_texture_transform: { scale: [2, 2] } } } },
    extensions: { KHR_materials_clearcoat: { clearcoatFactor: 1, clearcoatTexture: { index: 1 } } } },
  { name: 'Plain', pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] } },
];
const images = [{ uri: 'base.jpg' }, { uri: 'coat.jpg' }];
const textures = [{ source: 0 }, { source: 1 }];
const files = () => [file(materials, images, textures, [1, 0, undefined]), new File([JPEG], 'base.jpg'), new File([JPEG], 'coat.jpg')];

describe('GLTFLoader keepMaterialJson', () => {
  it('leaves the result as it was without the option', async () => {
    const parsed = await new GLTFLoader().parseDescriptorsFromFiles(files(), true);
    expect(parsed.materialJson).toBeUndefined();
    expect(parsed.textureImages).toBeUndefined();
  });

  it('gives each descriptor slot its material as written, and null for the default one', async () => {
    const parsed = await new GLTFLoader().parseDescriptorsFromFiles(files(), true, { keepMaterialJson: true });
    // Slots are made in the order primitives use them: Plain (1), Coat (0), then the default.
    expect(parsed.materials).toHaveLength(3);
    expect(parsed.materialJson).toEqual([materials[1], materials[0], null]);
    // A copy, never the parser's own object.
    (parsed.materialJson![1] as any).name = 'changed';
    expect(materials[0].name).toBe('Coat');
  });

  it('maps every texture the materials name to its image, extensions included', async () => {
    const parsed = await new GLTFLoader().parseDescriptorsFromFiles(files(), true, { keepMaterialJson: true });
    const base = parsed.textureImages![0], coat = parsed.textureImages![1];
    expect(base).toBeTypeOf('number');
    expect(coat).toBeTypeOf('number');
    expect(base).not.toBe(coat);
    expect(parsed.images[base!]).toMatchObject({ kind: 'file', fileName: 'base.jpg' });
    expect(parsed.images[coat!]).toMatchObject({ kind: 'file', fileName: 'coat.jpg' });
  });
});
