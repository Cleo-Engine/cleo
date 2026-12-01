import { describe, it, expect } from 'vitest';
import { formatShaderReport, type ShaderReport } from '../src/graphics/render/shaderReport';
import { shaderStats } from '../src/graphics/shaderStats';

// The one line Renderer.prepareShaders logs when a scene's shaders are in: where a slow startup went.

const base: ShaderReport = {
    backend: 'webgpu', seconds: 14.24, built: 0, remaining: 0, timedOut: false,
    pipelines: { sync: 0, async: 0, warm: 0 }, stalledMs: 0, longestStallMs: 0,
    effects: [], spawnables: 0, customs: 0, slowest: [],
};

describe('the shader report', () => {
    it('says how long, what it built and how, how long the frames were held up, and the slowest builds', () => {
        const line = formatShaderReport({
            ...base, built: 81, pipelines: { sync: 15, async: 81, warm: 0 }, stalledMs: 3100, longestStallMs: 2400,
            effects: ['bloom', 'taa'], spawnables: 4, customs: 2,
            slowest: [{ name: 'deferredLighting', ms: 25100 }, { name: 'pbr', ms: 19000 }],
            boot: { programs: 146, ms: 300 },
        });
        expect(line).toBe('[shaders] scene ready in 14.2 s (WebGPU): 96 pipelines (81 off the main thread, 15 at once) · '
            + '81 background builds · frames held up 3.1 s (longest 2.4 s) · effects prepared: bloom, taa · 4 it can spawn · '
            + '2 custom materials · slowest: deferredLighting 25.1 s, pbr 19.0 s · engine programs 146 in 0.3 s');
    });

    it('tells a sweep that prepared every switchable effect from one that prepared none', () => {
        expect(formatShaderReport({ ...base, effects: null })).toContain('every switchable effect prepared');
        expect(formatShaderReport(base)).toContain('no switchable effect prepared');
    });

    it('names the warm-up of remembered recipes, and a wait that gave up', () => {
        const line = formatShaderReport({ ...base, backend: 'webgl2', timedOut: true, remaining: 3, seconds: 300,
                                          pipelines: { sync: 0, async: 0, warm: 12 },
                                          warm: { recipes: 40, warmed: 12, ms: 5000 } });
        expect(line).toMatch(/^\[shaders\] gave up waiting after 300\.0 s \(WebGL 2\), 3 still building: /);
        expect(line).toContain('12 pipelines (12 from recorded recipes)');
        expect(line).toContain('warm-up 12/40 recipes in 5.0 s');
    });
});

describe('pipeline build records', () => {
    it('keeps them in order and hands back the slowest since a moment, slowest first', () => {
        const start = shaderStats.pipelines.length;
        shaderStats.recordPipeline({ program: 'a', builtFor: null, mode: 'async', ms: 10, at: 1e12 });
        shaderStats.recordPipeline({ program: 'b', builtFor: null, mode: 'sync', ms: 0.1, at: 1e12 + 1 });
        shaderStats.recordPipeline({ program: 'c', builtFor: 'c', mode: 'warm', ms: 30, at: 1e12 + 2 });
        expect(shaderStats.pipelines.slice(start).map(r => r.program)).toEqual(['a', 'b', 'c']);
        expect(shaderStats.slowestPipelines(2, 1e12).map(r => r.program)).toEqual(['c', 'a']);
        expect(shaderStats.slowestPipelines(Infinity, 1e12 + 1).map(r => r.program)).toEqual(['c', 'b']);
    });
});
