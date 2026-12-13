// Face capture (Reference ▸ Face): what the face tracker read from each frame of the reference clip, and the
// control curves made from it that the motion's clip carries.
//
//   read       the tracker scores the 52 face channels on every frame of the clip's in..out stretch
//              (faceTracker.ts); kept beside the clip as `face.bin`, so changing a setting never reads the
//              video again
//   neutral    each channel's resting value is taken off (the face at rest, read from the clip or one frame)
//   strength   scales what is left
//   smoothing  a speed-aware low-pass run forward and back (no lag): steady holds stay calm, blinks stay sharp
//   keys       a curve keeps only the samples it needs to stay within the detail's tolerance
//   placed     on the motion's timeline through the reference's offset and speed, within the motion's length
//
// Channels keep the standard names (`jawOpen`, `eyeBlinkLeft` ...), the face controls every face maps onto
// its own morphs and bones. Plain functions on typed arrays, so the tests run them without a browser.

import { packCache, unpackCache } from '../reference/referenceCache';

export const FACE_FILE = 'face.bin';

/** What the tracker read: one row of scores per frame read. */
export interface FaceCaptureRaw {
  /** Each frame's video time, seconds, rising. */
  times: Float64Array;
  /** The channel of each column. */
  names: string[];
  /** `times.length` rows of `names.length` scores, 0..1; a frame where no face was found holds NaN. */
  values: Float32Array;
  /** The video stretch that was read, seconds. */
  from: number;
  to: number;
}

/** How the scores become curves (Reference ▸ Face). */
export interface FaceCaptureSettings {
  /** Scales every channel after its rest is taken off, 0..2. */
  strength: number;
  /** 0 keeps every flicker; 1 is calm. */
  smoothing: number;
  /** 0 keeps few keys; 1 keeps nearly every frame's change. */
  detail: number;
  /** Swap left and right: for a mirrored (selfie) recording, or when the sides come out swapped. */
  mirror: boolean;
  /**
   * The face at rest, taken off every channel: `auto` the clip's own quietest values, `none` nothing, or the
   * video time of a frame where the face rests.
   */
  neutral: 'auto' | 'none' | number;
}

export const DEFAULT_FACE_SETTINGS: FaceCaptureSettings = { strength: 1, smoothing: 0.5, detail: 0.5, mirror: false, neutral: 'auto' };

/** A clip curve: a control's value over time. */
export interface FaceCurve {
  name: string;
  input: number[];
  output: number[];
  interpolation: 'LINEAR';
}

/** The face a motion carries: its curves, and how they were made (so changing a setting remakes them). */
export interface MotionFace {
  /** The reference clip the face was read from. */
  videoId: string;
  settings: FaceCaptureSettings;
  /** The timing the curves were placed with: when the reference moves, the panel offers to place them again. */
  offset: number;
  speed: number;
  curves: FaceCurve[];
}

/** The settings, cleaned: out-of-range numbers clamped, anything unknown at its default. */
export function normaliseFaceSettings(raw: unknown): FaceCaptureSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<FaceCaptureSettings>;
  const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
  const neutral = r.neutral === 'none' || r.neutral === 'auto' ? r.neutral
    : typeof r.neutral === 'number' && Number.isFinite(r.neutral) ? Math.max(0, r.neutral) : 'auto';
  return {
    strength: num(r.strength, 0, 2, 1),
    smoothing: num(r.smoothing, 0, 1, 0.5),
    detail: num(r.detail, 0, 1, 0.5),
    mirror: !!r.mirror,
    neutral,
  };
}

/** A motion's stored face, cleaned; undefined when there is none worth keeping. */
export function normaliseMotionFace(raw: unknown): MotionFace | undefined {
  const r = raw as Partial<MotionFace> | null | undefined;
  if (!r || typeof r !== 'object' || typeof r.videoId !== 'string' || !Array.isArray(r.curves)) return undefined;
  const curves: FaceCurve[] = [];
  for (const c of r.curves) {
    if (!c || typeof c.name !== 'string' || !Array.isArray(c.input) || !Array.isArray(c.output)) continue;
    const n = Math.min(c.input.length, c.output.length);
    if (!n) continue;
    const input: number[] = [], output: number[] = [];
    for (let i = 0; i < n; i++) {
      const t = Number(c.input[i]), v = Number(c.output[i]);
      if (!Number.isFinite(t) || !Number.isFinite(v) || (input.length && t <= input[input.length - 1])) continue;
      input.push(t); output.push(Math.max(0, Math.min(1, v)));
    }
    if (input.length) curves.push({ name: c.name, input, output, interpolation: 'LINEAR' });
  }
  return {
    videoId: r.videoId,
    settings: normaliseFaceSettings(r.settings),
    offset: typeof r.offset === 'number' && Number.isFinite(r.offset) ? r.offset : 0,
    speed: typeof r.speed === 'number' && Number.isFinite(r.speed) && r.speed > 0 ? r.speed : 1,
    curves,
  };
}

/** The other side's channel (`eyeBlinkLeft` ↔ `eyeBlinkRight`, `mouthLeft` ↔ `mouthRight`), or the name itself. */
export function otherSideOf(name: string): string {
  if (name.endsWith('Left')) return name.slice(0, -4) + 'Right';
  if (name.endsWith('Right')) return name.slice(0, -5) + 'Left';
  return name;
}

/** The value at rank `q` (0..1) of the finite values. NaN when there are none. */
function quantile(values: number[], q: number): number {
  if (!values.length) return NaN;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))];
}

/** The rest value each column's samples are measured from. */
function neutralOf(raw: FaceCaptureRaw, column: number, neutral: FaceCaptureSettings['neutral']): number {
  if (neutral === 'none') return 0;
  const cols = raw.names.length, frames = raw.times.length;
  const found: number[] = [];
  for (let f = 0; f < frames; f++) { const v = raw.values[f * cols + column]; if (Number.isFinite(v)) found.push(v); }
  if (typeof neutral === 'number') {
    // The found frame nearest the chosen time; none found: the clip's own rest.
    let best = -1, gap = Infinity;
    for (let f = 0; f < frames; f++) {
      if (!Number.isFinite(raw.values[f * cols + column])) continue;
      const d = Math.abs(raw.times[f] - neutral);
      if (d < gap) { gap = d; best = f; }
    }
    if (best >= 0) return raw.values[best * cols + column];
  }
  // The clip's quietest values: a channel the face mostly rests in reads near its bottom.
  const n = quantile(found, 0.05);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Fill the frames without a face: a short gap (up to `bridge` seconds) is bridged in a straight line between
 * the values around it, a longer one rests at 0 (the face at rest, not frozen mid-blink). In place.
 */
export function fillGaps(times: ArrayLike<number>, v: Float32Array | number[], bridge = 0.5): void {
  const n = v.length;
  let f = 0;
  while (f < n) {
    if (Number.isFinite(v[f])) { f++; continue; }
    let e = f;
    while (e < n && !Number.isFinite(v[e])) e++;
    const before = f - 1, after = e < n ? e : -1;
    const span = (after >= 0 ? times[after] : times[n - 1]) - (before >= 0 ? times[before] : times[0]);
    for (let k = f; k < e; k++) {
      if (span > bridge || (before < 0 && after < 0)) v[k] = 0;
      else if (before < 0) v[k] = v[after];
      else if (after < 0) v[k] = v[before];
      else {
        const u = (times[k] - times[before]) / Math.max(1e-9, times[after] - times[before]);
        v[k] = v[before] + (v[after] - v[before]) * u;
      }
    }
    f = e;
  }
}

/**
 * A speed-aware low-pass over samples at uneven times: calm where the value holds, quick where it moves
 * fast (a blink), so smoothing steadies a face without blurring what it does. Returns a new array.
 */
export function speedAwareSmooth(times: ArrayLike<number>, v: ArrayLike<number>, minCutoff: number, beta: number, derivCutoff = 1): number[] {
  const n = v.length;
  const out = new Array<number>(n);
  if (!n) return out;
  const alpha = (cutoff: number, dt: number) => { const r = 2 * Math.PI * cutoff * dt; return r / (r + 1); };
  let x = v[0], dx = 0;
  out[0] = x;
  for (let i = 1; i < n; i++) {
    const dt = Math.max(1e-4, times[i] - times[i - 1]);
    const raw = (v[i] - x) / dt;
    dx += alpha(derivCutoff, dt) * (raw - dx);
    x += alpha(minCutoff + beta * Math.abs(dx), dt) * (v[i] - x);
    out[i] = x;
  }
  return out;
}

/**
 * The fewest samples that keep a polyline within `tolerance` of the full one (measured straight up and down,
 * as a curve is read): the first and last always stay. Returns the kept indices, rising.
 */
export function reduceKeys(times: ArrayLike<number>, v: ArrayLike<number>, tolerance: number): number[] {
  const n = v.length;
  if (n <= 2) return Array.from({ length: n }, (_, i) => i);
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let worst = -1, err = tolerance;
    const ta = times[a], tb = times[b], span = Math.max(1e-9, tb - ta);
    for (let i = a + 1; i < b; i++) {
      const line = v[a] + (v[b] - v[a]) * ((times[i] - ta) / span);
      const d = Math.abs(v[i] - line);
      if (d > err) { err = d; worst = i; }
    }
    if (worst >= 0) { keep[worst] = 1; stack.push([a, worst], [worst, b]); }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(i);
  return out;
}

/** Where the capture lands on the motion: video time → motion time, and the motion's length. */
export interface FacePlacement {
  offset: number;
  speed: number;
  /** The motion's length: curves stop there. */
  length: number;
}

/** A channel's peak below this never moved: it is left out. */
const QUIET = 0.02;

/**
 * The control curves for a capture under `settings`, placed on the motion's timeline. Channels that never
 * move are left out; each curve starts no earlier than 0 and ends no later than the motion's length.
 */
export function faceCurves(raw: FaceCaptureRaw, settings: FaceCaptureSettings, place: FacePlacement): FaceCurve[] {
  const s = normaliseFaceSettings(settings);
  const cols = raw.names.length, frames = raw.times.length;
  if (!cols || !frames) return [];
  // Motion times, and the frames that land inside the motion.
  const motionT = Array.from(raw.times, v => (v - place.offset) / place.speed);
  let lo = 0, hi = frames - 1;
  while (lo < frames && motionT[lo] < 0) lo++;
  while (hi >= 0 && motionT[hi] > place.length) hi--;
  // A boundary sample just outside each end, so the curve can be cut exactly at 0 and the length.
  const first = Math.max(0, lo - 1), last = Math.min(frames - 1, hi + 1);
  if (lo > hi) return [];

  // Smoothing: 0 → barely filtered (12 Hz), 1 → calm (0.4 Hz); blinks keep their speed through `beta`.
  const minCutoff = 0.4 + 11.6 * (1 - s.smoothing) ** 2;
  const beta = 0.6;
  const tolerance = 0.04 - 0.037 * s.detail;
  const backTimes = Array.from(raw.times, t => -t).reverse();
  const out: FaceCurve[] = [];
  for (let c = 0; c < cols; c++) {
    const source = raw.names[c];
    if (source.startsWith('_')) continue;
    const name = s.mirror ? otherSideOf(source) : source;
    const rest = neutralOf(raw, c, s.neutral);
    const scale = rest < 0.999 ? s.strength / (1 - rest) : 0;
    const v = new Float32Array(frames);
    for (let f = 0; f < frames; f++) {
      const x = raw.values[f * cols + c];
      v[f] = Number.isFinite(x) ? Math.max(0, Math.min(1, (x - rest) * scale)) : NaN;
    }
    fillGaps(raw.times, v);
    // Forward, then back over the result (time run backwards), so the smoothing adds no lag.
    const smooth = s.smoothing > 0
      ? speedAwareSmooth(backTimes, speedAwareSmooth(raw.times, v, minCutoff, beta).reverse(), minCutoff, beta).reverse()
      : Array.from(v);
    // Cut to the motion: samples inside it, plus the value exactly at each end.
    const ts: number[] = [], vs: number[] = [];
    const at = (t: number, i: number, j: number) => {
      const u = (t - motionT[i]) / Math.max(1e-9, motionT[j] - motionT[i]);
      return smooth[i] + (smooth[j] - smooth[i]) * Math.max(0, Math.min(1, u));
    };
    if (first < lo && lo < frames) { ts.push(0); vs.push(at(0, first, lo)); }
    for (let f = lo; f <= hi; f++) { if (!ts.length || motionT[f] > ts[ts.length - 1] + 1e-6) { ts.push(motionT[f]); vs.push(smooth[f]); } }
    if (last > hi && hi >= 0 && place.length > (ts[ts.length - 1] ?? -1) + 1e-6) { ts.push(place.length); vs.push(at(place.length, hi, last)); }
    if (!ts.length) continue;
    let peak = 0;
    for (const x of vs) peak = Math.max(peak, x);
    if (peak < QUIET) continue;
    const kept = reduceKeys(ts, vs, tolerance);
    out.push({
      name,
      input: kept.map(i => Math.round(ts[i] * 10000) / 10000),
      output: kept.map(i => Math.round(Math.max(0, Math.min(1, vs[i])) * 1000) / 1000),
      interpolation: 'LINEAR',
    });
  }
  // A mirrored capture can name a channel twice only if the tracker did: keep the first.
  const seen = new Set<string>();
  return out.filter(c => (seen.has(c.name) ? false : (seen.add(c.name), true)));
}

/** The share of frames a face was found in (0..1). */
export function faceFoundShare(raw: FaceCaptureRaw): number {
  const cols = raw.names.length, frames = raw.times.length;
  if (!cols || !frames) return 0;
  let found = 0;
  for (let f = 0; f < frames; f++) if (Number.isFinite(raw.values[f * cols])) found++;
  return found / frames;
}

// --- The cache beside the clip ---------------------------------------------------------------------

export const packFace = (r: FaceCaptureRaw) => packCache('face', { names: r.names, from: r.from, to: r.to }, [r.times, r.values]);

export async function unpackFace(blob: Blob): Promise<FaceCaptureRaw | null> {
  const c = await unpackCache(blob, 'face');
  const names = c?.meta.names;
  if (!c || c.parts.length !== 2 || !Array.isArray(names) || !names.every(n => typeof n === 'string')) return null;
  const times = new Float64Array(await c.parts[0].arrayBuffer());
  const values = new Float32Array(await c.parts[1].arrayBuffer());
  if (values.length !== times.length * names.length) return null;
  return { times, names: names as string[], values, from: Number(c.meta.from) || 0, to: Number(c.meta.to) || 0 };
}
