import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The shader side of a transparent surface's coverage maps, the glTF map rule, the specular map and Refraction's
 * base-colour tint, held in place: each forward chunk reads `coverageMaps` and uses the result where it used the
 * opacity, the mask stops cutting while it is the opacity map, both PBR twins multiply the map by its factor under
 * `factorsScaleMaps`, and the translucent shadow caster reads the same textures the surface does.
 */

const WGSL = join(__dirname, '..', 'src', 'graphics', 'shaders', 'wgsl');
const read = (rel: string) => readFileSync(join(WGSL, rel), 'utf-8').replace(/\r\n/g, '\n');

const FORWARD = ['chunks/pbrForward.wgsl', 'chunks/blinnPhongForward.wgsl', 'chunks/celForward.wgsl', 'chunks/basicForward.wgsl'];

describe('the coverage maps in the forward chunks', () => {
    it('declare `coverageMaps` in the material block, before the extras members', () => {
        for (const file of FORWARD) {
            const src = read(file);
            const member = src.indexOf('    coverageMaps: i32,');
            expect(member, file).toBeGreaterThan(-1);
            expect(member, file).toBeLessThan(src.indexOf('#include "./materialExtrasMembers.wgsl"'));
        }
    });

    it('take the opacity map in every chunk, and the base alpha in every lit one', () => {
        for (const file of FORWARD) {
            const src = read(file);
            expect(src, file).toMatch(/\(u_material\.coverageMaps & 2\) != 0/);
            if (file !== 'chunks/basicForward.wgsl') expect(src, file).toMatch(/\(u_material\.coverageMaps & 1\) != 0\) \{ surfCoverage \*= baseAlpha; \}/);
        }
    });

    it('stop the mask cutting while it is the opacity map, with one fetch for both uses in the lit chunks', () => {
        for (const file of ['chunks/pbrForward.wgsl', 'chunks/blinnPhongForward.wgsl', 'chunks/celForward.wgsl']) {
            const src = read(file);
            expect(src, file).toMatch(/let maskIsOpacity = \(u_material\.coverageMaps & 2\) != 0;/);
            expect(src, file).toMatch(/if \(!maskIsOpacity && u_material\.alphaCutoff > 0\.0/);
            expect(src, file).toMatch(/if \(maskIsOpacity\) \{ surfCoverage \*= maskValue; \}/);
            // One sample of the mask, shared: a second inlined sampleSurface is seconds of FXC under WebGL2.
            expect(src.split('sampleSurface(u_material_maskMap_texture').length - 1, file).toBe(1);
        }
        expect(read('chunks/basicForward.wgsl')).toMatch(/u_material\.hasMaskMap != 0 && u_material\.alphaCutoff > 0\.0 && \(u_material\.coverageMaps & 2\) == 0/);
        // PBR's base-alpha cutout takes over then.
        expect(read('chunks/pbrForward.wgsl')).toMatch(/\(u_material\.hasMaskMap == 0 \|\| maskIsOpacity\) && u_material\.alphaCutoff > 0\.0/);
    });

    it('blend and refract with the coverage, not the bare opacity', () => {
        for (const file of ['chunks/pbrForward.wgsl', 'chunks/blinnPhongForward.wgsl', 'chunks/celForward.wgsl']) {
            const src = read(file);
            expect(src, file).toMatch(/extrasCoverage\(surfCoverage,/);
            expect(src, file).not.toMatch(/extrasCoverage\(u_material\.opacity/);
        }
        expect(read('chunks/pbrForward.wgsl')).toMatch(/if \(u_lighting\.u_isTransparent != 0\) \{ alpha = surfCoverage; \}/);
        expect(read('chunks/blinnPhongForward.wgsl')).toMatch(/transparentFogApply\(result, fogHere\), surfCoverage\)/);
        expect(read('chunks/celForward.wgsl')).toMatch(/transparentFogApply\(result, fogHere\), surfCoverage\)/);
    });
});

describe('the glTF map rule and the specular map', () => {
    it('multiply a map by its factor in both PBR twins and the decals, under factorsScaleMaps', () => {
        for (const file of ['chunks/pbrForward.wgsl', 'chunks/pbrGBuffer.wgsl', 'decalSurface.wgsl']) {
            const src = read(file);
            expect(src, file).toMatch(/roughness = select\(orm\.g, roughness \* orm\.g, scaled\);/);
            expect(src, file).toMatch(/metallic = select\(orm\.b, metallic \* orm\.b, scaled\);/);
        }
        for (const file of ['chunks/pbrForward.wgsl', 'chunks/pbrGBuffer.wgsl', 'chunks/decal.wgsl'])
            expect(read(file), file).toMatch(/factorsScaleMaps: i32,/);
    });

    it('scale the reflectance by the packed alpha in both PBR twins', () => {
        for (const file of ['chunks/pbrForward.wgsl', 'chunks/pbrGBuffer.wgsl']) {
            const src = read(file);
            expect(src, file).toMatch(/hasSpecularMap: i32,/);
            expect(src, file).toMatch(/if \(u_material\.hasSpecularMap != 0\) \{ specularLevel = orm\.a; \}/);
            expect(src, file).toMatch(/var reflectance = u_material\.reflectance \* specularLevel;/);
        }
    });
});

describe('Refraction\'s base-colour tint', () => {
    it('weighs the base colour\'s tint in every lit chunk and the caster', () => {
        expect(read('chunks/materialExtrasMembers.wgsl')).toMatch(/refractBaseTint: f32,/);
        for (const file of ['chunks/pbrForward.wgsl', 'chunks/blinnPhongForward.wgsl', 'chunks/celForward.wgsl'])
            expect(read(file), file).toMatch(/let xTint = mix\(vec3<f32>\(1\.0\), \w+, clamp\(u_material\.refractBaseTint, 0\.0, 1\.0\)\);/);
        const caster = read('chunks/translucentShadowCaster.wgsl');
        expect(caster).toMatch(/let xtTint = mix\(vec3<f32>\(1\.0\), xtBase, clamp\(u_tintCaster\.u_tintTarget\.z, 0\.0, 1\.0\)\);/);
        expect(caster).toMatch(/u_tintAbsorb\.rgb \* xtTint \* \(xtK/);
        expect(caster).toMatch(/u_tintAbsorb\.rgb \* xtTint \* \(\(1\.0 - xtA\)/);
    });
});

describe('the translucent shadow caster', () => {
    it('binds the opacity map and the packed ORM, and reads them as the surface does', () => {
        const src = read('chunks/translucentShadowCaster.wgsl');
        expect(src).toMatch(/@group\(0\) @binding\(6\) var u_tintOpacity_texture: texture_2d<f32>;/);
        expect(src).toMatch(/@group\(0\) @binding\(8\) var u_tintOrm_texture: texture_2d<f32>;/);
        expect(src).toMatch(/if \(\(xtAlphaBits & 1u\) != 0u\) \{ xtA \*= xtColor\.a; \}/);
        expect(src).toMatch(/if \(\(xtAlphaBits & 2u\) != 0u\) \{ xtA \*= xtOpacity; \}/);
        expect(src).toMatch(/if \(u_tintCaster\.u_tintTarget\.y > 1\.5\) \{ xtMetal \*= xtOrmMetal; \}/);
    });
});
