/**
 * Named float curves (Animation.curves — morph weights by morph name) played by the Animator as 1-D "bones".
 *
 * Each curve name gets a synthetic node index at or above {@link CURVE_NODE_BASE}, far above any real node, and
 * its keys become a translation channel with the value in x. Everything the Animator does to bones then applies
 * to curves unchanged: cross-fades, blend-space mixes, interrupted-fade freezes, override and additive layers,
 * pose LOD. The few places where a curve must differ from a bone (a missing side counts as 0, bone masks do not
 * apply) test {@link isCurveNode}.
 */
import type { Animation, AnimationCurve, AnimationSampler } from './animatedModel';

/** The first synthetic node index. Real node indices, and the stand-in skeleton's joint, stay below it. */
export const CURVE_NODE_BASE = 0x40000000;

const nodeOfName = new Map<string, number>();
const nameOfNode = new Map<number, string>();

/** The node index curve `name` plays on: stable for the session, the same in every Animator. */
export function curveNodeOf(name: string): number {
    let node = nodeOfName.get(name);
    if (node === undefined) {
        node = CURVE_NODE_BASE + nodeOfName.size;
        nodeOfName.set(name, node);
        nameOfNode.set(node, name);
    }
    return node;
}

/** The curve name a curve node stands for, or undefined for any other node. */
export function curveNameOf(node: number): string | undefined {
    return nameOfNode.get(node);
}

export function isCurveNode(node: number): boolean {
    return node >= CURVE_NODE_BASE;
}

const SAMPLERS = new WeakMap<AnimationCurve, AnimationSampler>();

/** A curve as a translation sampler, the value in x (cached per curve object). */
export function curveAsSampler(curve: AnimationCurve): AnimationSampler {
    let s = SAMPLERS.get(curve);
    if (!s) {
        const output = new Array<number>(curve.output.length * 3).fill(0);
        for (let i = 0; i < curve.output.length; i++) output[i * 3] = curve.output[i];
        s = { input: curve.input, output, interpolation: curve.interpolation };
        SAMPLERS.set(curve, s);
    }
    return s;
}

/** A curve's value at `time`, held at its ends, STEP or LINEAR as it says. */
export function sampleCurve(curve: AnimationCurve, time: number): number {
    const t = curve.input, v = curve.output;
    const n = Math.min(t.length, v.length);
    if (n === 0) return 0;
    if (time <= t[0] || n === 1) return v[0];
    if (time >= t[n - 1]) return v[n - 1];
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (t[mid] <= time) lo = mid; else hi = mid; }
    if (curve.interpolation === 'STEP') return v[lo];
    const span = t[hi] - t[lo];
    return span > 0 ? v[lo] + (v[hi] - v[lo]) * ((time - t[lo]) / span) : v[hi];
}

/** A clip's length: the last key of any sampler or curve. */
export function animationEndTime(clip: Animation): number {
    let end = 0;
    for (const s of clip.samplers) if (s.input.length) end = Math.max(end, s.input[s.input.length - 1]);
    if (clip.curves) for (const c of clip.curves) if (c.input.length) end = Math.max(end, c.input[c.input.length - 1]);
    return end;
}

/** A curve's keys within [a, b] (sampled at both ends), moved back by `shift`. */
export function trimCurve(curve: AnimationCurve, a: number, b: number, shift: number, eps = 1e-6): AnimationCurve {
    const input: number[] = [a - shift], output: number[] = [sampleCurve(curve, a)];
    for (let k = 0; k < curve.input.length; k++) {
        const time = curve.input[k];
        if (time <= a + eps || time >= b - eps) continue;
        input.push(time - shift);
        output.push(curve.output[k]);
    }
    input.push(b - shift);
    output.push(sampleCurve(curve, b));
    return { name: curve.name, input, output, interpolation: curve.interpolation };
}


/** Curves with every key time multiplied by `scale`. */
export function timeScaleCurves(curves: AnimationCurve[] | undefined, scale: number): AnimationCurve[] | undefined {
    return curves?.map(c => ({ name: c.name, input: c.input.map(t => t * scale), output: c.output.slice(), interpolation: c.interpolation }));
}

/** Deep copies, so a clip copy never shares key arrays with its source. */
export function copyCurves(curves: AnimationCurve[] | undefined): AnimationCurve[] | undefined {
    return curves?.map(c => ({ name: c.name, input: c.input.slice(), output: c.output.slice(), interpolation: c.interpolation }));
}
