import { describe, expect, it } from 'vitest';
import {
    accumulateMorphs, compactMorphTargets, concatMorphTargets, deriveNormalDeltas, maskMorphVertices, mirrorMorphTargetsX,
    morphBoundsGrowth, morphMaxLengths, morphPageLists, morphSignature, morphTargetsFromDense, parseMorphTargets,
    remapMorphTargets, serializeMorphTargets, uniqueMorphNames, MORPH_RESULT_FLOATS, type MorphTargets,
} from '../src/animation/morphTargets';

/**
 * Morphs (src/animation/morphTargets.ts): sparse morph-major deltas, and the carriers every vertex renumbering
 * runs them through — the weld's remap, a split's compaction, a merge's concatenation — plus the weighted sum.
 */

// Four vertices; "up" lifts vertex 2, "side" pushes vertices 1 and 3 along x.
const VERTS = 4;
const dense = (moves: Record<number, [number, number, number]>) => {
    const a = new Float32Array(VERTS * 3);
    for (const [v, d] of Object.entries(moves)) a.set(d, Number(v) * 3);
    return a;
};
const sample = (): MorphTargets => morphTargetsFromDense(['up', 'side'],
    [dense({ 2: [0, 1, 0] }), dense({ 1: [0.5, 0, 0], 3: [0.25, 0, 0] })], null, VERTS);

const entries = (m: MorphTargets, k: number) => {
    const out: [number, number[]][] = [];
    for (let e = m.offsets[k]; e < m.offsets[k + 1]; e++) out.push([m.vertices[e], Array.from(m.deltas.subarray(e * 3, e * 3 + 3))]);
    return out;
};

describe('morph targets: building', () => {
    it('keeps only the vertices a morph moves, ascending', () => {
        const m = sample();
        expect(m.names).toEqual(['up', 'side']);
        expect(Array.from(m.offsets)).toEqual([0, 1, 3]);
        expect(entries(m, 0)).toEqual([[2, [0, 1, 0]]]);
        expect(entries(m, 1)).toEqual([[1, [0.5, 0, 0]], [3, [0.25, 0, 0]]]);
        expect(m.normalDeltas).toBeNull();
    });

    it('keeps normal deltas when any morph has them, and a vertex whose normal alone changes', () => {
        const m = morphTargetsFromDense(['a'], [dense({ 0: [0, 0, 1] })], [dense({ 1: [0, 1, 0] })], VERTS);
        expect(Array.from(m.vertices)).toEqual([0, 1]);
        expect(Array.from(m.normalDeltas!)).toEqual([0, 0, 0, 0, 1, 0]);
    });

    it('makes repeated names unique', () => {
        expect(uniqueMorphNames(['a', 'a', '', 'a'])).toEqual(['a', 'a_1', 'Morph', 'a_2']);
    });
});

describe('morph targets: carriers', () => {
    it('a weld signature tells corners with different deltas apart, and leaves unmoved ones at zero', () => {
        const m = morphTargetsFromDense(['a'], [dense({ 0: [1, 0, 0], 1: [1, 0, 0], 2: [0, 2, 0] })], null, VERTS);
        const s = morphSignature(m, VERTS);
        expect([s[0], s[1]]).toEqual([s[2], s[3]]);            // same deltas, same key
        expect([s[0], s[1]]).not.toEqual([s[4], s[5]]);        // different deltas, different key
        expect([s[6], s[7]]).toEqual([0, 0]);                  // no morph moves vertex 3
        for (const x of s) expect(Number.isInteger(x) && x < 2 ** 24).toBe(true);
    });

    it('remap gives every copy of a source vertex its deltas (a crease split makes two)', () => {
        // New vertices: 0<-3, 1<-2, 2<-2, 3<-1, 4<-0
        const r = remapMorphTargets(sample(), [3, 2, 2, 1, 0]);
        expect(entries(r, 0)).toEqual([[1, [0, 1, 0]], [2, [0, 1, 0]]]);
        expect(entries(r, 1)).toEqual([[0, [0.25, 0, 0]], [3, [0.5, 0, 0]]]);
    });

    it('compaction renumbers, drops removed vertices and the morphs left empty', () => {
        const c = compactMorphTargets(sample(), [-1, 1, -1, 0])!;  // keep vertices 3 -> 0, 1 -> 1
        expect(c.names).toEqual(['side']);
        expect(entries(c, 0)).toEqual([[0, [0.25, 0, 0]], [1, [0.5, 0, 0]]]);
        expect(compactMorphTargets(sample(), [0, -1, -1, -1])).toBeNull();
        expect(compactMorphTargets(sample(), [0, -1, -1, -1], true)!.names).toEqual(['up', 'side']);
    });

    it('concatenation joins morphs by name and offsets the later parts', () => {
        const teeth = morphTargetsFromDense(['side', 'bite'], [dense({ 0: [1, 0, 0] }), dense({ 1: [0, 0, 1] })], null, VERTS);
        const j = concatMorphTargets([sample(), null, teeth], [VERTS, 10, VERTS])!;
        expect(j.names).toEqual(['up', 'side', 'bite']);
        expect(entries(j, 1)).toEqual([[1, [0.5, 0, 0]], [3, [0.25, 0, 0]], [14, [1, 0, 0]]]);
        expect(entries(j, 2)).toEqual([[15, [0, 0, 1]]]);
        expect(concatMorphTargets([null, undefined], [1, 1])).toBeNull();
    });

    it('mirror negates x; masking drops the refused vertices', () => {
        expect(entries(mirrorMorphTargetsX(sample()), 1)).toEqual([[1, [-0.5, 0, 0]], [3, [-0.25, 0, 0]]]);
        const masked = maskMorphVertices(sample(), v => v !== 3);
        expect(entries(masked, 1)).toEqual([[1, [0.5, 0, 0]]]);
        expect(masked.names).toEqual(['up', 'side']);
    });
});

describe('morph targets: the sum', () => {
    it('adds weighted morphs into the flagged pages and clears what they no longer move', () => {
        const m = sample();
        const out = new Float32Array(VERTS * MORPH_RESULT_FLOATS);
        // Pages of 2 vertices: "up" touches page 1, "side" both.
        accumulateMorphs(m, [1, 0.5], out, new Uint8Array([1, 1]), 2);
        expect(Array.from(out.subarray(6, 9))).toEqual([0.25, 0, 0]);
        expect(out[13]).toBe(1);                    // vertex 2 lifted by "up"
        expect(out[18]).toBeCloseTo(0.125);         // vertex 3 pushed by half of "side"
        accumulateMorphs(m, [1, 0.5], out, new Uint8Array([1, 1]), 2);
        expect(out[13]).toBe(1);                    // flagged pages are cleared first: never doubled
        accumulateMorphs(m, [0, 0], out, new Uint8Array([1, 0]), 2);
        expect(out[6]).toBe(0);                     // page 0 cleared
        expect(out[13]).toBe(1);                    // page 1 not flagged: left as it was
        accumulateMorphs(m, [0, 0], out, new Uint8Array([1, 1]), 2);
        expect(Array.from(out).every(x => x === 0)).toBe(true);
    });

    it('pages, max lengths and bounds growth', () => {
        const m = sample();
        expect(morphPageLists(m, 2).map(p => Array.from(p))).toEqual([[1], [0, 1]]);
        const lengths = morphMaxLengths(m);
        expect(Array.from(lengths)).toEqual([1, 0.5]);
        expect(morphBoundsGrowth(lengths, [1, -2])).toBe(2);
    });
});

describe('morph targets: normals and saving', () => {
    it('derives normal deltas for a morph that has none, treating a seam as one vertex', () => {
        // A flat quad in z=0 (two triangles) with vertex 2 duplicated as 4 (a uv seam). Lifting the corner
        // vertex tilts the normals around it, on both copies alike.
        const positions = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 1, 1, 0]);
        const indices = new Uint32Array([0, 1, 2, 0, 4, 3]);
        const lift = new Float32Array(15); lift[2 * 3 + 2] = 0.5; lift[4 * 3 + 2] = 0.5;
        const m = morphTargetsFromDense(['lift'], [lift], null, 5);
        const d = deriveNormalDeltas(positions, indices, m);
        expect(d.normalDeltas).not.toBeNull();
        const n = (v: number) => {
            for (let e = d.offsets[0]; e < d.offsets[1]; e++)
                if (d.vertices[e] === v) return Array.from(d.normalDeltas!.subarray(e * 3, e * 3 + 3));
            return null;
        };
        expect(n(2)).not.toBeNull();
        expect(n(2)!.every((x, i) => Math.abs(x - n(4)![i]) < 1e-6)).toBe(true);
        expect(n(0)).not.toBeNull();                       // unmoved, but its normal tilts: an entry with zero delta
        expect(Math.hypot(...n(2)!)).toBeGreaterThan(0.01);
        // A morph that already carries normals keeps them untouched.
        const tilt = new Float32Array(15); tilt[2 * 3 + 1] = 1;
        const authored = morphTargetsFromDense(['a'], [lift], [tilt], 5);
        expect(Array.from(deriveNormalDeltas(positions, indices, authored).normalDeltas!)).toEqual(Array.from(authored.normalDeltas!));
    });

    it('serialises to typed copies and parses plain arrays back; rejects inconsistent data', () => {
        const m = deriveNormalDeltas(new Float32Array(12), new Uint32Array(0), sample());
        const json = serializeMorphTargets(m);
        expect(json.deltas).not.toBe(m.deltas);
        const plain = JSON.parse(JSON.stringify({ ...json, offsets: Array.from(json.offsets), vertices: Array.from(json.vertices),
            deltas: Array.from(json.deltas), normalDeltas: Array.from(json.normalDeltas!) }));
        const back = parseMorphTargets(plain)!;
        expect(back.names).toEqual(m.names);
        expect(Array.from(back.vertices)).toEqual(Array.from(m.vertices));
        expect(Array.from(back.deltas)).toEqual(Array.from(m.deltas));
        expect(back.normalDeltas!.length).toBe(m.deltas.length);
        expect(parseMorphTargets({ ...plain, offsets: [0, 1] })).toBeNull();
        expect(parseMorphTargets(null)).toBeNull();
    });
});
