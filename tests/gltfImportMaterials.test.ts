import { describe, expect, it } from 'vitest';
import { GLTFLoader } from '../src/graphics/utils/gltfLoader';
import { refineImportedMaterials } from '../src/graphics/utils/importMaterials';
import { materialFromDescriptor } from '../src/graphics/utils/materialFromDescriptor';
import { isExtraOn } from '../src/graphics/materialExtras';

/**
 * A .gltf through the reader and the import rules end to end, as the import worker runs them (with no image decoder,
 * as in Node: the rules then read what the images' headers say): the descriptors carry what the file said, the image
 * names the exporter gave, and the materials come out of the rules as the standards and the repairs say.
 */

const JPEG = new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 0, 0x10]);
const PNG_RGBA = (() => {
    const b = new Uint8Array(40);
    b.set([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 0);
    b[25] = 6;
    return b;
})();

function gltf(materials: object[], images: { uri: string; name?: string }[], extensionsUsed: string[] = []): File {
    // One triangle per material, with uvs.
    const tri = [0, 0, 0, 1, 0, 0, 0, 1, 0];
    const nrm = [0, 0, 1, 0, 0, 1, 0, 0, 1];
    const uv = [0, 0, 1, 0, 0, 1];
    const floats = new Float32Array([...tri, ...nrm, ...uv]);
    const data = `data:application/octet-stream;base64,${Buffer.from(floats.buffer).toString('base64')}`;
    const json = {
        asset: { version: '2.0' },
        extensionsUsed,
        buffers: [{ uri: data, byteLength: floats.byteLength }],
        bufferViews: [
            { buffer: 0, byteOffset: 0, byteLength: 36 },
            { buffer: 0, byteOffset: 36, byteLength: 36 },
            { buffer: 0, byteOffset: 72, byteLength: 24 },
        ],
        accessors: [
            { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
            { bufferView: 1, componentType: 5126, count: 3, type: 'VEC3' },
            { bufferView: 2, componentType: 5126, count: 3, type: 'VEC2' },
        ],
        images,
        textures: images.map((_, i) => ({ source: i })),
        materials,
        meshes: materials.map((_, i) => ({ name: `Part${i}`, primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, material: i }] })),
        nodes: materials.map((_, i) => ({ mesh: i })),
        scenes: [{ nodes: materials.map((_, i) => i) }],
    };
    return new File([JSON.stringify(json)], 'model.gltf');
}

describe('a Poly Haven-style lantern, end to end', () => {
    const materials = [
        { name: 'Lantern_01_brass', doubleSided: true, extensions: { KHR_materials_transmission: { transmissionFactor: 1 } },
          pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicRoughnessTexture: { index: 1 } } },
        { name: 'Lantern_01_glass', alphaMode: 'BLEND', doubleSided: true,
          pbrMetallicRoughness: { baseColorTexture: { index: 2 }, metallicRoughnessTexture: { index: 1 } } },
    ];
    const images = [
        { uri: 'textures/Lantern_01_brass_diff_1k.jpg', name: 'Lantern_01_brass_diff' },
        { uri: 'textures/Lantern_01_brass_arm_1k.jpg', name: 'Lantern_01_brass_metallic-Lantern_01_brass_roughness' },
        // The glass's own entry: the same JPEG, under the exporter's merged name.
        { uri: 'textures/Lantern_01_brass_diff_1k.jpg', name: 'Lantern_01_brass_diff-Lantern_01_brass_opacity' },
    ];
    const files = () => [
        gltf(materials, images, ['KHR_materials_transmission']),
        new File([JPEG], 'Lantern_01_brass_diff_1k.jpg'),
        new File([JPEG], 'Lantern_01_brass_arm_1k.jpg'),
        new File([PNG_RGBA], 'Lantern_01_brass_opacity_1k.png'),
    ];

    it('describes what the file said, and the image names', async () => {
        const parsed = await new GLTFLoader().parseDescriptorsFromFiles(files(), false);
        expect(parsed.materials[0].source).toMatchObject({ alphaMode: 'OPAQUE', metallicFactor: 1, transmission: { factor: 1 } });
        expect(parsed.materials[1].source).toMatchObject({ alphaMode: 'BLEND', opacityFactor: 1 });
        expect(parsed.imageNames).toContain('Lantern_01_brass_diff');
    });

    it('restores the glass\'s opacity map and makes it glass, with a note for each change', async () => {
        const fs = files();
        const parsed = await new GLTFLoader().parseDescriptorsFromFiles(fs, false);
        await refineImportedMaterials(parsed, fs, 'gltf', null);
        const glass = parsed.materials[1];
        expect(parsed.images[glass.textures.mask!]).toEqual({ kind: 'file', fileName: 'Lantern_01_brass_opacity_1k.png' });
        expect(glass.opacityFromMask).toBe(true);
        expect(glass.translucentShadow).toBe(true);
        const m = materialFromDescriptor(glass, { baseColorTexture: 'a', mask: 'b', metallicRoughnessTexture: 'c' });
        expect(isExtraOn(m, 'refraction')).toBe(true);
        expect(isExtraOn(m, 'backFacesFirst')).toBe(true);
        expect(m.config.transparent).toBe(true);
        expect(parsed.notes?.some(n => n.material === 'Lantern_01_glass' && n.rule === 'glass-guess')).toBe(true);
        // The brass: its metal unmeasured without a decoder, its transmission stays (and writes depth).
        expect(parsed.materials[0].depthWrite).toBe(true);
    });
});

describe('a plain material', () => {
    it('keeps its factor, now scaling any map (the glTF rule)', async () => {
        const files = [gltf([{ name: 'Plain', pbrMetallicRoughness: { metallicFactor: 0.5 } }], [])];
        const parsed = await new GLTFLoader().parseDescriptorsFromFiles(files, false);
        await refineImportedMaterials(parsed, files, 'gltf', null);
        const m = materialFromDescriptor(parsed.materials[0], {});
        expect(m.properties.get('factorsScaleMaps')).toBe(true);
        expect(m.properties.get('metallic')).toBe(0.5);
    });
});
