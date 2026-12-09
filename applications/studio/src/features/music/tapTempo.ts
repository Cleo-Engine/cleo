// Tap tempo: the tempo of a run of taps (ms, in order). The median gap between taps, so one late or doubled tap does
// not throw it; a pause of more than two seconds starts a new run.

/** Taps further apart than this (ms) start a new run. */
export const TAP_RESET_MS = 2000

/** The taps that count: the last run, at most `keep` of them. */
export function currentRun(taps: readonly number[], keep = 16): number[] {
  let start = taps.length - 1
  while (start > 0 && taps[start] - taps[start - 1] <= TAP_RESET_MS) start--
  return taps.slice(Math.max(start, taps.length - keep))
}

/** Beats per minute of a run of taps, to 0.1 bpm, or null with fewer than three (two gaps) or a gap of nothing. */
export function bpmFromTaps(taps: readonly number[]): number | null {
  const run = currentRun(taps)
  if (run.length < 3) return null
  const gaps = run.slice(1).map((t, i) => t - run[i]).sort((a, b) => a - b)
  const mid = gaps.length >> 1
  const gap = gaps.length % 2 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2
  if (!(gap > 0)) return null
  return Math.round(60000 / gap * 10) / 10
}
