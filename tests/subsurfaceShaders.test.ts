import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
// @ts-expect-error -- plain .mjs shared with the bundler config; it has no declarations.
import { translateWgsl } from '../tools/wgslTranslate.mjs';
// @ts-expect-error -- same.
import { resolveIncludes, listVariants } from '../tools/shaderIncludes.mjs';
import { physicalFor, EXTRAS_LOGICAL_NAMES, LAZY_LOGICAL_NAMES } from '../src/graphics/programVariants';
import { PROGRAM_CLASS } from '../src/graphics/programClass';
import { createProgramUsage, usageFromSceneJson } from '../src/graphics/programUsage';
import { SUBSURFACE_LIGHTING_PROGRAM } from '../src/graphics/render/subsurface';
import {
    SSS_ABSORPTION, SSS_BACK_LIGHT, SSS_FAR_SIGMA, SSS_GH_NODES, SSS_GH_WEIGHTS, SSS_KERNEL_EXTENT, SSS_METRES_PER_RADIUS,
    SSS_NEAR_SIGMA, SSS_NEAR_WEIGHT, SSS_PENUMBRA, SSS_WRAP_ANGLE, SSS_WRAP_MAX_SIGMA,
} from '../src/graphics/subsurface';

// The Subsurface extra's shader side held to graphics/subsurface.ts and render/subsurface.ts: the deferred lighting's
// `sss` variants hand the screen-space blur a second target, the blur's loop is bounded by a uniform, and every
// number the shaders spell is the CPU twin's.

const WGSL = join(__dirname, '..', 'src', 'graphics', 'shaders', 'wgsl');
const read = (rel: string) => readFileSync(join(WGSL, rel), 'utf-8').replace(/\r\n/g, '\n');

async function compile(file: string, tag: string | null): Promise<{ fragment?: string }> {
    const path = join(WGSL, file);
    const source = readFileSync(path, 'utf-8');
    const variant = tag === null ? null : (listVariants(source) as { tag: string; defines: object }[]).find(v => v.tag === tag);
    if (tag !== null && !variant) throw new Error(`${file} has no variant ${tag}`);
    const composed = resolveIncludes(source, dirname(path), {
        read: (p: string) => readFileSync(p, 'utf-8'),
        resolve: (dir: string, rel: string) => join(dir, rel),
        defines: variant?.defines ?? {},
    });
    return translateWgsl(composed, path);
}

const outputs = (glsl: string | undefined) => [...(glsl ?? '').matchAll(/layout\(location = (\d+)\) out vec4 (\w+);/g)].map(m => m[1]);

describe('the deferred lighting\'s Subsurface split', () => {
    it('is a lazy extras variant of each shadow filter', () => {
        expect(physicalFor(SUBSURFACE_LIGHTING_PROGRAM, 0)).toBe('deferredLighting~pcf.sss.extras');
        expect(physicalFor(SUBSURFACE_LIGHTING_PROGRAM, 1)).toBe('deferredLighting~poisson.sss.extras');
        expect(EXTRAS_LOGICAL_NAMES).toContain(SUBSURFACE_LIGHTING_PROGRAM);
        expect(LAZY_LOGICAL_NAMES.has(SUBSURFACE_LIGHTING_PROGRAM)).toBe(true);
        const tags = (listVariants(read('deferredLighting.wgsl')) as { tag: string; defines: Record<string, number> }[])
            .filter(v => v.defines.CLEO_SSS_SPLIT === 1).map(v => v.tag);
        expect(tags).toEqual(['pcf.sss.extras', 'poisson.sss.extras']);
    });

    it('writes a second target in its own variants only', async () => {
        expect(outputs((await compile('deferredLighting.wgsl', 'pcf.sss.extras')).fragment)).toEqual(['0', '1']);
        expect(outputs((await compile('deferredLighting.wgsl', 'poisson.sss.extras')).fragment)).toEqual(['0', '1']);
        expect(outputs((await compile('deferredLighting.wgsl', 'pcf.extras')).fragment)).toEqual(['0']);
        expect(outputs((await compile('deferredLighting.wgsl', null)).fragment)).toEqual(['0']);
    });

    it('gathers the diffuse light apart, over the root of the albedo, with the view depth', () => {
        const src = read('deferredLighting.wgsl');
        expect(src).toMatch(/extrasDirectionalParts\(stSun, N, V, albedo, metallic, roughness, 1\.0 - sunShadow, extrasLit, true\)/);
        expect(src).toMatch(/extrasSpotParts\(stLight, worldPos, N, V, albedo, metallic, roughness, visibility,\s+extrasLit, true\)/);
        expect(src).toMatch(/xOut\.cleoSssDiffuseOut = vec4<f32>\(min\(max\(xDiffuse, vec3<f32>\(0\.0\)\) \/ xPre, vec3<f32>\(32768\.0\)\), viewDepth\);/);
        // The plain extras variants scatter in the shader instead.
        expect(src).toMatch(/#elif CLEO_EXTRAS\n {4}if \(extrasLighting\) \{\n {8}Lo \+= extrasDirectionalLight\(/);
    });

    it('filters the sun as wide as the material scatters, in the extras variants of both lit paths', () => {
        for (const [file, include] of [['deferredLighting.wgsl', './chunks/subsurfaceShadow.wgsl'],
                                       ['chunks/pbrForward.wgsl', './subsurfaceShadow.wgsl']]) {
            const src = read(file);
            expect(src, file).toContain(`#if CLEO_EXTRAS\n// The Subsurface extra's sun shadow`);
            expect(src, file).toContain(`#include "${include}"\n#endif`);
            expect(src, file).toMatch(new RegExp(String.raw`extrasSssSunShadow\(\w+, \w+, viewDepth, extrasLit\.sssRadius \* ${SSS_METRES_PER_RADIUS}\)`));
        }
        // Its own chunk, built from the frozen shadows chunk's helpers: no constants, which naga would put in the
        // vertex stage the variants keep byte-identical.
        const chunk = read('chunks/subsurfaceShadow.wgsl');
        expect(chunk).not.toMatch(/^const /m);
        expect(chunk).toMatch(/clamp\(xWidth \/ max\(xTexel, 1e-6\), max\(u_shadow\.u_shadowFilterRadius, 1\.5\), 6\.0\)/);
    });
});

describe('the Subsurface blur', () => {
    it('bounds its loop by a uniform, never a constant', () => {
        const kernel = read('chunks/subsurfaceKernel.wgsl');
        expect(kernel).toMatch(/let xN = max\(u_sss\.u_sssTaps, 1\);/);
        expect(kernel).toMatch(/for \(var xi = -xN; xi <= xN; xi\+\+\)/);
    });

    it('is two feature programs that the material asks for', () => {
        expect(PROGRAM_CLASS.subsurfaceBlur).toBe('feature');
        expect(PROGRAM_CLASS.subsurfaceComposite).toBe('feature');
        const use = createProgramUsage();
        usageFromSceneJson({ type: 'model', model: { material: { type: 'pbr', extras: { subsurface: { on: true } } } } }, use);
        for (const name of [SUBSURFACE_LIGHTING_PROGRAM, 'subsurfaceBlur', 'subsurfaceComposite'])
            expect(use.names.has(name), name).toBe(true);
        const plain = createProgramUsage();
        usageFromSceneJson({ type: 'model', model: { material: { type: 'pbr', extras: { clearcoat: { on: true } } } } }, plain);
        expect(plain.names.has('subsurfaceBlur')).toBe(false);
    });

    it('compiles, and puts back only what it changes', async () => {
        expect(outputs((await compile('subsurfaceBlur.wgsl', null)).fragment)).toEqual(['0']);
        expect(outputs((await compile('subsurfaceComposite.wgsl', null)).fragment)).toEqual(['0']);
        expect(read('subsurfaceComposite.wgsl')).toMatch(/return vec4<f32>\(\(xBlurred - xBefore\.rgb\) \* xPost, 0\.0\);/);
    });
});

describe('the Subsurface shaders spell the CPU twin\'s numbers', () => {
    it('in the blur\'s profile', () => {
        const kernel = read('chunks/subsurfaceKernel.wgsl');
        expect(kernel).toContain(`max(xW * ${SSS_NEAR_SIGMA}, vec3<f32>(1e-6))`);
        expect(kernel).toContain(`max(xW * ${SSS_FAR_SIGMA}, vec3<f32>(1e-6))`);
        expect(kernel).toContain(`return ${SSS_NEAR_WEIGHT} * exp(`);
        expect(kernel).toContain(`+ ${+(1 - SSS_NEAR_WEIGHT).toFixed(6)} * exp(`);
        expect(kernel).toContain(`min(xWidth * ${SSS_KERNEL_EXTENT} * xPerMetre, u_sss.u_sssMaxRadiusPx)`);
    });

    it('in the fallback and the light through', () => {
        const lighting = read('chunks/materialExtrasLighting.wgsl');
        expect(lighting).toContain(`let xD1 = xSigma * ${SSS_GH_NODES[1]};`);
        expect(lighting).toContain(`let xD2 = xSigma * ${SSS_GH_NODES[2]};`);
        expect(lighting).toContain(`vec3<f32>(${SSS_GH_WEIGHTS[0]} * max(xNoL, 0.0)) + ${SSS_GH_WEIGHTS[1]} * xPair1 + ${SSS_GH_WEIGHTS[2]} * xPair2`);
        expect(lighting).toContain(`(xLit.sssRadius * ${SSS_WRAP_ANGLE}), vec3<f32>(${SSS_WRAP_MAX_SIGMA.toFixed(1)})`);
        expect(lighting).toContain(`extrasSssSpread(xLit.sssColor) * (${SSS_PENUMBRA.toFixed(1)} * xLit.sssRadius)`);
        expect(lighting).toContain(`exp(-${SSS_ABSORPTION.toFixed(1)} * xT * xAbsorb)`);
        expect(lighting).toContain(`let xBehind = ${SSS_BACK_LIGHT} * clamp(-dot(xN, xL), 0.0, 1.0);`);
    });
});
