// How the editor holds a clip's keyframes in memory: long runs as typed arrays, off the JavaScript heap.
//
// No imports on purpose: the project folder's decoder (utils/folder/codec.ts) uses this, and it runs inside
// projectWorker.ts, which cannot pull in `cleo` or IndexedDB.

import type { AnimationAsset } from './animationAssets'

/**
 * A plain number array laid out again as one V8 keeps unboxed. IndexedDB's structured clone gives an array back with
 * every non-integer number boxed on its own (about 16 bytes a number where an array of doubles takes 8). Same values,
 * same order, still a plain `number[]`. Copied with a loop, not Array.from (see payloads.ts plainArray).
 */
export function unboxedNumbers(values: number[]): number[] {
  // Sized up front: grown by push, an array keeps up to half as much again in spare capacity.
  const out: number[] = new Array(values.length)
  for (let i = 0; i < values.length; i++) out[i] = values[i]
  return out
}

/** Runs of keys this short stay plain: a typed array costs more than its numbers there, and they hash as literals. */
const TYPED_MIN_KEYS = 64

/**
 * The narrowest typed array that holds `values` exactly: a Float32Array when every value survives the float32 round
 * trip (what motion capture's keys are), else a Float64Array. Undefined when a value is not a number (a NaN that a
 * JSON file wrote as null), which must stay as it is. The same rule as payloads.ts `narrowest`, so a project folder
 * writes these keys in the width it always did.
 */
export function narrowestKeys(values: ArrayLike<unknown>): Float32Array | Float64Array | undefined {
  let single = true
  for (let i = 0; i < values.length; i++) {
    const v = values[i]
    if (typeof v !== 'number') return undefined
    if (single && Math.fround(v) !== v && !Number.isNaN(v)) single = false
  }
  return single ? new Float32Array(values as ArrayLike<number>) : new Float64Array(values as ArrayLike<number>)
}

type KeyRun = Float32Array | Float64Array

/** Whether two runs hold the same numbers in the same width. */
function sameRun(a: KeyRun, b: KeyRun): boolean {
  if (a === b) return true
  if (a.constructor !== b.constructor || a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

/**
 * A run, or an equal one already seen: what lets one array serve every sampler that holds the same keys. Motion capture
 * gives every bone of a take the same key times, and a file stores them once (a blob is named by its content), but each
 * sampler read back held a copy of its own: on a large library a third of everything held, for one set of times a take.
 */
function runSharer(): (run: KeyRun) => KeyRun {
  const seen = new Map<string, KeyRun[]>()
  return run => {
    const n = run.length
    const key = `${run instanceof Float32Array ? 'f' : 'd'}${n}:${run[0]}:${run[n >> 1]}:${run[n - 1]}`
    const list = seen.get(key)
    if (!list) { seen.set(key, [run]); return run }
    for (const other of list) if (sameRun(other, run)) return other
    list.push(run)
    return run
  }
}

/**
 * `asset` with its clips' bone keyframes held in typed arrays, in place, and runs holding the same keys (a take's key
 * times, shared by every bone) held once.
 *
 * Why: a library of long motion capture is the editor's largest holding by far, and as plain arrays every number of it
 * sat on the JavaScript heap, whose limit (about 4 GB, whatever the machine has) a large project ran into. A typed
 * array's numbers live outside that heap, and in 4 bytes rather than 8 when they are single precision, which mocap is.
 *
 * Only memory changes. The values are the same numbers exactly (`narrowestKeys`), an asset hashes the same either way
 * (assetHash.ts digests both forms alike), and every container still writes the keys as plain numbers (payloads.ts
 * packs clip keys without the typed flag), so neither the folder's files nor a bundle or a published application change.
 * Sharing is safe because nothing writes into a clip's keys: every edit makes new arrays (clipEdit.ts copies first).
 * Morph curves stay plain arrays, unboxed: they are short, and the face editors edit them with array methods.
 */
export function typedAnimationKeys(asset: AnimationAsset): AnimationAsset {
  const share = runSharer()
  for (const clip of (asset.clips ?? []) as any[]) {
    for (const s of (clip?.samplers ?? [])) {
      if (!s || typeof s !== 'object') continue
      for (const key of ['input', 'output'] as const) {
        const values = s[key]
        if (!values || values.length <= TYPED_MIN_KEYS) continue
        if (values instanceof Float32Array || values instanceof Float64Array) { s[key] = share(values); continue }
        if (!Array.isArray(values)) continue
        const run = narrowestKeys(values)
        s[key] = run ? share(run) : unboxedNumbers(values)
      }
    }
    for (const c of (clip?.curves ?? [])) {
      if (!c || typeof c !== 'object') continue
      if (Array.isArray(c.input) && c.input.length > TYPED_MIN_KEYS) c.input = unboxedNumbers(c.input)
      if (Array.isArray(c.output) && c.output.length > TYPED_MIN_KEYS) c.output = unboxedNumbers(c.output)
    }
  }
  return asset
}
