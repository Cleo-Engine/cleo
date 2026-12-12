// Editing a clip's named curves (`StoredClip.curves`: face controls and morph weights by name) from the clip
// timeline's Face rows: a key set at a time (or a whole face pose at once), a key moved, a key or a curve taken
// away. Pure functions on the stored shape; every one returns a new list and leaves the clip's other curves as they
// are. Values stay within 0..1, keys stay in time order.

import type { StoredClip } from '../../utils/animationAssets'

export type ClipCurve = NonNullable<StoredClip['curves']>[number]

/** Keys closer than this (seconds) are the same key. */
export const KEY_EPS = 1 / 240

const clamp01 = (v: number) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0))
const round = (v: number, step: number) => Math.round(v / step) * step

/** A curve's value at `t`: held at its ends, STEP or LINEAR as it says (the engine's sampleCurve). */
export function curveValueAt(curve: Pick<ClipCurve, 'input' | 'output' | 'interpolation'>, t: number): number {
  const ts = curve.input, vs = curve.output
  const n = Math.min(ts.length, vs.length)
  if (!n) return 0
  if (t <= ts[0] || n === 1) return vs[0]
  if (t >= ts[n - 1]) return vs[n - 1]
  let lo = 0, hi = n - 1
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (ts[mid] <= t) lo = mid; else hi = mid }
  if (curve.interpolation === 'STEP') return vs[lo]
  const span = ts[hi] - ts[lo]
  return span > 0 ? vs[lo] + (vs[hi] - vs[lo]) * ((t - ts[lo]) / span) : vs[hi]
}

/** `curves` with a key on `name` at `t` holding `v`: replaces a key already there, makes the curve if it is new. */
export function withKey(curves: readonly ClipCurve[], name: string, t: number, v: number): ClipCurve[] {
  const time = Math.max(0, round(t, 1e-4)), value = round(clamp01(v), 1e-4)
  const at = curves.findIndex(c => c.name === name)
  if (at < 0) return [...curves, { name, input: [time], output: [value], interpolation: 'LINEAR' }]
  const c = curves[at]
  const input = [...c.input], output = [...c.output]
  const same = input.findIndex(x => Math.abs(x - time) < KEY_EPS)
  if (same >= 0) output[same] = value
  else {
    let i = input.findIndex(x => x > time)
    if (i < 0) i = input.length
    input.splice(i, 0, time)
    output.splice(i, 0, value)
  }
  const next = [...curves]
  next[at] = { ...c, input, output }
  return next
}

/** A face pose keyed at `t`: a key on every control it holds. */
export function withKeys(curves: readonly ClipCurve[], values: Record<string, number>, t: number): ClipCurve[] {
  let next = [...curves]
  for (const [name, v] of Object.entries(values)) next = withKey(next, name, t, v)
  return next
}

/**
 * Key `index` of `name` moved to `t` (kept between its neighbours, and within 0..`end` when given) holding `v`.
 */
export function movedKey(curves: readonly ClipCurve[], name: string, index: number, t: number, v: number, end?: number): ClipCurve[] {
  const at = curves.findIndex(c => c.name === name)
  if (at < 0) return [...curves]
  const c = curves[at]
  if (index < 0 || index >= c.input.length) return [...curves]
  const lo = index > 0 ? c.input[index - 1] + KEY_EPS : 0
  const hi = index < c.input.length - 1 ? c.input[index + 1] - KEY_EPS : end ?? Infinity
  const input = [...c.input], output = [...c.output]
  input[index] = round(Math.max(lo, Math.min(hi, t)), 1e-4)
  output[index] = round(clamp01(v), 1e-4)
  const next = [...curves]
  next[at] = { ...c, input, output }
  return next
}

/** `curves` without key `index` of `name`; its last key takes the curve with it. */
export function withoutKey(curves: readonly ClipCurve[], name: string, index: number): ClipCurve[] {
  const at = curves.findIndex(c => c.name === name)
  if (at < 0) return [...curves]
  const c = curves[at]
  if (c.input.length <= 1) return withoutCurve(curves, name)
  const next = [...curves]
  next[at] = { ...c, input: c.input.filter((_, i) => i !== index), output: c.output.filter((_, i) => i !== index) }
  return next
}

export const withoutCurve = (curves: readonly ClipCurve[], name: string): ClipCurve[] => curves.filter(c => c.name !== name)

/** The patch value: undefined for no curves, so a clip without any stores none. */
export const curvesPatch = (curves: readonly ClipCurve[]): ClipCurve[] | undefined => (curves.length ? [...curves] : undefined)
