import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { resolveIncludes } from '../tools/shaderIncludes.mjs';
import { assembleCustomFragment, customWgslHash } from '../src/graphics/systems/customShaders';
import { GBUFFER_CLEARS, GBUFFER_SURFACE_TARGETS, GBUFFER_TARGETS } from '../src/graphics/render/gBufferLayout';
import type { CustomUniform } from '../src/graphics/material';

/**
 * The G-buffer's fourth target, `gExtras` (render/gBufferLayout.ts): a material's lighting extras.
 *
 * WebGPU rejects a pipeline whose shader has no output for a target with a non-zero write mask, and on WebGL2
 * an enabled draw buffer the shader does not write holds an undefined value. So EVERY program drawn into the
 * G-buffer declares the output and writes it — except a custom deferred material, whose stored WGSL is
 * hash-checked against its Vulkan source and therefore must not change.
 */

const WGSL = join(__dirname, '..', 'src', 'graphics', 'shaders', 'wgsl');

function modules(): { name: string; source: string }[] {
    return readdirSync(WGSL)
        .filter(entry => entry.endsWith('.wgsl'))
        .map(entry => {
            const file = join(WGSL, entry);
            const source = resolveIncludes(readFileSync(file, 'utf-8'), dirname(file), {
                read: (p: string) => readFileSync(p, 'utf-8'),
                resolve: (dir: string, rel: string) => join(dir, rel),
            });
            return { name: entry, source: source.replace(/\r\n/g, '\n') };
        });
}

describe('the G-buffer extras target', () => {
    it('is the fourth of four, and clears to "no extras"', () => {
        expect(GBUFFER_TARGETS).toBe(4);
        expect(GBUFFER_SURFACE_TARGETS).toBe(3);
        expect(GBUFFER_CLEARS[3]).toEqual([0, 0, 0, 0]);
        expect(GBUFFER_CLEARS.slice(0, 3).every(v => v === undefined)).toBe(true);
    });

    // The decal resolve is the one exception, by design: it rewrites the three SURFACE targets through a
    // target that aliases them alone (DecalPasses.surfaceDecalPass), leaving gExtras as the geometry pass wrote it.
    const writers = modules().filter(m => /struct GBuffer \{/.test(m.source) && m.name !== 'decalResolve.wgsl');

    it('finds the G-buffer writers', () => {
        // pbr (and its skinned and instanced twins), basic, Blinn-Phong, terrain and the two foliage cards.
        expect(writers.length).toBeGreaterThanOrEqual(8);
    });

    it.each(writers)('$name declares and writes gExtras', ({ source }) => {
        const struct = source.match(/struct GBuffer \{([\s\S]*?)\n\};/)![1];
        expect(struct).toMatch(/@location\(3\) gExtras: vec4<f32>/);
        // Every `var out: GBuffer;` is followed by a write: WGSL zero-initialises it, but the GLSL naga emits
        // for WebGL2 is not obliged to.
        const outs = source.split('var out: GBuffer;').length - 1;
        expect(outs).toBeGreaterThan(0);
        expect(source.split(/var out: GBuffer;\n\s*out\.gExtras = /).length - 1).toBe(outs);
    });

    it('is sampled by the deferred lighting pass', () => {
        const source = modules().find(m => m.name === 'deferredLighting.wgsl')!.source;
        expect(source).toMatch(/@group\(0\) @binding\(14\) var u_gExtras_texture: texture_2d<f32>;/);
        expect(source).toMatch(/textureSampleLevel\(u_gExtras_texture, u_gExtras_sampler, uv, 0\.0\)/);
    });
});

describe('a custom deferred material', () => {
    const SRC = 'void surface(inout Surface s) { s.albedo = vec3(0.5); s.roughness = 0.4; }';
    const UNIFORMS = [{ name: 'tint', type: 'vec3', value: [1, 0.5, 0.25] }] as unknown as CustomUniform[];

    it('keeps its Vulkan source, and so every stored translation, unchanged', () => {
        // Frozen 2026-12-05 when the extras target was added: the Vulkan form is byte-identical to before it.
        // A change here invalidates every saved custom deferred material's compiledWgsl on WebGPU.
        expect(customWgslHash('deferred', SRC, UNIFORMS)).toBe('2efxlo6550k');
        expect(assembleCustomFragment('deferred', SRC, UNIFORMS, 'vulkan')).not.toContain('gExtras');
    });

    it('writes "no extras" on WebGL2, which has no per-target write mask', () => {
        const es = assembleCustomFragment('deferred', SRC, UNIFORMS, 'es300');
        expect(es).toContain('layout(location = 3) out vec4 gExtras;');
        expect(es).toMatch(/gEmissiveAO\s+= vec4\(s\.emissive, s\.ao\);\n\s+gExtras\s+= vec4\(0\.0\);\n\}/);
    });

    it('is masked off the target on WebGPU, and drawn before anything that writes it', () => {
        const modelDraw = readFileSync(join(__dirname, '../src/graphics/render/modelDraw.ts'), 'utf-8');
        expect(modelDraw).toMatch(/shaderTargets: state\.customMode === 'deferred' && state\.targets > GBUFFER_SURFACE_TARGETS/);
        const geometry = readFileSync(join(__dirname, '../src/graphics/render/geometryPass.ts'), 'utf-8');
        // Both the frame's pass and the probe capture.
        expect(geometry.split('GeometryPass._customFirst(list, this._customScratch);').length - 1).toBe(2);
    });
});
