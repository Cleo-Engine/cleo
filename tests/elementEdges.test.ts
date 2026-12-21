import { beforeAll, describe, expect, it, vi } from 'vitest';
import { mat4 } from 'gl-matrix';
import { ElementEdgePasses, edgeRanges } from '../src/graphics/render/elementEdges';
import { createNullElementEdges } from '../src/graphics/render/featureSubsystems';
import { createProgramUsage, usageFromSceneJson } from '../src/graphics/programUsage';
import { PROGRAM_CLASS } from '../src/graphics/programClass';
import { setDevice } from '../src/graphics/rhi/deviceHandle';
import { anything } from './helpers/glb';

import { ShaderManager } from '../src/graphics/systems/shaderManager';

beforeAll(() => {
    setDevice(anything());
    // No programs are compiled here: the uniforms go nowhere.
    vi.spyOn(ShaderManager.Instance, 'bind').mockImplementation(() => undefined as any);
    vi.spyOn(ShaderManager.Instance, 'setUniform').mockImplementation(() => undefined as any);
});

// The renderer's side of an Element Model's edges (render/elementEdges.ts): which batch nodes it draws, in which
// ranges, and that a frame with none marked opens no pass. The drawing itself runs against a recording stand-in.

/** A model node as the pass reads one: marked or not, its draw ranges, uploaded. */
function batch(mark: unknown, options: { visible?: boolean; initialized?: boolean; submeshes?: { start: number; count: number }[] } = {}) {
    const submeshes = options.submeshes ?? [];
    return {
        elementEdges: mark, visible: options.visible ?? true, initialized: options.initialized ?? true, renderLayers: 1,
        drawnTransform: (out: mat4) => mat4.identity(out),
        model: {
            material: { type: 'pbr' }, mesh: { id: 'mesh' }, hasSubmeshes: submeshes.length > 0 || options.submeshes !== undefined,
            submeshes, geometry: { indices: new Uint32Array(30) },
        },
    } as any;
}

function passes(width = 64, height = 32, visibility: { outsideFrustum(node: unknown): boolean } | null = null) {
    const log: string[] = [];
    const draws: [number, number][] = [];
    const pass = { setPipeline: () => {}, end: () => {} };
    const encoder = {
        beginFullscreenPass: (_t: unknown, label: string) => { log.push(`begin ${label}`); return pass; },
        endFullscreenPass: () => log.push('end'),
        drawFullscreenAndEnd: () => log.push('fullscreen'),
        recordDraw: (_p: unknown, _m: unknown, start: number, count: number) => { draws.push([start, count]); },
    };
    const view = {
        capturing: false, exposure: 2, preExposure: 1, invViewProj: mat4.create(), renderMask: -1,
        camera: { viewMatrix: mat4.create(), projectionMatrix: mat4.create(), position: [1, 2, 3] },
    };
    const targets = { scene: { renderTarget: {} }, sceneDepth: { depth: {} } };
    const pipelines = { get: () => ({}) };
    const projection = { rasterProjection: (m: mat4) => m };
    const fullscreen = { bind: () => log.push('bind post') };
    const edges = new ElementEdgePasses({ renderWidth: width, renderHeight: height, thumbnailMode: false },
        view as any, targets as any, encoder as any, pipelines as any, projection as any, fullscreen as any, visibility as any);
    return { edges, log, draws };
}

describe('Element Model edges', () => {
    it('leaves out a marked batch the frame does not see (outside the frustum, or occluded)', () => {
        const ghost = { kind: 'ghost', color: [0.4, 0.45, 0.5, 0.55] };
        const seen = batch(ghost), unseen = batch(ghost);
        const { edges } = passes(64, 32, { outsideFrustum: node => node === unseen });
        expect(edges.markedNodes({ models: new Set([seen, unseen]) } as any)).toEqual([seen]);
    });

    it('draws only the marked, visible, uploaded batches, in their current ranges', () => {
        const ghost = { kind: 'ghost', color: [0.4, 0.45, 0.5, 0.55] };
        const scene = { models: new Set([
            batch(null), batch(ghost, { submeshes: [{ start: 3, count: 6 }] }), batch(ghost, { visible: false }),
            batch(ghost, { initialized: false }), batch({ kind: 'solid', color: [0, 0, 0, 1] }),
            // Every element of it hidden: nothing to draw.
            batch(ghost, { submeshes: [] }),
        ]) } as any;
        const { edges, log, draws } = passes();
        expect(edges.markedNodes(scene)).toHaveLength(2);
        edges.render(scene);
        expect(edges.drawnNodes).toBe(2);
        expect(draws).toEqual([[3, 6], [0, 0]]);
        expect(log).toEqual(['begin elementEdges', 'end', 'begin elementEdges.post', 'bind post', 'fullscreen']);
    });

    it('opens no pass in a frame with nothing marked', () => {
        const { edges, log } = passes();
        edges.render({ models: new Set([batch(null)]) } as any);
        expect(log).toEqual([]);
        expect(edges.drawnNodes).toBe(0);
    });

    it('reads a batch\'s whole mesh when it draws no ranges', () => {
        expect(edgeRanges(batch(null))).toEqual([{ start: 0, count: 30 }]);
        expect(edgeRanges(batch(null, { submeshes: [] }))).toEqual([]);
    });

    it('builds its programs with an Element Model, and stands in without the feature', () => {
        const use = createProgramUsage();
        usageFromSceneJson({ type: 'elementModel', children: [] }, use);
        expect(use.names.has('elementEdges') && use.names.has('elementEdgesPost')).toBe(true);
        expect(PROGRAM_CLASS.elementEdges).toBe('feature');
        const stand = createNullElementEdges();
        stand.render({} as any);
        expect(stand.drawnNodes).toBe(0);
    });
});
