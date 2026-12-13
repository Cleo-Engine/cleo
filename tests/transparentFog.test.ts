import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import './helpers/features';
import { TRANSPARENT_FOG_PROGRAMS } from '../src/graphics/render/transparentFog';
import { FORWARD_PROGRAMS } from '../src/graphics/render/programs';
import { createProgramUsage, programsFor, usageFromSceneJson } from '../src/graphics/programUsage';

// The fog the TRANSPARENTS are seen through (render/transparentFog.ts). The fullscreen fog passes fog the opaque
// scene before the transparents draw, so every transparent draw fogs itself at its own depth, with the same
// fog. These pin that it is the same fog, that every transparent program takes it, and the compositing.

const WGSL = join(__dirname, '..', 'src', 'graphics', 'shaders', 'wgsl');
const read = (rel: string) => readFileSync(join(WGSL, rel), 'utf-8').replace(/\r\n/g, '\n');

describe('the transparents\' fog', () => {
    it('is the opaque passes\' fog, by one formula', () => {
        // The height fog: skyFog.wgsl and the transparents' bake share the integral and the colour lookup.
        const skyFog = read('skyFog.wgsl');
        const build = read('transparentFogBuild.wgsl');
        for (const [name, src] of [['skyFog', skyFog], ['transparentFogBuild', build]] as const) {
            expect(src, name).toMatch(/#include "\.\/chunks\/skyFogCommon\.wgsl"/);
            expect(src, name).toMatch(/skyFogTau\(/);
            expect(src, name).toMatch(/skyFogHorizonDir\(/);
        }
        expect(skyFog).not.toMatch(/fn opticalDepth\(/);
        // The volumetric fog: one atlas layout, read by its apply pass and by the bake.
        expect(read('chunks/volumetricFogCommon.wgsl')).toMatch(/#include "\.\/froxelAtlas\.wgsl"/);
        expect(read('chunks/volumetricFogCommon.wgsl')).toMatch(/return froxelSampleAtlas\(atlas, smp, uv, z, u_fogv\.u_grid\);/);
        expect(build).toMatch(/froxelSampleAtlas\(u_integrated_texture/);
        // Composed in the order the fullscreen passes run: the height fog first, the volumetric fog over it.
        expect(build.indexOf('skyFogTau(')).toBeLessThan(build.indexOf('froxelSampleAtlas('));
    });

    it('is taken by every forward material and by the particles', () => {
        for (const chunk of ['pbrForward', 'blinnPhongForward', 'celForward', 'basicForward', 'particleDraw']) {
            const src = read(`chunks/${chunk}.wgsl`);
            expect(src, chunk).toMatch(/#include "\.\/transparentFog\.wgsl"/);
            // Its atlas in the chunk's own group 0, by the name the bind groups special-case (FOG_VOLUME_FIELD).
            expect(src, chunk).toMatch(/@group\(0\) @binding\(\d+\) var u_fogVolume_texture: texture_2d<f32>;/);
            expect(src, chunk).toMatch(/transparentFogAt\(/);
        }
        // Basic carries no lit varyings: its vertex stages pass the world position for it.
        expect(read('chunks/basicVarying.wgsl')).toMatch(/worldPos: vec3<f32>/);
        for (const v of ['basicVertex', 'basicSkinnedVertex', 'basicInstancedVertex'])
            expect(read(`chunks/${v}.wgsl`), v).toMatch(/out\.worldPos = world\.xyz;/);
    });

    it('fogs the programs of every transparent forward draw', () => {
        // Each forward material program a transparent model can draw with, extras variants included.
        const families = /^(pbr|blinn_phong|cel|basic)(Skinned)?(Pom)?(Extras)?$/;
        for (const name of Object.keys(FORWARD_PROGRAMS).filter(n => families.test(n)))
            expect(TRANSPARENT_FOG_PROGRAMS, name).toContain(name);
    });

    it('only dims additive particles, and fogs a blended one as far as it covers', () => {
        const src = read('chunks/particleDraw.wgsl');
        expect(src).toMatch(/if \(blend == 1\) \{ return vec4<f32>\(rgb \* fog\.t \* color\.a, 0\.0\); \}/);
        expect(src).toMatch(/return vec4<f32>\(rgb \* fog\.t \* color\.a \+ fog\.s \* coverage, coverage\);/);
    });

    it('composites exactly over a background that the fog passes fogged', () => {
        // One channel. Behind the glass a wall `b`, fogged by the opaque passes to `b T + S` (T and S the fog
        // from the camera; the glass sits inside it, at the same depth here). The glass, fogged by itself and
        // blended at alpha a, must give what the fog would give over the glass-and-wall composite.
        for (const [c, b, a, T, S] of [[0.8, 0.2, 0.6, 0.4, 0.3], [2.0, 0.0, 1.0, 0.1, 0.5], [0.0, 1.0, 0.25, 0.9, 0.05]]) {
            const background = b * T + S;
            const drawn = (c * T + S) * a + background * (1 - a);
            const truth = (c * a + b * (1 - a)) * T + S;
            expect(drawn).toBeCloseTo(truth, 10);
        }
        // Underwater, then the height fog, then the volumetric fog: composing them as the bake does
        // (`T = T1 T2`, `S = S1 T2 + S2`) is the same as applying them one after the other.
        const apply = (x: number, t: number, s: number) => x * t + s;
        const [t1, s1, t2, s2, t3, s3, x] = [0.7, 0.1, 0.5, 0.2, 0.8, 0.05, 1.3];
        const T12 = t1 * t2, S12 = s1 * t2 + s2;
        const T = T12 * t3, S = S12 * t3 + s3;
        expect(apply(x, T, S)).toBeCloseTo(apply(apply(apply(x, t1, s1), t2, s2), t3, s3), 12);
    });

    it('ships the bake with either fog', () => {
        const scene = (node: object) => {
            const use = createProgramUsage();
            usageFromSceneJson({ type: 'scene', children: [node] }, use);
            return programsFor(use);
        };
        expect(scene({ type: 'volumetricFog' })).toContain('transparentFogBuild');
        expect(scene({ type: 'skyAtmosphere', atmosphere: { fogEnabled: true } })).toContain('transparentFogBuild');
        expect(scene({ type: 'skyAtmosphere', atmosphere: { fogEnabled: false } })).not.toContain('transparentFogBuild');
    });
});
