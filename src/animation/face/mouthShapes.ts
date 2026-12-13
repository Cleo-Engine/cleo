/**
 * A spoken line's MOUTH: the mouth shapes its voice makes, timed (baked from the voice by Studio's lip sync), and what
 * they are as face controls. Nine shapes, each a mouth a listener reads:
 *
 *   A  closed (M, B, P)                     E  rounded (o as in off, er)
 *   B  teeth together (most consonants, ee) F  puckered (oo, w)
 *   C  open (e as in men, a as in bat)      G  upper teeth on the lower lip (F, V)
 *   D  wide open (a as in father)           H  tongue raised (L)
 *   X  at rest (silence and pauses)
 *
 * Each maps to visemes (faceControls.ts), so a face makes the shape whatever its morphs are called; at a change of
 * shape the two are blended over a short window, as lips move between sounds rather than jump. Pure data.
 */

export const MOUTH_SHAPES = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'X'] as const;
export type MouthShape = typeof MOUTH_SHAPES[number];

/** Each shape as visemes (`viseme_*` controls), at their weights. X, the mouth at rest, moves nothing. */
export const MOUTH_SHAPE_VISEMES: Readonly<Record<MouthShape, Readonly<Record<string, number>>>> = {
    A: { viseme_PP: 1 },
    B: { viseme_SS: 0.7, viseme_I: 0.3 },
    C: { viseme_E: 1 },
    D: { viseme_aa: 1 },
    E: { viseme_O: 1 },
    F: { viseme_U: 1 },
    G: { viseme_FF: 1 },
    H: { viseme_nn: 1 },
    X: {},
};

/**
 * A line's mouth: `shapes[i]` from `times[i]` to `times[i + 1]` seconds into its voice (so `times` has one more entry
 * than `shapes`), and what it was made from, to tell when it no longer fits: the `voice` (its sample and slice, as
 * {@link voiceKey} writes them) and the `words` it was told.
 */
export interface LineMouth {
    shapes: string;
    times: number[];
    voice?: string;
    words?: string;
}

/** A voice as a line's mouth records it: the sample and the slice of it. */
export function voiceKey(sampleId: string, slice: string): string {
    return slice ? `${sampleId}#${slice}` : sampleId;
}

/** How long a change of shape takes, seconds, centred on the change. */
const BLEND = 0.07;

const isShape = (c: string): c is MouthShape => (MOUTH_SHAPES as readonly string[]).includes(c);

/** A line's mouth from timed cues (start, end, shape): gaps, and the time before the first, are the mouth at rest. */
export function mouthFromCues(cues: readonly { start: number; end: number; value: string }[], made: { voice?: string; words?: string } = {}): LineMouth {
    const sorted = cues.filter(c => isShape(c.value) && c.end > c.start).sort((a, b) => a.start - b.start);
    let shapes = '';
    const times: number[] = [0];
    const add = (shape: string, end: number) => {
        // The same shape again is one longer span.
        if (shapes.endsWith(shape)) times[times.length - 1] = end;
        else { shapes += shape; times.push(end); }
    };
    for (const c of sorted) {
        const at = times[times.length - 1];
        if (c.start > at + 1e-4) add('X', c.start);
        add(c.value, Math.max(c.end, times[times.length - 1]));
    }
    return { shapes, times: shapes.length ? times : [], ...(made.voice !== undefined ? { voice: made.voice } : {}), ...(made.words !== undefined ? { words: made.words } : {}) };
}

/** A line's mouth read from saved data, or undefined when it is not one. */
export function parseLineMouth(raw: unknown): LineMouth | undefined {
    if (!raw || typeof raw !== 'object') return undefined;
    const r = raw as { shapes?: unknown; times?: unknown; voice?: unknown; words?: unknown };
    if (typeof r.shapes !== 'string' || !Array.isArray(r.times)) return undefined;
    const shapes = [...r.shapes].filter(isShape).join('');
    const times = (r.times as unknown[]).filter((t): t is number => typeof t === 'number' && Number.isFinite(t));
    if (!shapes.length || times.length !== shapes.length + 1) return undefined;
    for (let i = 1; i < times.length; i++) if (times[i] < times[i - 1]) return undefined;
    return { shapes, times, ...(typeof r.voice === 'string' ? { voice: r.voice } : {}), ...(typeof r.words === 'string' ? { words: r.words } : {}) };
}

/** The span index at `t` (clamped to the first and last). */
function spanAt(m: LineMouth, t: number): number {
    const { times } = m;
    if (t <= times[0]) return 0;
    let lo = 0, hi = m.shapes.length - 1;
    while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (times[mid] <= t) lo = mid; else hi = mid - 1;
    }
    return lo;
}

function addShape(out: Map<string, number>, shape: string, weight: number): void {
    if (weight <= 0 || !isShape(shape)) return;
    for (const [control, w] of Object.entries(MOUTH_SHAPE_VISEMES[shape])) out.set(control, (out.get(control) ?? 0) + w * weight);
}

/**
 * The visemes the mouth makes `t` seconds into the line, into `out` (cleared first): the shape at `t`, blended with
 * the one before or after over a short window around each change. Empty past the end, and for the mouth at rest.
 */
export function mouthAt(m: LineMouth, t: number, out: Map<string, number> = new Map()): Map<string, number> {
    out.clear();
    const n = m.shapes.length;
    if (!n || t < m.times[0] || t > m.times[n]) return out;
    const i = spanAt(m, t);
    const start = m.times[i], end = m.times[i + 1];
    const half = BLEND / 2;
    let other = -1, otherWeight = 0;
    if (i > 0 && t - start < half) { other = i - 1; otherWeight = 0.5 * (1 - (t - start) / half); }
    else if (i < n - 1 && end - t < half) { other = i + 1; otherWeight = 0.5 * (1 - (end - t) / half); }
    addShape(out, m.shapes[i], 1 - otherWeight);
    if (other >= 0) addShape(out, m.shapes[other], otherWeight);
    return out;
}
