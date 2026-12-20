import { UIPanelNode, UITextNode, type Node, type UINode } from 'cleo'

type V3 = [number, number, number]
type V2 = [number, number]
type Clip = [number, number, number]

/** How a line is drawn: measured, still following the pointer, or a guide beside the measurement. */
export type LineLook = 'line' | 'live' | 'guide'

/** A ruler along a line: its unit (so many a metre) and the least gap between its marks on the screen, in pixels. */
export interface RulerSpec { per: number; gap: number }

/** A line as it came out on the screen: where it starts and ends, its direction, and the side its marks hang on. */
export interface DrawnLine { from: V2; to: V2; dir: V2; side: V2 }

/**
 * The marks a ruler `length` units long takes, at `density` pixels a unit where they lie closest: a mark every
 * `step` (one or five times a power of ten) at least `gap` pixels apart and no more than 25 of them, a longer one
 * every `mid` marks and a longer still every `major`, and a number every `labelEvery` marks (0 for none) where it
 * fits, no more than 10 of them, with `decimals` places. So a short line has a mark every tenth of a metre, a
 * longer one every half metre or metre, a long one every 5 m.
 */
export function rulerSteps(length: number, density: number, gap: number, labelWidth: (step: number) => number) {
  if (!(length > 0) || !(density > 0)) return null
  const need = Math.max(gap / density, length / MAX_TICKS)
  let decade = Math.pow(10, Math.floor(Math.log10(need)))
  let five = false
  if (decade * (1 + 1e-9) < need) { if (5 * decade * (1 + 1e-9) >= need) five = true; else decade *= 10 }
  const step = five ? decade * 5 : decade
  let labelEvery = 0
  for (const every of five ? [1, 2, 10, 20, 100, 200] : [1, 5, 10, 50, 100, 500]) {
    const s = step * every
    if (s * density >= labelWidth(s) + LABEL_PAD && length / s <= MAX_LABELS) { labelEvery = every; break }
  }
  return { step, mid: five ? 1 : 5, major: five ? 2 : 10, labelEvery, decimals: decimalsOf(step * Math.max(1, labelEvery)) }
}

/** The places a ruler's number needs at a step of `step`: none from 1 up, one at 0.5 and 0.1, two at 0.05. */
export function decimalsOf(step: number): number {
  return step >= 1 ? 0 : Math.max(0, Math.ceil(-Math.log10(step) - 1e-9))
}

const MAX_TICKS = 25
const MAX_LABELS = 10
const LABEL_PAD = 10
/** Marks this close to a line's far end (pixels) leave it to the end's point. */
const END_CLEAR = 9
/** The nearest a point may be to the camera and still be drawn: a line crossing it is cut there. */
const NEAR = 1e-3
const TICK_LENGTH = [4, 7, 12]
const TICK_WIDTH = [1.5, 1.5, 2]
const LABEL_FONT_WIDTH = 0.62
const LIVE_OPACITY = 0.8

interface Pool { group: Node | null; style: UINode | null; items: UINode[]; used: number; text: boolean; name: string }

/**
 * A measurement drawn on the screen, over the view: its lines, the ruler marks and numbers along them, its points, an
 * angle's arc and the reading. Each part is a copy of its look under the tool's `Styles` (Line, Guide, Tick, Tick
 * Label, Point, Live Point, Arc), so restyling one there restyles them all; copies are made as a measurement needs them.
 *
 * Drawn once everything has moved in a frame, from the camera the frame is drawn with, so nothing trails the view.
 */
export class MeasureOverlay {
  private pools: Pool[] = []
  private byName = new Map<string, Pool>()
  private m: number[] = new Array(16).fill(0)
  private width = 0
  private height = 0
  private scale = 1
  private ortho = false
  private fov = 50
  private orthoHeight = 1
  private forward: V3 = [0, 0, -1]

  constructor(root: Node, private lineWidth: () => number) {
    const styles = root.find('Styles')
    const pool = (name: string, group: string, text = false) => {
      const p: Pool = { group: root.find(group), style: (styles?.find(name) as UINode | null) ?? null, items: [], used: 0, text, name }
      this.pools.push(p)
      this.byName.set(name, p)
    }
    // Paint order: lines under their marks, marks under the points, numbers on top.
    pool('Guide', 'Lines'); pool('Line', 'Lines'); pool('Arc', 'Arcs'); pool('Tick', 'Ticks')
    pool('Point', 'Points'); pool('Live Point', 'Points'); pool('Tick Label', 'Tick Labels', true)
  }

  /** Start a frame from `scene`'s camera; false (and nothing drawn) without one. */
  begin(scene: { activeCamera?: { camera?: any } | null; uiViewport: { width: number; height: number } } | null, scale: number): boolean {
    for (const p of this.pools) p.used = 0
    const cam = scene?.activeCamera?.camera
    if (!cam || !scene) return false
    const P = cam.projectionMatrix as ArrayLike<number>, V = cam.viewMatrix as ArrayLike<number>
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      let s = 0
      for (let k = 0; k < 4; k++) s += P[k * 4 + r] * V[c * 4 + k]
      this.m[c * 4 + r] = s
    }
    this.scale = scale > 0 ? scale : 1
    this.width = scene.uiViewport.width / this.scale
    this.height = scene.uiViewport.height / this.scale
    this.ortho = cam.type === 'orthographic'
    this.fov = cam.fov
    this.orthoHeight = cam.top - cam.bottom
    this.forward = unit([-V[2], -V[6], -V[10]]) ?? [0, 0, -1]
    return this.width > 0 && this.height > 0
  }

  /** Hide what this frame did not draw. */
  end(): void {
    for (const p of this.pools) for (let i = p.used; i < p.items.length; i++) if (p.items[i].visible) p.items[i].visible = false
  }

  /** Where `p` is on the screen, or null behind the camera. */
  project(p: V3): V2 | null {
    const c = this.clip(p)
    return c[2] < this.near ? null : this.screen(c)
  }

  /** Whether a screen point is on the screen. */
  onScreen(s: V2, margin = 0): boolean {
    return s[0] >= -margin && s[1] >= -margin && s[0] <= this.width + margin && s[1] <= this.height + margin
  }

  /** Screen pixels a metre spans at `p`. */
  pixelsPerMetre(p: V3): number {
    const w = this.clip(p)[2]
    const metres = this.ortho ? this.orthoHeight : 2 * Math.max(w, NEAR) * Math.tan((this.fov * Math.PI) / 360)
    return this.height / Math.max(metres, 1e-9)
  }

  /** Draw the line from `a` to `b`, with a ruler along it when `ruler` is given. Null when none of it shows. */
  line(a: V3, b: V3, look: LineLook, ruler: RulerSpec | null = null): DrawnLine | null {
    const ca = this.clip(a), cb = this.clip(b), near = this.near
    if (ca[2] < near && cb[2] < near) return null
    // Cut where it passes the camera: what is behind it has no place on the screen.
    let t0 = 0, t1 = 1
    if (ca[2] < near) t0 = (near - ca[2]) / (cb[2] - ca[2])
    if (cb[2] < near) t1 = (near - ca[2]) / (cb[2] - ca[2])
    const c0 = lerpClip(ca, cb, t0), c1 = lerpClip(ca, cb, t1)
    const s0 = this.screen(c0), s1 = this.screen(c1)
    const cut = clipToBox(s0, s1, -this.width, -this.height, 2 * this.width, 2 * this.height)
    const dx = s1[0] - s0[0], dy = s1[1] - s0[1], len = Math.hypot(dx, dy)
    if (!cut || len < 1e-6) return null
    const from = lerp2(s0, s1, cut[0]), to = lerp2(s0, s1, cut[1])
    const dir: V2 = [dx / len, dy / len]
    // The marks hang below the line, or right of one that stands up.
    let side: V2 = [-dir[1], dir[0]]
    if (side[0] * 0.6 + side[1] * 0.8 < 0) side = [-side[0], -side[1]]
    this.bar(look === 'guide' ? 'Guide' : 'Line', from, to, look === 'live' ? LIVE_OPACITY : 1)
    if (ruler) {
      // The drawn part's own span of the line: the screen is perspective, the line's length is not.
      const back = (s: number) => this.ortho ? s : (s * c0[2]) / ((1 - s) * c1[2] + s * c0[2])
      this.ticks(a, b, t0 + back(cut[0]) * (t1 - t0), t0 + back(cut[1]) * (t1 - t0), side, ruler, this.project(b))
    }
    return { from, to, dir, side }
  }

  /** A point: placed, or the one following the pointer; `pop` above 1 while it has just been placed. */
  point(p: V3, live: boolean, pop = 1): void {
    const s = this.project(p)
    if (!s || !this.onScreen(s, 20)) return
    const node = this.take(live ? 'Live Point' : 'Point')
    if (!node) return
    const r = 6 + this.lineWidth() / 2
    put(node, s[0] - r, s[1] - r, s[0] + r, s[1] + r, 0, pop)
  }

  /**
   * The arc of the angle at `vertex` between the lines to `a` and `c`, `radius` pixels out. Returns where its reading
   * goes and the way out from the vertex there, or null when it does not show.
   */
  arc(vertex: V3, a: V3, c: V3, radius: number): { at: V2; out: V2 } | null {
    const u = unit(sub(a, vertex)), v = unit(sub(c, vertex))
    if (!u || !v) return null
    const cos = Math.max(-1, Math.min(1, dot(u, v))), phi = Math.acos(cos)
    // The way to turn from u towards v; straight across, any way in the view.
    let w = unit(sub(v, scale3(u, cos)))
    if (!w || phi > Math.PI - 1e-3) w = unit(cross(u, this.forward)) ?? [0, 1, 0]
    const legs = Math.min(norm(sub(a, vertex)), norm(sub(c, vertex)))
    const r = Math.min(radius / Math.max(this.pixelsPerMetre(vertex), 1e-9), legs * 0.45)
    const n = Math.max(4, Math.min(24, Math.round((phi / Math.PI) * 24)))
    const along = (t: number): V3 => add(vertex, scale3(add(scale3(u, Math.cos(t * phi)), scale3(w!, Math.sin(t * phi))), r))
    let prev = this.project(along(0))
    for (let i = 1; i <= n; i++) {
      const next = this.project(along(i / n))
      if (prev && next) this.bar('Arc', prev, next, 1, true)
      prev = next
    }
    const centre = this.project(vertex), mid = this.project(along(0.5))
    if (!centre || !mid) return null
    const out = unit2([mid[0] - centre[0], mid[1] - centre[1]]) ?? [0, -1]
    return { at: mid, out }
  }

  private ticks(a: V3, b: V3, tLo: number, tHi: number, side: V2, ruler: RulerSpec, end: V2 | null): void {
    const metres = norm(sub(b, a)), length = metres * ruler.per
    if (!(length > 0) || tHi <= tLo) return
    const at = (t: number): V3 => add(a, scale3(sub(b, a), t))
    // The marks are spaced for where the line is drawn smallest: one end or the other.
    const density = (t: number, toward: number) => {
      const e = Math.max(1e-6, (tHi - tLo) * 1e-3) * toward
      const p = this.project(at(t)), q = this.project(at(t + e))
      return p && q ? Math.hypot(q[0] - p[0], q[1] - p[1]) / Math.abs(e * length) : Infinity
    }
    const closest = Math.min(density(tLo, 1), density(tHi, -1))
    const lo = tLo * length, hi = tHi * length
    const steps = rulerSteps(hi - lo, closest, ruler.gap, s => this.labelWidth(hi.toFixed(decimalsOf(s))))
    if (!steps) return
    const first = Math.max(1, Math.ceil(lo / steps.step - 1e-6)), last = Math.floor(hi / steps.step + 1e-6)
    const turn = (Math.atan2(-side[0], side[1]) * 180) / Math.PI
    const half = this.lineWidth() / 2
    for (let i = first; i <= last && i - first <= MAX_TICKS * 2; i++) {
      const value = i * steps.step
      if (value >= length - steps.step * 1e-3) break
      const s = this.project(at(value / length))
      if (!s || !this.onScreen(s, 12)) continue
      if (end && Math.hypot(s[0] - end[0], s[1] - end[1]) < END_CLEAR) continue
      const tier = i % steps.major === 0 ? 2 : i % steps.mid === 0 ? 1 : 0
      const tick = this.take('Tick')
      if (!tick) return
      // From the line's middle out past its edge, on its marks' side.
      const w = TICK_WIDTH[tier] / 2, h = TICK_LENGTH[tier] + half
      put(tick, s[0] - w, s[1], s[0] + w, s[1] + h, turn, 1, [0.5, 0])
      if (steps.labelEvery && i % steps.labelEvery === 0) this.tickLabel(s, side, h + 3, value.toFixed(steps.decimals))
    }
  }

  private tickLabel(s: V2, side: V2, out: number, text: string): void {
    const label = this.take('Tick Label') as UITextNode | null
    if (!label) return
    if (label.text !== text) label.text = text
    const w = this.labelWidth(text) + 4, h = label.fontSize + 4
    const reach = out + Math.abs(side[0]) * w / 2 + Math.abs(side[1]) * h / 2
    const x = s[0] + side[0] * reach, y = s[1] + side[1] * reach
    put(label, x - w / 2, y - h / 2, x + w / 2, y + h / 2, 0, 1)
  }

  private labelWidth(text: string): number {
    const font = (this.byName.get('Tick Label')?.style as UITextNode | null)?.fontSize ?? 11
    return text.length * font * LABEL_FONT_WIDTH
  }

  /** A band from `from` to `to`; `joined` runs it on past both ends by half its width, so a chain of them is unbroken. */
  private bar(style: string, from: V2, to: V2, opacity: number, joined = false): void {
    const len = Math.hypot(to[0] - from[0], to[1] - from[1])
    if (len < 0.5) return
    const node = this.take(style)
    if (!node) return
    const h = style === 'Line' ? this.lineWidth() : Math.max(1, this.lineWidth() * 0.6)
    const turn = (Math.atan2(to[1] - from[1], to[0] - from[0]) * 180) / Math.PI
    const over = joined ? h / 2 : 0
    put(node, from[0] - over, from[1] - h / 2, from[0] + len + over, from[1] + h / 2, turn, 1, [over / (len + 2 * over), 0.5])
    const base = this.byName.get(style)?.style?.opacity ?? 1
    if (Math.abs(node.opacity - base * opacity) > 1e-3) node.opacity = base * opacity
  }

  /** The next copy of `style` for this frame: made the first time a measurement needs so many. */
  private take(style: string): UINode | null {
    const pool = this.byName.get(style)
    if (!pool?.group || !pool.style) return null
    let node = pool.items[pool.used]
    if (!node) {
      node = pool.text ? new UITextNode(`${pool.name} ${pool.used + 1}`) : new UIPanelNode(`${pool.name} ${pool.used + 1}`)
      copyLook(pool.style, node)
      node.anchorMin = [0, 0]
      node.anchorMax = [0, 0]
      node.interactive = false
      node.visible = false
      pool.group.addChild(node)
      pool.items.push(node)
    }
    pool.used++
    return node
  }

  private get near(): number { return this.ortho ? -Infinity : NEAR }

  private clip(p: V3): Clip {
    const m = this.m
    return [
      m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
      m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
      m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15],
    ]
  }

  private screen(c: Clip): V2 {
    return [(c[0] / c[2] * 0.5 + 0.5) * this.width, (0.5 - c[1] / c[2] * 0.5) * this.height]
  }
}

/** Lay `node` over the rect, turned `turn` degrees about `pivot` (a fraction of it), at `pop` times its size. */
function put(node: UINode, x0: number, y0: number, x1: number, y1: number, turn: number, pop: number, pivot: V2 = [0.5, 0.5]): void {
  const a = node.offsetMin, b = node.offsetMax
  if (Math.abs(a[0] - x0) > 0.01 || Math.abs(a[1] - y0) > 0.01 || Math.abs(b[0] - x1) > 0.01 || Math.abs(b[1] - y1) > 0.01) {
    node.offsetMin = [x0, y0]
    node.offsetMax = [x1, y1]
  }
  if (Math.abs(node.pivot[0] - pivot[0]) > 1e-4 || Math.abs(node.pivot[1] - pivot[1]) > 1e-4) node.pivot = pivot
  if (Math.abs(node.rotationDeg - turn) > 0.01) node.rotationDeg = turn
  if (Math.abs(node.scale2d[0] - pop) > 1e-3) node.scale2d = [pop, pop]
  if (!node.visible) node.visible = true
}

const LOOK_KEYS = [
  'tint', 'opacity', 'borderRadius', 'borderWidth', 'borderColor', 'cornerRadii', 'gradientColor', 'gradientAngle',
  'shadowColor', 'shadowOffset', 'shadowBlur', 'shadowSpread',
  'fontSize', 'fontFamily', 'fontWeight', 'align', 'vAlign', 'wrap', 'lineHeight', 'letterSpacing',
] as const

/** Give `to` the look of `from`: its colours, corners, border and shadow, and a text's font. */
function copyLook(from: UINode, to: UINode): void {
  const src = from as unknown as Record<string, unknown>, dst = to as unknown as Record<string, unknown>
  for (const key of LOOK_KEYS) {
    if (!(key in src) || !(key in dst)) continue
    const value = src[key]
    dst[key] = Array.isArray(value) ? [...value] : value
  }
}

/** The part of the screen segment from `a` to `b` inside the box, as fractions along it (Liang-Barsky); null if none. */
function clipToBox(a: V2, b: V2, x0: number, y0: number, x1: number, y1: number): [number, number] | null {
  let lo = 0, hi = 1
  const dx = b[0] - a[0], dy = b[1] - a[1]
  for (const [p, q] of [[-dx, a[0] - x0], [dx, x1 - a[0]], [-dy, a[1] - y0], [dy, y1 - a[1]]]) {
    if (Math.abs(p) < 1e-12) { if (q < 0) return null; continue }
    const r = q / p
    if (p < 0) { if (r > hi) return null; if (r > lo) lo = r }
    else { if (r < lo) return null; if (r < hi) hi = r }
  }
  return lo <= hi ? [lo, hi] : null
}

const lerpClip = (a: Clip, b: Clip, t: number): Clip => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
const lerp2 = (a: V2, b: V2, t: number): V2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const scale3 = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s]
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const norm = (a: V3) => Math.hypot(a[0], a[1], a[2])
const unit = (a: V3): V3 | null => { const n = norm(a); return n > 1e-9 ? [a[0] / n, a[1] / n, a[2] / n] : null }
const unit2 = (a: V2): V2 | null => { const n = Math.hypot(a[0], a[1]); return n > 1e-9 ? [a[0] / n, a[1] / n] : null }
