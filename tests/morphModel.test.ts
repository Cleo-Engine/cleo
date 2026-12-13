import { describe, it, expect, beforeAll } from 'vitest';
import { mat4 } from 'gl-matrix';
import { setGLContext } from '../src/graphics/rhi/webgl2/glContext';
import { WebGL2Device } from '../src/graphics/rhi/webgl2/webgl2Device';
import { setDevice } from '../src/graphics/rhi/deviceHandle';
import { Geometry } from '../src/core/geometry';
import { Material } from '../src/graphics/material';
import { AnimatedModel, type Skin } from '../src/animation/animatedModel';
import { morphTargetsFromDense, type MorphTargets } from '../src/animation/morphTargets';
import { extractSubmesh } from '../src/graphics/modelSplit';
import { mergeModels } from '../src/graphics/modelMerge';

/**
 * A model's morphs travel with it: saved last and only when present (a model without morphs saves exactly as
 * before), read back, joined by name in a merge and compacted in a split, like its joint weights.
 */

// A stub GL context and device (as tests/modelSplit.test.ts): models allocate buffers on construction.
beforeAll(() => {
    let n = 0;
    const constants: Record<string, number> = {
        UNSIGNED_SHORT: 0x1403, UNSIGNED_INT: 0x1405, ARRAY_BUFFER: 0x8892,
        ELEMENT_ARRAY_BUFFER: 0x8893, STATIC_DRAW: 0x88e4, FLOAT: 0x1406, TRIANGLES: 0x0004,
    };
    const objects = new Set(['createVertexArray', 'createBuffer', 'createTexture']);
    const gl = new Proxy({}, {
        get: (_t, key: string) => (key in constants ? constants[key] : objects.has(key) ? () => ({ id: ++n }) : () => undefined),
    });
    setGLContext(gl as any);
    setDevice(new WebGL2Device(gl as unknown as WebGL2RenderingContext));
});

const skin = (): Skin => ({ joints: [{ nodeIndex: 0, inverseBindMatrix: mat4.create() }] });
const joints = (vertices: number) => ({
    indices: new Float32Array(vertices * 4),
    weights: new Float32Array(vertices * 4).map((_, i) => (i % 4 === 0 ? 1 : 0)),
});
/** A quad at x0; `morph` moves its vertex `v` by `d`. */
function quad(x0: number) {
    return new Geometry([x0, 0, 0, x0 + 1, 0, 0, x0 + 1, 1, 0, x0, 1, 0], new Array(12).fill(0).map((_, i) => (i % 3 === 2 ? 1 : 0)),
        [0, 0, 1, 0, 1, 1, 0, 1], undefined, undefined, [0, 1, 2, 0, 2, 3], true);
}
const morphs = (names: string[], v: number): MorphTargets => {
    const dense = names.map((_, k) => { const a = new Float32Array(12); a[v * 3 + 1] = k + 1; return a; });
    return morphTargetsFromDense(names, dense, null, 4);
};
function model(x0: number, s: Skin, names: string[] | null, v = 2) {
    const j = joints(4);
    const m = new AnimatedModel(quad(x0), Material.PBR({}), s, j.indices, j.weights, []);
    if (names) m.morphTargets = morphs(names, v);
    return m;
}

describe('AnimatedModel morphs: save and load', () => {
    it('a model without morphs saves the same keys as before', () => {
        const out = model(0, skin(), null).serialize();
        expect(Object.keys(out)).toEqual(['geometry', 'material', 'skin', 'jointIndices', 'jointWeights', 'animations']);
    });

    it('saves morphs and defaults last, and reads them back', () => {
        const m = model(0, skin(), ['jawOpen', 'smile']);
        m.morphDefaults = { smile: 0.25, jawOpen: 0 };
        const out = m.serialize();
        expect(Object.keys(out).slice(-2)).toEqual(['morphs', 'morphDefaults']);
        expect(out.morphDefaults).toEqual({ smile: 0.25 });
        expect(out.morphs.deltas).not.toBe(m.morphTargets!.deltas);
        // Plain arrays too (an older JSON path), not only the typed copies.
        const back = AnimatedModel.parse({ ...out,
            morphs: { ...out.morphs, offsets: Array.from(out.morphs.offsets), vertices: Array.from(out.morphs.vertices), deltas: Array.from(out.morphs.deltas) } });
        expect(back.morphTargets!.names).toEqual(['jawOpen', 'smile']);
        expect(Array.from(back.morphTargets!.vertices)).toEqual([2, 2]);
        expect(back.morphDefaults).toEqual({ smile: 0.25 });
        expect(back.hasMorphs).toBe(true);
        expect(Array.from(back.morphMaxLengths)).toEqual([1, 2]);
    });

    it('drops entries naming a vertex the mesh does not have', () => {
        const m = model(0, skin(), null);
        const bad = morphTargetsFromDense(['a'], [new Float32Array(18).fill(1)], null, 6);
        m.morphTargets = bad;
        expect(Array.from(m.morphTargets!.vertices)).toEqual([0, 1, 2, 3]);
    });

    it('a stand-in skin keeps its morphOnly flag', () => {
        const s = skin(); s.morphOnly = true;
        const back = AnimatedModel.parse(model(0, s, ['a']).serialize());
        expect(back.skin!.morphOnly).toBe(true);
    });
});

describe('AnimatedModel morphs: merge and split', () => {
    it('a merge joins morphs by name and offsets the second part', () => {
        const s = skin();
        const head = model(0, s, ['jawOpen', 'smile'], 2);
        const teeth = model(2, s, ['jawOpen'], 1);
        teeth.morphDefaults = { jawOpen: 0.1 };
        const merged = mergeModels([head, teeth])!.model as AnimatedModel;
        const m = merged.morphTargets!;
        expect(m.names).toEqual(['jawOpen', 'smile']);
        expect(Array.from(m.vertices.subarray(m.offsets[0], m.offsets[1]))).toEqual([2, 5]);
        expect(merged.morphDefaults).toEqual({ jawOpen: 0.1 });
    });

    it('a split keeps the morphs of the kept range, renumbered, and drops emptied ones', () => {
        const s = skin();
        const head = model(0, s, ['smile'], 2);
        const teeth = model(2, s, ['bite'], 1);
        head.morphDefaults = { smile: 0.5 };
        const merged = mergeModels([head, teeth])!.model as AnimatedModel;
        merged.materials = [Material.PBR({}), Material.PBR({})];
        const part = extractSubmesh(merged, 1) as AnimatedModel;
        expect(part.morphTargets!.names).toEqual(['bite']);
        expect(Array.from(part.morphTargets!.vertices)).toEqual([1]);
        expect(part.morphDefaults).toEqual({});
    });
});
