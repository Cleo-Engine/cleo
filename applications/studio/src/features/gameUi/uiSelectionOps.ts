// UI mode's arithmetic over a selection of elements: the group's bounds, align and distribute, the guides a drag snaps
// to (the parent's and the siblings' edges and centres), and the distances an Alt hover measures. Everything is in the
// UI layer's pixels (the screen rects the layout pass writes); turning a move into offsets is the caller's (one
// division by the root's scale). Pure: no DOM, no engine.

export interface Box { x: number; y: number; width: number; height: number }

export type AlignEdge = 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom'

/** The smallest box holding every one, or null for none. */
export function unionBox(boxes: readonly Box[]): Box | null {
  if (!boxes.length) return null
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const b of boxes) {
    x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y)
    x1 = Math.max(x1, b.x + b.width); y1 = Math.max(y1, b.y + b.height)
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}

/**
 * How far each box moves to line up on `edge` of `to`: the group's bounds when several are aligned, the parent's for
 * one alone (the caller decides). A box already there moves 0.
 */
export function planAlign(boxes: readonly Box[], edge: AlignEdge, to: Box): [number, number][] {
  return boxes.map(b => {
    switch (edge) {
      case 'left': return [to.x - b.x, 0]
      case 'centerX': return [to.x + to.width / 2 - (b.x + b.width / 2), 0]
      case 'right': return [to.x + to.width - (b.x + b.width), 0]
      case 'top': return [0, to.y - b.y]
      case 'centerY': return [0, to.y + to.height / 2 - (b.y + b.height / 2)]
      case 'bottom': return [0, to.y + to.height - (b.y + b.height)]
    }
  })
}

/**
 * Equal gaps between the boxes along an axis, the first and the last staying put (the order is the boxes' along it).
 * With fewer than three nothing moves.
 */
export function planDistribute(boxes: readonly Box[], axis: 'x' | 'y'): [number, number][] {
  const out: [number, number][] = boxes.map(() => [0, 0])
  if (boxes.length < 3) return out
  const pos = (b: Box) => axis === 'x' ? b.x : b.y
  const size = (b: Box) => axis === 'x' ? b.width : b.height
  const order = boxes.map((b, i) => i).sort((a, b) => pos(boxes[a]) - pos(boxes[b]))
  const first = boxes[order[0]], last = boxes[order[order.length - 1]]
  const span = pos(last) + size(last) - pos(first)
  const total = order.reduce((s, i) => s + size(boxes[i]), 0)
  const gap = (span - total) / (order.length - 1)
  let at = pos(first)
  for (const i of order) {
    const d = at - pos(boxes[i])
    out[i] = axis === 'x' ? [d, 0] : [0, d]
    at += size(boxes[i]) + gap
  }
  return out
}

/** The lines a dragged box snaps to: each box's two edges and its centre, on each axis. */
export function guidesOf(boxes: readonly Box[]): { x: number[]; y: number[] } {
  const x: number[] = [], y: number[] = []
  for (const b of boxes) {
    x.push(b.x, b.x + b.width / 2, b.x + b.width)
    y.push(b.y, b.y + b.height / 2, b.y + b.height)
  }
  return { x, y }
}

/** The guide a value sits on (within half a pixel), for drawing what a drag snapped to; null when none. */
export function guideAt(value: number, guides: readonly number[]): number | null {
  for (const g of guides) if (Math.abs(g - value) < 0.5) return g
  return null
}

/** The guides a box's edges and centre sit on, after a snapped move: the lines to draw. */
export function touchedGuides(box: Box, guides: { x: readonly number[]; y: readonly number[] }): { x: number[]; y: number[] } {
  const xs = [box.x, box.x + box.width / 2, box.x + box.width].map(v => guideAt(v, guides.x)).filter((v): v is number => v !== null)
  const ys = [box.y, box.y + box.height / 2, box.y + box.height].map(v => guideAt(v, guides.y)).filter((v): v is number => v !== null)
  return { x: [...new Set(xs)], y: [...new Set(ys)] }
}

/** One measured gap: from (x1, y1) to (x2, y2), `length` pixels long. */
export interface Measure { x1: number; y1: number; x2: number; y2: number; length: number }

/**
 * The gaps between box `a` and box `b` an Alt hover shows. When `b` holds `a` (its parent, or a panel around it), the
 * four insets from `a`'s edges to `b`'s; otherwise the gap on each axis where they are apart, drawn from `a`'s side.
 */
export function measureBetween(a: Box, b: Box): Measure[] {
  const ax1 = a.x + a.width, ay1 = a.y + a.height, bx1 = b.x + b.width, by1 = b.y + b.height
  const inside = a.x >= b.x && a.y >= b.y && ax1 <= bx1 && ay1 <= by1
  const cx = a.x + a.width / 2, cy = a.y + a.height / 2
  const out: Measure[] = []
  const add = (x1: number, y1: number, x2: number, y2: number) => {
    const length = Math.round(Math.hypot(x2 - x1, y2 - y1) * 10) / 10
    if (length > 0) out.push({ x1, y1, x2, y2, length })
  }
  if (inside) {
    add(a.x, cy, b.x, cy)
    add(ax1, cy, bx1, cy)
    add(cx, a.y, cx, b.y)
    add(cx, ay1, cx, by1)
    return out
  }
  if (bx1 <= a.x) add(a.x, cy, bx1, cy)
  else if (b.x >= ax1) add(ax1, cy, b.x, cy)
  if (by1 <= a.y) add(cx, a.y, cx, by1)
  else if (b.y >= ay1) add(cx, ay1, cx, b.y)
  return out
}

/** Whether a point is inside a box (its edges included). */
export function boxContains(b: Box, x: number, y: number): boolean {
  return x >= b.x && y >= b.y && x <= b.x + b.width && y <= b.y + b.height
}
