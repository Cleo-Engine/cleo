import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Translucent Shadow's shader side held in place: the receiving chunk (chunks/shadowTint.wgsl) is in the programs
 * that colour their light with it and nowhere else -- not the custom-material prelude (tests/preludeFrozen.test.ts),
 * not the lit particles, whose texture units are spent -- and the casting chunk stays in step with the surface.
 */

const WGSL = join(__dirname, '..', 'src', 'graphics', 'shaders', 'wgsl');
const read = (rel: string) => readFileSync(join(WGSL, rel), 'utf-8').replace(/\r\n/g, '\n');
const count = (src: string, needle: string) => src.split(needle).length - 1;

const RECEIVERS: [string, string][] = [
    ['deferredLighting.wgsl', '#include "./chunks/shadowTint.wgsl"'],
    ['chunks/pbrForward.wgsl', '#include "./shadowTint.wgsl"'],
    ['chunks/blinnPhongForward.wgsl', '#include "./shadowTint.wgsl"'],
    ['chunks/celForward.wgsl', '#include "./shadowTint.wgsl"'],
    ['terrainForward.wgsl', '#include "./chunks/shadowTint.wgsl"'],
    ['volumetricFogInject.wgsl', '#include "./chunks/shadowTint.wgsl"'],
];

describe('the receiving chunk', () => {
    it('binds the tint atlas without a sampler, and its table in a block of its own', () => {
        const src = read('chunks/shadowTint.wgsl');
        expect(src).toMatch(/@group\(3\) @binding\(7\) var u_shadowTintAtlas_texture: texture_2d_array<f32>;/);
        expect(src).not.toMatch(/u_shadowTintAtlas_sampler/);
        expect(src).toMatch(/@group\(1\) @binding\(8\) var<uniform> u_shadowTintTable: ShadowTintTable;/);
        expect(src).toMatch(/textureLoad\(u_shadowTintAtlas_texture/);
    });

    it('is included once by every receiver, after the shadow library', () => {
        for (const [file, line] of RECEIVERS) {
            const src = read(file);
            expect(count(src, line), file).toBe(1);
        }
        // The programs that include those chunks put chunks/shadows.wgsl first.
        for (const program of ['pbr.wgsl', 'blinnPhong.wgsl', 'cel.wgsl', 'celInstanced.wgsl']) {
            const src = read(program);
            expect(src.indexOf('chunks/shadows.wgsl'), program).toBeLessThan(src.search(/chunks\/(pbr|blinnPhong|cel)Forward\.wgsl/));
        }
        for (const program of ['deferredLighting.wgsl', 'terrainForward.wgsl', 'volumetricFogInject.wgsl']) {
            const src = read(program);
            expect(src.indexOf('chunks/shadows.wgsl'), program).toBeLessThan(src.indexOf('chunks/shadowTint.wgsl'));
        }
    });

    it('tints the light at every sun and spot call site', () => {
        for (const [file] of RECEIVERS) {
            const src = read(file);
            expect(src, file).toMatch(/cleoSunTint\(/);
            expect(src, file).toMatch(/cleoSpotTint\(cl\.spotShadowLayer/);
        }
    });

    it('stays out of the prelude, the lit particles, the water and the god rays', () => {
        for (const file of ['chunks/shadows.wgsl', 'chunks/pbrLighting.wgsl', 'chunks/clusteredLights.wgsl',
                            'shadowsChunk.wgsl', 'clusteredLightsChunk.wgsl', 'chunks/particleDraw.wgsl',
                            'water.wgsl', 'volumetricGodRays.wgsl'])
            expect(read(file), file).not.toMatch(/shadowTint/);
    });
});

describe('the casting chunk', () => {
    it('ripples the caustics exactly as the surface ripples the view', () => {
        const caster = read('chunks/translucentShadowCaster.wgsl');
        const surface = read('chunks/materialExtrasTransparency.wgsl');
        for (const src of [caster, surface]) {
            expect(src).toMatch(/vec3<f32>\(0\.37, 0\.61, 0\.23\)/);
            expect(src).toMatch(/= 0\.35;/);
            expect(src).toMatch(/\) \* 1\.6;/);
            expect(src).toMatch(/\* 0\.6\)\);/);
        }
    });

    it('marches with loops whose counts are uniforms, never constants', () => {
        // A constant-bound loop of depth taps is unrolled by Direct3D's shader compiler under WebGL2 (ANGLE), and
        // the caustic program then took the page down for minutes while it compiled.
        const src = read('chunks/translucentShadowCaster.wgsl');
        expect(src).toMatch(/let xtSteps = max\(i32\(u_tintView\.u_tintViewParams\.w\), 1\);/);
        expect(src).toMatch(/for \(var xtK = 1; xtK <= xtSteps; xtK\+\+\)/);
        expect(src).toMatch(/for \(var xtB = 0; xtB < xtHalvings; xtB\+\+\)/);
    });

    it('keeps each stage to its own uniform block', () => {
        const src = read('chunks/translucentShadowCaster.wgsl');
        const fragment = src.slice(src.indexOf('@fragment'));
        expect(fragment).not.toMatch(/u_tintView\./);
        const vertex = src.slice(0, src.indexOf('@fragment'));
        expect(vertex).not.toMatch(/u_tintCaster\./);
    });

    it('is wrapped once per vertex family and pass', () => {
        const wrappers: Record<string, string[]> = {
            'translucentShadow.wgsl': [],
            'translucentShadowSkinned.wgsl': ['TINT_SKINNED'],
            'translucentShadowBasic.wgsl': ['TINT_BASIC'],
            'translucentShadowBasicSkinned.wgsl': ['TINT_BASIC', 'TINT_SKINNED'],
            'shadowCaustic.wgsl': ['TINT_CAUSTIC'],
            'shadowCausticSkinned.wgsl': ['TINT_CAUSTIC', 'TINT_SKINNED'],
        };
        for (const [file, defines] of Object.entries(wrappers)) {
            const src = read(file);
            expect(src, file).toMatch(/#include "\.\/chunks\/translucentShadowCaster\.wgsl"/);
            for (const d of ['TINT_SKINNED', 'TINT_BASIC', 'TINT_CAUSTIC'])
                expect(src.includes(`#define ${d} 1`), `${file} ${d}`).toBe(defines.includes(d));
        }
    });
});
