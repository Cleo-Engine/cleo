// A waveform's peaks at every zoom: the minimum and maximum sample of each bucket, at bucket sizes doubling from
// `base` samples up. Drawing a column reads the coarsest level whose buckets still fit inside it, so a minutes-long
// file draws as fast zoomed out as a second of it does zoomed in; past the finest level (a column narrower than
// `base` samples) the samples themselves are read. Pure: no DOM.

export interface PeakLevel {
  /** Samples per bucket. */
  size: number;
  min: Float32Array;
  max: Float32Array;
}

export interface PeakPyramid {
  /** Samples per channel. */
  length: number;
  sampleRate: number;
  /** Finest first. */
  levels: PeakLevel[];
}

/**
 * Build the pyramid of `channels` (all channels folded into one envelope: the min and max over all of them). Costs one
 * pass over the samples and about 2/base of their memory.
 */
export function buildPeakPyramid(channels: readonly ArrayLike<number>[], sampleRate: number, base = 256): PeakPyramid {
  const length = channels.reduce((n, c) => Math.max(n, c.length), 0);
  const size = Math.max(1, Math.floor(base));
  const count = Math.max(1, Math.ceil(length / size));
  const min = new Float32Array(count).fill(Infinity);
  const max = new Float32Array(count).fill(-Infinity);
  for (const channel of channels) {
    for (let i = 0; i < channel.length; i++) {
      const v = channel[i];
      const b = (i / size) | 0;
      if (v < min[b]) min[b] = v;
      if (v > max[b]) max[b] = v;
    }
  }
  for (let b = 0; b < count; b++) if (min[b] === Infinity) { min[b] = 0; max[b] = 0; }
  const levels: PeakLevel[] = [{ size, min, max }];
  while (levels[levels.length - 1].min.length > 1) {
    const prev = levels[levels.length - 1];
    const n = Math.ceil(prev.min.length / 2);
    const lmin = new Float32Array(n), lmax = new Float32Array(n);
    for (let b = 0; b < n; b++) {
      const a = b * 2, c = Math.min(prev.min.length - 1, a + 1);
      lmin[b] = Math.min(prev.min[a], prev.min[c]);
      lmax[b] = Math.max(prev.max[a], prev.max[c]);
    }
    levels.push({ size: prev.size * 2, min: lmin, max: lmax });
  }
  return { length, sampleRate, levels };
}

/**
 * The min and max of each of `columns` equal spans from sample `from` to `to` (fractional, either may run past the
 * file: outside it is silence). Reads the coarsest level whose buckets fit a column, or `channels` themselves when a
 * column spans fewer samples than the finest bucket. `out` is filled and returned: [min0, max0, min1, max1, ...].
 */
export function peaksInRange(pyramid: PeakPyramid, channels: readonly ArrayLike<number>[] | null, from: number, to: number,
                             columns: number, out = new Float32Array(columns * 2)): Float32Array {
  const span = (to - from) / Math.max(1, columns);
  let level: PeakLevel | null = null;
  for (const l of pyramid.levels) { if (l.size <= span) level = l; else break; }
  for (let c = 0; c < columns; c++) {
    const a = from + c * span, b = a + span;
    let lo = Infinity, hi = -Infinity;
    if (level) {
      const first = Math.max(0, Math.floor(a / level.size));
      const last = Math.min(level.min.length - 1, Math.ceil(b / level.size) - 1);
      for (let i = first; i <= last; i++) {
        if (level.min[i] < lo) lo = level.min[i];
        if (level.max[i] > hi) hi = level.max[i];
      }
    } else if (channels && channels.length) {
      // Fewer samples than a bucket per column: the samples themselves, at least the one under the column.
      const first = Math.max(0, Math.floor(a));
      const last = Math.min(pyramid.length - 1, Math.max(first, Math.ceil(b) - 1));
      for (const ch of channels) {
        for (let i = first; i <= last && i < ch.length; i++) {
          if (ch[i] < lo) lo = ch[i];
          if (ch[i] > hi) hi = ch[i];
        }
      }
    } else {
      const l0 = pyramid.levels[0];
      const i = Math.floor(a / l0.size);
      if (i >= 0 && i < l0.min.length) { lo = l0.min[i]; hi = l0.max[i]; }
    }
    if (lo === Infinity) { lo = 0; hi = 0; }
    out[c * 2] = lo;
    out[c * 2 + 1] = hi;
  }
  return out;
}
