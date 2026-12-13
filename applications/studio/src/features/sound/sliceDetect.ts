// Finding the slices in a recording: where each sound in it (a footstep, a hit, a blip) starts and where it dies
// away, read off the sample's loudness envelope (waveform.ts `rms`). What the Sound tab's Detect runs, to cut a take
// of many variations into the slices one Sound node plays at random.
//
// A sound starts where the envelope RISES sharply (by `minRise` dB over what it was just before) to above a
// threshold set between the recording's noise floor and its loudest moment (`sensitivity` picks where: lower finds
// quieter sounds). A rise alone is not enough and neither is the threshold: a take recorded outdoors has a rough floor
// that wanders over any fixed threshold, and a step has small transients of its own (heel, then toe) after its first.
// A slice starts a little before its onset and ends where the sound has fallen back near the floor, or just before
// the next one starts.

import type { SoundSlice } from 'cleo'

export interface SliceDetectOptions {
  /** 0..1: where between the noise floor (0) and the loudest moment (1) a sound must rise to count. */
  sensitivity?: number
  /** dB: how much a sound must rise over the quietest of the moment before it. */
  minRise?: number
  /** Seconds: two sounds closer than this are one. */
  minGap?: number
  /** Seconds: no slice is longer. */
  maxLength?: number
  /** The slices' names: `prefix 1`, `prefix 2`… */
  prefix?: string
}

const toDb = (v: number) => 20 * Math.log10(Math.max(v, 1e-9))

/** The `q`-quantile of `values` (0..1). */
function quantile(values: Float32Array, q: number): number {
  const sorted = Array.from(values).sort((a, b) => a - b)
  if (!sorted.length) return 0
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))))]
}

/**
 * Where each sound in a recording starts (seconds), read off its RMS envelope `rms` (one value per `window` seconds):
 * the same onsets Detect cuts its slices from, before a slice's start is moved back to where its sound began to rise.
 * What a beat grid or a piece of music's events line up with. Empty for silence, or for nothing rising out of the floor.
 */
export function detectOnsets(rms: Float32Array, window: number, opts: SliceDetectOptions = {}): number[] {
  const found = findOnsets(rms, window, opts)
  // The envelope is read through a max filter, which brings every rise `half` windows early: put each back.
  return found ? found.onsets.map(i => Math.round(Math.min(found.n - 1, i + found.half) * window * 10000) / 10000) : []
}

/**
 * Where a recording's first sound is heard (seconds): its first onset, or, for one with no onset to read (a steady
 * tone, a track mastered loud throughout), where it first rises within 30 dB of its loudest out of the silence before.
 * 0 when it starts sounding at once, or is silent.
 */
export function firstSoundAt(rms: Float32Array, window: number): number {
  const [onset] = detectOnsets(rms, window)
  if (onset !== undefined) return onset
  let peak = 0
  for (let i = 0; i < rms.length; i++) if (rms[i] > peak) peak = rms[i]
  if (!(peak > 1e-4)) return 0
  const level = Math.max(peak * 10 ** (-30 / 20), 1e-3)
  for (let i = 0; i < rms.length; i++) if (rms[i] >= level) return Math.round(i * window * 10000) / 10000
  return 0
}

/**
 * The slices of a recording whose RMS envelope is `rms`, one value per `window` seconds, in time order and named
 * `prefix 1…n`. Empty for silence, or for a recording with nothing rising out of its floor.
 */
export function detectSlices(rms: Float32Array, window: number, opts: SliceDetectOptions = {}): SoundSlice[] {
  const found = findOnsets(rms, window, opts)
  if (!found) return []
  const { db, onsets, quiet, steps, n } = found
  const minGap = Math.max(window, opts.minGap ?? 0.25)
  const maxLength = Math.max(minGap, opts.maxLength ?? 1.5)
  const prefix = (opts.prefix ?? 'Slice').trim() || 'Slice'
  return slicesFrom(db, onsets, quiet, steps, n, maxLength, window, prefix)
}

/** The envelope in dB and the onsets in it (window indices), with what cutting slices from them needs; null for none. */
function findOnsets(rms: Float32Array, window: number, opts: SliceDetectOptions) {
  const n = rms.length
  if (n === 0 || !(window > 0)) return null
  const sensitivity = Math.min(1, Math.max(0, opts.sensitivity ?? 0.35))
  const minRise = Math.max(0, opts.minRise ?? 9)
  const minGap = Math.max(window, opts.minGap ?? 0.25)
  const steps = (seconds: number) => Math.max(1, Math.round(seconds / window))

  // In dB, the loudest of each 15 ms around a point: a sound's first few milliseconds swing too wildly to read.
  const raw = new Float32Array(n)
  for (let i = 0; i < n; i++) raw[i] = toDb(rms[i])
  const db = new Float32Array(n)
  const half = steps(0.0075)
  for (let i = 0; i < n; i++) {
    let m = -Infinity
    for (let j = Math.max(0, i - half); j <= Math.min(n - 1, i + half); j++) if (raw[j] > m) m = raw[j]
    db[i] = m
  }

  const floor = quantile(db, 0.2)
  const peak = db.reduce((a, b) => Math.max(a, b), -Infinity)
  if (!(peak - floor > 6)) return null
  const threshold = floor + sensitivity * (peak - floor)
  // Below this the sound is over: a quarter of the way up from the floor (a rough floor wanders above a tenth).
  const quiet = floor + 0.25 * (peak - floor)

  // Onsets: above the threshold, risen `minRise` over the quietest of the 120 ms before, at least `minGap` apart.
  const lookBack = steps(0.12)
  const gap = steps(minGap)
  const onsets: number[] = []
  for (let i = 1; i < n; i++) {
    if (db[i] < threshold) continue
    const last = onsets[onsets.length - 1]
    if (last !== undefined && i - last < gap) continue
    let low = Infinity
    for (let j = Math.max(0, i - lookBack); j < i; j++) if (db[j] < low) low = db[j]
    if (db[i] - low >= minRise) onsets.push(i)
  }
  if (!onsets.length) return null
  return { db, onsets, quiet, steps, n, half }
}

/** Cut a slice from each onset: from where its sound began to rise to where it died away, or the next one starts. */
function slicesFrom(db: Float32Array, onsets: number[], quiet: number, steps: (seconds: number) => number, n: number,
                    maxLength: number, window: number, prefix: string): SoundSlice[] {
  const pre = steps(0.005)
  const holdQuiet = steps(0.04)
  const walkBack = steps(0.05)
  const maxWindows = steps(maxLength)

  const out: SoundSlice[] = []
  onsets.forEach((onset, k) => {
    // Start: back to where the rise began (still rising towards the onset), at most 50 ms, then a 5 ms pre-roll.
    let a = onset
    const back = Math.max(0, onset - walkBack)
    while (a > back && db[a - 1] > quiet && db[a - 1] <= db[a]) a--
    a = Math.max(0, a - pre)
    const nextOnset = k + 1 < onsets.length ? onsets[k + 1] : n
    // End: the sound held below `quiet` for 40 ms after its loudest point, or just before the next one starts.
    const limit = Math.min(n, nextOnset, onset + maxWindows)
    let top = onset
    for (let i = onset; i < Math.min(limit, onset + steps(0.1)); i++) if (db[i] > db[top]) top = i
    let b = limit
    let run = 0
    for (let i = top; i < limit; i++) {
      run = db[i] < quiet ? run + 1 : 0
      if (run >= holdQuiet) { b = i - run + 1 + pre; break }
    }
    // Never into the next slice's pre-roll, and never shorter than a sound can be heard as one (a quiet one falls
    // below the floor's level within a few tens of milliseconds).
    const nextStart = k + 1 < onsets.length ? Math.max(0, onsets[k + 1] - pre - 1) : n
    b = Math.max(b, Math.min(a + steps(0.18), nextStart, n))
    b = Math.min(b, nextStart, n)
    if (b <= a) return
    const start = Math.round(a * window * 1000) / 1000
    const end = Math.round(b * window * 1000) / 1000
    if (end - start >= 0.04) out.push({ name: `${prefix} ${out.length + 1}`, start, end })
  })
  return out
}

/** The first free `prefix N` among `slices`' names. */
export function nextSliceName(slices: readonly SoundSlice[], prefix = 'Slice'): string {
  const taken = new Set(slices.map(s => s.name))
  for (let k = slices.length + 1; ; k++) if (!taken.has(`${prefix} ${k}`)) return `${prefix} ${k}`
}

/** The peak |sample| between `start` and `end` seconds, read off the waveform's min/max buckets (waveform.ts). */
export function slicePeak(peaks: { min: Float32Array; max: Float32Array; buckets: number; duration: number }, start: number, end: number): number {
  if (!(peaks.duration > 0) || peaks.buckets <= 0) return 0
  const a = Math.max(0, Math.floor((start / peaks.duration) * peaks.buckets))
  const b = Math.min(peaks.buckets, Math.ceil((end / peaks.duration) * peaks.buckets))
  let m = 0
  for (let i = a; i < b; i++) m = Math.max(m, Math.abs(peaks.min[i]), Math.abs(peaks.max[i]))
  return m
}

/**
 * Each slice's level (`gain`, dB) set so its peak reaches `targetDb` dBFS: the variations of one take, raised (or
 * lowered) to play evenly. Within ±24 dB; a silent slice is left as it was.
 */
export function normalizeSlices(
  slices: readonly SoundSlice[], peaks: { min: Float32Array; max: Float32Array; buckets: number; duration: number }, targetDb = -3,
): SoundSlice[] {
  return slices.map(s => {
    const peak = slicePeak(peaks, s.start, s.end)
    if (!(peak > 1e-6)) return s
    const gain = Math.round(Math.max(-24, Math.min(24, targetDb - 20 * Math.log10(peak))) * 10) / 10
    const { gain: _old, ...rest } = s
    return Math.abs(gain) < 0.05 ? rest : { ...rest, gain }
  })
}
