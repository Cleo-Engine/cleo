// Box select (Ctrl+drag in the viewport): which nodes a screen rectangle takes. Pure, so the test needs no engine: the
// caller gathers what can be picked, each with the point that stands for it, and this projects them.

/** A node the box can take, and the world point that must fall inside the box for it to be taken. */
export interface BoxCandidate { id: string; point: ArrayLike<number> }

/** A rectangle in the view's pixels (from its top-left), corners in any order. */
export interface ScreenBox { x0: number; y0: number; x1: number; y1: number }

/**
 * The ids of the candidates whose point projects inside `box`, in front of the camera. `viewProj` is the camera's
 * projection times its view (column-major), `width` and `height` the view's size in the same pixels as `box`.
 */
export function boxSelectIds(viewProj: ArrayLike<number>, width: number, height: number, box: ScreenBox,
                             candidates: readonly BoxCandidate[]): string[] {
  const left = Math.min(box.x0, box.x1), right = Math.max(box.x0, box.x1)
  const top = Math.min(box.y0, box.y1), bottom = Math.max(box.y0, box.y1)
  const m = viewProj
  const out: string[] = []
  const seen = new Set<string>()
  for (const { id, point: p } of candidates) {
    if (seen.has(id)) continue
    const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15]
    if (w <= 1e-6) continue // behind the camera
    const x = (m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]) / w
    const y = (m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13]) / w
    const sx = (x + 1) / 2 * width
    const sy = (1 - y) / 2 * height
    if (sx >= left && sx <= right && sy >= top && sy <= bottom) { seen.add(id); out.push(id) }
  }
  return out
}
