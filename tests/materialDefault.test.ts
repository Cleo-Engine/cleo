import { describe, expect, it } from 'vitest';
import { DEFAULT_MATERIAL_ROUGHNESS, Material } from '../src/graphics/material';
import { roughnessFromShininess } from '../src/core/math';

/**
 * The default material is PBR. `Material.Default` used to build Blinn-Phong; it now builds PBR (roughness 0.5 unless
 * told otherwise) and reads the Blinn-Phong names it used to take as their PBR counterparts, so a script written
 * against the old factory keeps its colour and maps. Blinn-Phong itself is `Material.BlinnPhong`, and saved
 * Blinn-Phong content (including a material with no type at all) still loads as Blinn-Phong.
 */

describe('Material.Default', () => {
    it('is PBR: white, not metallic, roughness 0.5', () => {
        const m = Material.Default();
        expect(m.type).toBe('pbr');
        expect(m.properties.get('baseColor')).toEqual([1, 1, 1]);
        expect(m.properties.get('metallic')).toBe(0);
        expect(m.properties.get('roughness')).toBe(DEFAULT_MATERIAL_ROUGHNESS);
        expect(DEFAULT_MATERIAL_ROUGHNESS).toBe(0.5);
        // Studio's (glTF's) rule for a new material: the sliders scale their maps.
        expect(m.properties.get('factorsScaleMaps')).toBe(true);
    });

    it('keeps the config it is given', () => {
        const m = Material.Default({}, { side: 'double', castShadow: false });
        expect(m.config.side).toBe('double');
        expect(m.config.castShadow).toBe(false);
    });

    it('reads the Blinn-Phong names as their PBR counterparts', () => {
        const m = Material.Default({
            diffuse: [0.2, 0.4, 0.6], emissive: [0.1, 0, 0], shininess: 32, opacity: 0.5,
            textures: { base: 'albedo', normal: 'nrm', emissive: 'glow', specular: 'spec', mask: 'cut', displacementMap: 'height' },
        });
        expect(m.type).toBe('pbr');
        expect(m.properties.get('baseColor')).toEqual([0.2, 0.4, 0.6]);
        expect(m.properties.get('emissiveFactor')).toEqual([0.1, 0, 0]);
        expect(m.properties.get('roughness')).toBeCloseTo(roughnessFromShininess(32), 10);
        expect(m.properties.get('roughness')).toBeCloseTo(0.8211, 3);
        expect(m.properties.get('opacity')).toBe(0.5);
        expect(m.textures.get('baseColorTexture')).toBe('albedo');
        expect(m.textures.get('normalMap')).toBe('nrm');
        expect(m.textures.get('emissiveMap')).toBe('glow');
        expect(m.textures.get('specularMap')).toBe('spec');
        expect(m.textures.get('maskMap')).toBe('cut');
        expect(m.textures.get('displacementMap')).toBe('height');
        expect(m.properties.get('hasBaseColorTexture')).toBe(true);
        expect(m.properties.get('hasNormalMap')).toBe(true);
        // No Blinn-Phong slot is written.
        expect(m.textures.has('baseTexture')).toBe(false);
        expect(m.properties.has('diffuse')).toBe(false);
        expect(m.properties.has('shininess')).toBe(false);
    });

    it('lets a PBR key win over its Blinn-Phong alias', () => {
        const m = Material.Default({
            diffuse: [1, 0, 0], baseColor: [0, 1, 0], shininess: 900, roughness: 0.3, metallic: 1,
            textures: { base: 'old', baseColorTexture: 'new' },
        });
        expect(m.properties.get('baseColor')).toEqual([0, 1, 0]);
        expect(m.properties.get('roughness')).toBe(0.3);
        expect(m.properties.get('metallic')).toBe(1);
        expect(m.textures.get('baseColorTexture')).toBe('new');
    });

    it('survives a save and a load as PBR', () => {
        const m = Material.Default({ diffuse: [0.3, 0.3, 0.3] });
        const back = Material.parse(JSON.parse(JSON.stringify(m.serialize())));
        expect(back.type).toBe('pbr');
        expect(back.properties.get('baseColor')).toEqual([0.3, 0.3, 0.3]);
        expect(back.properties.get('roughness')).toBe(0.5);
    });
});

describe('Material.BlinnPhong', () => {
    it('is the Blinn-Phong factory Material.Default used to be', () => {
        const m = Material.BlinnPhong({ diffuse: [0.5, 0.5, 0.5], shininess: 24 });
        expect(m.type).toBe('blinn_phong');
        expect(m.properties.get('diffuse')).toEqual([0.5, 0.5, 0.5]);
        expect(m.properties.get('shininess')).toBe(24);
        expect(Material.BlinnPhong().type).toBe('blinn_phong');
    });

    it('is what saved Blinn-Phong content loads as, a material with no type included', () => {
        expect(Material.parse(JSON.parse(JSON.stringify(Material.BlinnPhong({}).serialize()))).type).toBe('blinn_phong');
        expect(Material.parse({ diffuse: [1, 0, 0] }).type).toBe('blinn_phong');
        expect(Material.parse({ type: 'default' }).type).toBe('blinn_phong');
    });
});
