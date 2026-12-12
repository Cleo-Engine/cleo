import { describe, expect, it } from 'vitest';
import { isGlassIllum, mapFileOf, readMtl, roughnessFromShininess } from '../src/graphics/utils/mtlReader';

/** A Wavefront .mtl library, read for what assimp's OBJ importer loses (graphics/utils/mtlReader.ts). */

const LIBRARY = `# Blender MTL File: 'scene.blend'
# Material Count: 3

newmtl Glass
Ns 900.000000
Kd 0.800000 0.800000 0.800000
Tf 0.4 0.9 0.5
Ni 1.330000
d 0.250000
illum 7

newmtl Leaves
Kd 0.2 0.6 0.1
map_Kd -s 1 1 1 textures\\leaves_diffuse.png
map_d -clamp on textures/leaves_alpha.png
norm -bm 0.5 leaves_normal.png

newmtl PbrMetal
Pr 0.35
Pm 1
Ke 2 1 0
map_Pr metal_rough.png
map_Pm metal_metal.png
Tr 0.1
`;

describe('reading a library', () => {
    const lib = readMtl(LIBRARY);

    it('names its exporter and every material', () => {
        expect(lib.exporter).toBe('Blender');
        expect(lib.materials.map(m => m.name)).toEqual(['Glass', 'Leaves', 'PbrMetal']);
    });

    it('reads the transparency and glass keys', () => {
        const glass = lib.materials[0];
        expect(glass.d).toBe(0.25);
        expect(glass.Ni).toBe(1.33);
        expect(glass.illum).toBe(7);
        expect(glass.Tf).toEqual([0.4, 0.9, 0.5]);
        expect(glass.Ns).toBe(900);
    });

    it('reads maps by file name, options and folders dropped', () => {
        const leaves = lib.materials[1];
        expect(leaves.maps.Kd).toBe('leaves_diffuse.png');
        expect(leaves.maps.d).toBe('leaves_alpha.png');
        expect(leaves.maps.norm).toBe('leaves_normal.png');
    });

    it('reads the PBR extension', () => {
        const metal = lib.materials[2];
        expect(metal.Pr).toBe(0.35);
        expect(metal.Pm).toBe(1);
        expect(metal.Ke).toEqual([2, 1, 0]);
        expect(metal.maps.Pr).toBe('metal_rough.png');
        expect(metal.maps.Pm).toBe('metal_metal.png');
        expect(metal.Tr).toBe(0.1);
    });
});

describe('the conventions', () => {
    it('turns a Phong exponent into roughness as 1 - sqrt(Ns / 1000)', () => {
        expect(roughnessFromShininess(0)).toBe(1);
        expect(roughnessFromShininess(1000)).toBe(0);
        expect(roughnessFromShininess(250)).toBeCloseTo(0.5);
        expect(roughnessFromShininess(5000)).toBe(0);
    });

    it('knows the glass illumination models', () => {
        for (const i of [4, 6, 7, 9]) expect(isGlassIllum(i)).toBe(true);
        for (const i of [0, 1, 2, 3, 5, 8, undefined]) expect(isGlassIllum(i)).toBe(false);
    });

    it('takes a map statement\'s file whatever options come first', () => {
        expect(mapFileOf('-o 0.5 0.5 tex.png')).toBe('tex.png');
        expect(mapFileOf('-o 0.5 tex.png')).toBe('tex.png');
        expect(mapFileOf('-mm 0 1 -imfchan r C:\\maps\\tex.png')).toBe('tex.png');
        expect(mapFileOf('')).toBeUndefined();
    });
});
