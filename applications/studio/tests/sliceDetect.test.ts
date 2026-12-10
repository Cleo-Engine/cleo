import { describe, it, expect } from 'vitest'
import { detectOnsets, detectSlices, nextSliceName, normalizeSlices, slicePeak } from '../src/features/sound/sliceDetect'

/**
 * Detect in the Sound tab: the sounds in a recording (a take of footsteps) found from its loudness envelope, a slice
 * each, starting just before the sound rises and ending where it has died away or the next begins.
 */

const WINDOW = 0.005

/** An envelope with a noise floor and a burst at each of `at` seconds: a sharp attack, an exponential decay. */
function take(at: number[], seconds = 3, decay = 0.06, floor = 0.002): Float32Array {
  const n = Math.round(seconds / WINDOW)
  const out = new Float32Array(n).fill(floor)
  for (const t of at) {
    const i0 = Math.round(t / WINDOW)
    for (let i = i0; i < n; i++) out[i] = Math.max(out[i], 0.6 * Math.exp(-((i - i0) * WINDOW) / decay))
  }
  return out
}

describe('detecting slices', () => {
  it('finds one slice per sound, named in order, each starting before its onset and ending before the next', () => {
    const onsets = [0.2, 0.7, 1.1, 1.9, 2.4]
    const slices = detectSlices(take(onsets), WINDOW, { prefix: 'Step' })
    expect(slices.map(s => s.name)).toEqual(['Step 1', 'Step 2', 'Step 3', 'Step 4', 'Step 5'])
    slices.forEach((s, i) => {
      expect(s.start).toBeLessThanOrEqual(onsets[i])
      expect(s.start).toBeGreaterThan(onsets[i] - 0.06)
      expect(s.end).toBeGreaterThan(onsets[i] + 0.05)
      if (i + 1 < onsets.length) expect(s.end).toBeLessThan(onsets[i + 1])
    })
  })

  it('merges sounds closer than the minimum gap', () => {
    expect(detectSlices(take([0.5, 0.55]), WINDOW, { minGap: 0.15 })).toHaveLength(1)
  })

  it('finds quieter sounds with a lower sensitivity', () => {
    const env = take([0.5])
    const quiet = Math.round(1.5 / WINDOW)
    for (let i = quiet; i < quiet + 20; i++) env[i] = Math.max(env[i], 0.04 * Math.exp(-((i - quiet) * WINDOW) / 0.05))
    expect(detectSlices(env, WINDOW, { sensitivity: 0.6 })).toHaveLength(1)
    expect(detectSlices(env, WINDOW, { sensitivity: 0.2 })).toHaveLength(2)
  })

  it('finds nothing in silence', () => {
    expect(detectSlices(new Float32Array(400).fill(0.001), WINDOW)).toEqual([])
    expect(detectSlices(new Float32Array(0), WINDOW)).toEqual([])
  })

  it('names a new slice after the last free number', () => {
    expect(nextSliceName([{ name: 'Slice 1', start: 0, end: 1 }, { name: 'Slice 3', start: 1, end: 2 }])).toBe('Slice 4')
    expect(nextSliceName([], 'Step')).toBe('Step 1')
  })
})

describe('evening out a take', () => {
  // A 2 s waveform in 200 buckets: a step at 0.5 s peaking at 0.5, one at 1.5 s peaking at 0.125.
  const buckets = 200
  const min = new Float32Array(buckets), max = new Float32Array(buckets)
  max[50] = 0.5; min[51] = -0.4
  max[150] = 0.125
  const peaks = { min, max, buckets, duration: 2 }

  it("reads a slice's peak off the waveform", () => {
    expect(slicePeak(peaks, 0.4, 0.6)).toBeCloseTo(0.5)
    expect(slicePeak(peaks, 1.4, 1.6)).toBeCloseTo(0.125)
  })

  it('raises every slice to peak at -3 dB, the quiet one more', () => {
    const [loud, quiet] = normalizeSlices([
      { name: 'Step 1', start: 0.4, end: 0.6 }, { name: 'Step 2', start: 1.4, end: 1.6 },
    ], peaks)
    expect(loud.gain).toBeCloseTo(-3 - 20 * Math.log10(0.5), 1)
    expect(quiet.gain).toBeCloseTo(-3 - 20 * Math.log10(0.125), 1)
  })

  it('leaves a silent slice as it was', () => {
    expect(normalizeSlices([{ name: 'Gap', start: 1.0, end: 1.2, gain: 2 }], peaks)).toEqual([{ name: 'Gap', start: 1.0, end: 1.2, gain: 2 }])
  })
})

describe('detecting onsets', () => {
  it('finds where each sound starts, to a window, as the slices are cut from', () => {
    const at = [0.2, 0.7, 1.1, 1.9, 2.4]
    const onsets = detectOnsets(take(at), WINDOW)
    expect(onsets).toHaveLength(5)
    onsets.forEach((t, i) => expect(Math.abs(t - at[i])).toBeLessThanOrEqual(WINDOW + 1e-9))
    expect(detectOnsets(new Float32Array(200).fill(0.01), WINDOW)).toEqual([])
  })
})
