// How a reading becomes what a Data Binding writes: as it is, scaled from one range to another, as a colour off a
// gradient, by thresholds, looked up by name, or as text. Pure: no DOM, no engine.

import { clamp01, evaluateGradient, parseGradient, type Gradient } from "../core/math";

/** One step of a `steps` mapping: from `at` upwards (until the next step), the value is `value`. */
export interface MappingStep {
    at: number;
    value: unknown;
}

export type DataMapping =
    | { kind: 'direct' }
    /** `inMin..inMax` onto `outMin..outMax` (numbers, or vectors and colours component by component). */
    | { kind: 'linear'; inMin: number; inMax: number; outMin: number | number[]; outMax: number | number[]; clamp: boolean }
    /** `inMin..inMax` onto the gradient's 0..1: a colour [r, g, b, a]. */
    | { kind: 'gradient'; inMin: number; inMax: number; gradient: Gradient }
    /** The value of the last step at or below the reading (the first step's below every one). */
    | { kind: 'steps'; steps: MappingStep[] }
    /** The value for the reading's text; `otherwise` for any other. */
    | { kind: 'map'; entries: { match: string; value: unknown }[]; otherwise?: unknown }
    /** Text from a template: `{value}`, `{value:1}` (one decimal), `{unit}`. */
    | { kind: 'text'; format: string };

export type DataMappingKind = DataMapping['kind'];
export const DATA_MAPPING_KINDS: readonly DataMappingKind[] = ['direct', 'linear', 'gradient', 'steps', 'map', 'text'];

const finite = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const numOrVec = (v: unknown, fallback: number | number[]): number | number[] =>
    typeof v === 'number' && Number.isFinite(v) ? v : Array.isArray(v) && v.length > 0 && v.every(x => typeof x === 'number' && Number.isFinite(x)) ? [...v] : fallback;

/** The default gradient: cool blue, through green and yellow, to red (a reading from low to high). */
export function defaultDataGradient(): Gradient {
    return {
        color: [{ t: 0, c: [0.1, 0.3, 1] }, { t: 0.33, c: [0.1, 0.85, 0.4] }, { t: 0.66, c: [1, 0.85, 0.1] }, { t: 1, c: [1, 0.15, 0.1] }],
        alpha: [{ t: 0, a: 1 }, { t: 1, a: 1 }],
    };
}

/** `raw` as a mapping; anything unreadable is the direct one. */
export function parseMapping(raw: unknown): DataMapping {
    const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
    switch (r.kind) {
        case 'linear':
            return { kind: 'linear', inMin: finite(r.inMin, 0), inMax: finite(r.inMax, 1), outMin: numOrVec(r.outMin, 0), outMax: numOrVec(r.outMax, 1), clamp: r.clamp !== false };
        case 'gradient':
            return { kind: 'gradient', inMin: finite(r.inMin, 0), inMax: finite(r.inMax, 1), gradient: parseGradient(r.gradient, defaultDataGradient()) };
        case 'steps': {
            const steps = Array.isArray(r.steps) ? r.steps.filter((s: any) => s && typeof s.at === 'number' && Number.isFinite(s.at)).map((s: any) => ({ at: s.at, value: s.value })) : [];
            return { kind: 'steps', steps: steps.sort((a: MappingStep, b: MappingStep) => a.at - b.at) };
        }
        case 'map':
            return {
                kind: 'map',
                entries: Array.isArray(r.entries) ? r.entries.filter((e: any) => e && typeof e.match === 'string').map((e: any) => ({ match: e.match, value: e.value })) : [],
                ...('otherwise' in r ? { otherwise: r.otherwise } : {}),
            };
        case 'text':
            return { kind: 'text', format: typeof r.format === 'string' ? r.format : '{value}' };
        default:
            return { kind: 'direct' };
    }
}

function asNumber(value: unknown): number | undefined {
    if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
    if (typeof value === 'boolean') return value ? 1 : 0;
    if (typeof value === 'string' && value.trim() !== '') {
        const n = Number(value);
        return Number.isFinite(n) ? n : undefined;
    }
    return undefined;
}

function lerpOut(a: number | number[], b: number | number[], k: number): number | number[] {
    if (typeof a === 'number' && typeof b === 'number') return a + (b - a) * k;
    const av = typeof a === 'number' ? [a] : a, bv = typeof b === 'number' ? [b] : b;
    const n = Math.max(av.length, bv.length);
    return Array.from({ length: n }, (_, i) => {
        const x = av[i] ?? av[av.length - 1], y = bv[i] ?? bv[bv.length - 1];
        return x + (y - x) * k;
    });
}

/** `{value}`, `{value:2}` (two decimals) and `{unit}` filled in. */
export function formatText(format: string, value: unknown, unit = ''): string {
    return format.replace(/\{(value|unit)(?::(\d+))?\}/g, (_m, what: string, digits?: string) => {
        if (what === 'unit') return unit;
        const n = asNumber(value);
        if (digits !== undefined && n !== undefined) return n.toFixed(Math.min(10, Number(digits)));
        if (value === undefined || value === null) return '';
        return Array.isArray(value) ? value.map(v => (typeof v === 'number' ? Number(v.toFixed(3)) : v)).join(', ') : String(value);
    });
}

/** What `mapping` makes of `value`, or undefined when it makes nothing of it (a range mapping given text). */
export function applyMapping(mapping: DataMapping, value: unknown, unit = ''): unknown {
    switch (mapping.kind) {
        case 'direct': return value;
        case 'linear': {
            const n = asNumber(value);
            if (n === undefined) return undefined;
            const span = mapping.inMax - mapping.inMin;
            let k = span === 0 ? 0 : (n - mapping.inMin) / span;
            if (mapping.clamp) k = clamp01(k);
            return lerpOut(mapping.outMin, mapping.outMax, k);
        }
        case 'gradient': {
            const n = asNumber(value);
            if (n === undefined) return undefined;
            const span = mapping.inMax - mapping.inMin;
            return evaluateGradient(mapping.gradient, clamp01(span === 0 ? 0 : (n - mapping.inMin) / span));
        }
        case 'steps': {
            const n = asNumber(value);
            if (n === undefined || mapping.steps.length === 0) return undefined;
            let out = mapping.steps[0].value;
            for (const s of mapping.steps) if (n >= s.at) out = s.value;
            return out;
        }
        case 'map': {
            const text = value === undefined || value === null ? '' : String(value);
            const hit = mapping.entries.find(e => e.match === text);
            return hit ? hit.value : mapping.otherwise;
        }
        case 'text':
            return formatText(mapping.format, value, unit);
    }
}

/**
 * Ease `current` toward `target` over `seconds` (a time constant): numbers and same-length number arrays move, anything
 * else (text, a different shape) jumps. Returns the next value.
 */
export function smoothToward(current: unknown, target: unknown, seconds: number, dt: number): unknown {
    if (!(seconds > 0)) return target;
    const k = 1 - Math.exp(-Math.max(0, dt) / seconds);
    if (typeof current === 'number' && typeof target === 'number' && Number.isFinite(current)) return current + (target - current) * k;
    if (isNumbers(current) && isNumbers(target) && current.length === target.length)
        return target.map((t, i) => current[i] + (t - current[i]) * k);
    return target;
}

function isNumbers(v: unknown): v is number[] {
    return (Array.isArray(v) || (ArrayBuffer.isView(v) && !(v instanceof DataView))) && Array.from(v as ArrayLike<unknown>).every(x => typeof x === 'number');
}

/** Whether two mapped values are the same (so a binding need not write again). */
export function sameValue(a: unknown, b: unknown, eps = 1e-6): boolean {
    if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= eps;
    if (isNumbers(a) && isNumbers(b)) {
        const x = Array.from(a), y = Array.from(b);
        return x.length === y.length && x.every((v, i) => Math.abs(v - y[i]) <= eps);
    }
    return a === b;
}
