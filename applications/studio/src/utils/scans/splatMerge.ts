// The coarser levels of a splat capture's tree (engine src/splats/container.ts): a node's children's splats merged on
// a grid over the node's cube, so the node stands for its whole subtree when it is small on screen.
//
// Every splat in one cell becomes one: the same total weight, its centre the weighted mean, its spread the weighted
// spread (each splat's own covariance plus how far it sits from the mean: moment matching), its colour and harmonics
// the weighted means. A splat's weight is how much it covers: its opacity times its area (its MASS). The merged
// splat covers the same: its opacity is the mass over its own area, so splats tiling a surface merge into one as
// opaque, and a sparse cell into one as faint as the gaps make it.
//
// A merged splat is drawn wider than its matched spread (MERGED_SPREAD): Gaussians a cell apart with only the spread
// of what they stand for leave gaps between them, as a box's own spread is a third of its side. It is widened only
// when written (mergedForDrawing): the levels above keep merging the matched spread, so the widening never adds up.
//
// A splat larger than a cell is not merged: it already looks the same at this level, and goes up as it is.

/** Splats as plain numbers: what a node holds while the tree is built. */
export interface SplatRep {
  n: number
  /** x, y, z a splat. */
  pos: Float32Array
  opacity: Float32Array
  /** What a splat covers: its opacity times its area (square metres), summed over what it was merged from. */
  mass: Float32Array
  /** 1 for a merged splat (its spread the matched one, widened when drawn), 0 for one of the capture's own. */
  merged: Uint8Array
  /** xx, xy, xz, yy, yz, zz a splat. */
  cov: Float32Array
  /** r, g, b a splat (the stored base colour, 0..1). */
  colour: Float32Array
  /** The higher harmonics, `sh` numbers a splat (their values, not quantized). */
  sh: Float32Array
  shCount: number
}

export function emptyRep(n: number, shCount: number): SplatRep {
  return {
    n, shCount,
    pos: new Float32Array(n * 3), opacity: new Float32Array(n), mass: new Float32Array(n), merged: new Uint8Array(n),
    cov: new Float32Array(n * 6),
    colour: new Float32Array(n * 3), sh: new Float32Array(n * shCount),
  }
}

/** The eigenvalues of a symmetric 3x3 (xx, xy, xz, yy, yz, zz), largest first. */
export function eigenvalues(c: ArrayLike<number>, o = 0): [number, number, number] {
  const a = c[o], b = c[o + 1], d = c[o + 2], e = c[o + 3], f = c[o + 4], g = c[o + 5]
  const p1 = b * b + d * d + f * f
  if (p1 < 1e-30) {
    const v = [a, e, g].sort((x, y) => y - x)
    return [v[0], v[1], v[2]]
  }
  const q = (a + e + g) / 3
  const p2 = (a - q) ** 2 + (e - q) ** 2 + (g - q) ** 2 + 2 * p1
  const p = Math.sqrt(p2 / 6)
  // B = (A - qI) / p; r = det(B) / 2
  const b00 = (a - q) / p, b11 = (e - q) / p, b22 = (g - q) / p, b01 = b / p, b02 = d / p, b12 = f / p
  const det = b00 * (b11 * b22 - b12 * b12) - b01 * (b01 * b22 - b12 * b02) + b02 * (b01 * b12 - b11 * b02)
  const r = Math.max(-1, Math.min(1, det / 2))
  const phi = Math.acos(r) / 3
  const l1 = q + 2 * p * Math.cos(phi)
  const l3 = q + 2 * p * Math.cos(phi + (2 * Math.PI) / 3)
  const l2 = 3 * q - l1 - l3
  return [l1, l2, l3]
}

/** The area a splat covers seen across its flattest axis: π σ1 σ2 of its two largest spreads (square metres). */
export function splatArea(cov: ArrayLike<number>, o = 0): number {
  const [l1, l2] = eigenvalues(cov, o)
  return Math.PI * Math.sqrt(Math.max(l1, 0) * Math.max(l2, 0))
}

/** How much wider a merged splat is drawn than its matched spread (its variances times the square). */
export const MERGED_SPREAD = Math.sqrt(3)
/** The least opacity a merged splat keeps: fainter, it is left out. */
const LEAST_OPACITY = 1 / 255
/** Added to a merged splat's variances, so a cell of one point still has a size (metres squared, a tenth of a mm). */
const FLOOR_VARIANCE = 1e-8

/**
 * Merge `reps` (a node's children) on a `grid`³ grid over the cube at `min`, `size` on a side: one splat a cell, and
 * the splats larger than a cell as they are.
 */
export function mergeSplats(reps: readonly SplatRep[], min: readonly number[], size: number, grid: number, shCount: number): SplatRep {
  const cell = size / grid
  const slots = new Map<number, number>()
  // Accumulators, a slot a cell: weight, weighted centre, weighted second moment, colour, harmonics.
  let cap = 1024
  let W = new Float64Array(cap), P = new Float64Array(cap * 3), Q = new Float64Array(cap * 6)
  let C = new Float64Array(cap * 3), H = new Float64Array(cap * shCount)
  let used = 0
  const grow = () => {
    cap *= 2
    const g = (a: Float64Array, k: number) => { const b = new Float64Array(cap * k); b.set(a); return b }
    W = g(W, 1); P = g(P, 3); Q = g(Q, 6); C = g(C, 3); H = g(H, shCount)
  }
  const kept: { rep: SplatRep; i: number }[] = []
  for (const rep of reps) {
    for (let i = 0; i < rep.n; i++) {
      const c = rep.cov
      const widest = Math.sqrt(Math.max(c[i * 6], c[i * 6 + 3], c[i * 6 + 5]))
      if (2 * widest > cell) { kept.push({ rep, i }); continue }
      const w = rep.mass[i]
      if (!(w > 0)) continue
      const x = rep.pos[i * 3], y = rep.pos[i * 3 + 1], z = rep.pos[i * 3 + 2]
      const cx = Math.min(grid - 1, Math.max(0, Math.floor((x - min[0]) / cell)))
      const cy = Math.min(grid - 1, Math.max(0, Math.floor((y - min[1]) / cell)))
      const cz = Math.min(grid - 1, Math.max(0, Math.floor((z - min[2]) / cell)))
      const key = cx + grid * (cy + grid * cz)
      let s = slots.get(key)
      if (s === undefined) {
        if (used === cap) grow()
        s = used++
        slots.set(key, s)
      }
      W[s] += w
      P[s * 3] += w * x; P[s * 3 + 1] += w * y; P[s * 3 + 2] += w * z
      Q[s * 6] += w * (c[i * 6] + x * x)
      Q[s * 6 + 1] += w * (c[i * 6 + 1] + x * y)
      Q[s * 6 + 2] += w * (c[i * 6 + 2] + x * z)
      Q[s * 6 + 3] += w * (c[i * 6 + 3] + y * y)
      Q[s * 6 + 4] += w * (c[i * 6 + 4] + y * z)
      Q[s * 6 + 5] += w * (c[i * 6 + 5] + z * z)
      for (let k = 0; k < 3; k++) C[s * 3 + k] += w * rep.colour[i * 3 + k]
      for (let k = 0; k < shCount; k++) H[s * shCount + k] += w * rep.sh[i * shCount + k]
    }
  }

  const out = emptyRep(used + kept.length, shCount)
  let n = 0
  const cov = new Float64Array(6)
  for (let s = 0; s < used; s++) {
    const w = W[s]
    if (!(w > 0)) continue
    const x = P[s * 3] / w, y = P[s * 3 + 1] / w, z = P[s * 3 + 2] / w
    cov[0] = Q[s * 6] / w - x * x + FLOOR_VARIANCE
    cov[1] = Q[s * 6 + 1] / w - x * y
    cov[2] = Q[s * 6 + 2] / w - x * z
    cov[3] = Q[s * 6 + 3] / w - y * y + FLOOR_VARIANCE
    cov[4] = Q[s * 6 + 4] / w - y * z
    cov[5] = Q[s * 6 + 5] / w - z * z + FLOOR_VARIANCE
    // Rounding can leave a sliver below zero on a flat cell.
    for (const k of [0, 3, 5]) if (cov[k] < FLOOR_VARIANCE) cov[k] = FLOOR_VARIANCE
    // As it will be drawn: widened, so as faint as its mass spread over that.
    const opacity = Math.min(1, w / Math.max(splatArea(cov) * MERGED_SPREAD ** 2, 1e-12))
    if (opacity < LEAST_OPACITY) continue
    out.pos[n * 3] = x; out.pos[n * 3 + 1] = y; out.pos[n * 3 + 2] = z
    out.opacity[n] = opacity
    out.mass[n] = w
    out.merged[n] = 1
    for (let k = 0; k < 6; k++) out.cov[n * 6 + k] = cov[k]
    for (let k = 0; k < 3; k++) out.colour[n * 3 + k] = C[s * 3 + k] / w
    for (let k = 0; k < shCount; k++) out.sh[n * shCount + k] = H[s * shCount + k] / w
    n++
  }
  for (const { rep, i } of kept) {
    out.pos.set(rep.pos.subarray(i * 3, i * 3 + 3), n * 3)
    out.opacity[n] = rep.opacity[i]
    out.mass[n] = rep.mass[i]
    out.merged[n] = rep.merged[i]
    out.cov.set(rep.cov.subarray(i * 6, i * 6 + 6), n * 6)
    out.colour.set(rep.colour.subarray(i * 3, i * 3 + 3), n * 3)
    if (shCount) out.sh.set(rep.sh.subarray(i * shCount, i * shCount + shCount), n * shCount)
    n++
  }
  out.n = n
  return out
}

/** Splat `i`'s covariance as it is drawn: a merged one widened (MERGED_SPREAD), one of the capture's own as it is. */
export function drawnCovariance(rep: SplatRep, i: number, out: number[] = []): number[] {
  const k = rep.merged[i] ? MERGED_SPREAD ** 2 : 1
  for (let e = 0; e < 6; e++) out[e] = rep.cov[i * 6 + e] * k
  return out
}

const DIAGONAL = [0, 3, 5]

/** What a node's splats cover as drawn: their centres, three standard deviations out along each axis. Six numbers. */
export function repBounds(rep: SplatRep): number[] {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
  for (let i = 0; i < rep.n; i++) {
    const k = rep.merged[i] ? MERGED_SPREAD ** 2 : 1
    for (let a = 0; a < 3; a++) {
      const r = 3 * Math.sqrt(Math.max(0, rep.cov[i * 6 + DIAGONAL[a]] * k))
      const p = rep.pos[i * 3 + a]
      if (p - r < b[a]) b[a] = p - r
      if (p + r > b[3 + a]) b[3 + a] = p + r
    }
  }
  if (!(b[0] <= b[3])) return [0, 0, 0, 0, 0, 0]
  return b
}
