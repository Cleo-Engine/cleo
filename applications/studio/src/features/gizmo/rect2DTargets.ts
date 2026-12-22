import {
  Camera2DNode, CharacterBody2DNode, DrawnShape2DNode, LightOccluder2DNode, MathUtils, NavMeshNode, Room2DNode, Shape2DNode, SpriteNode,
  TriggerNode, type Node,
} from 'cleo'
import type { RectTarget } from '@cleo/app-kit/gizmo/RectGizmo'
import type { PointsTarget } from '@cleo/app-kit/gizmo/PointsGizmo'
import { fromFrame, rect2, rectAround, toFrame, type Rect2 } from '@cleo/app-kit/gizmo/rectGizmoMath'

// The rectangles a node shows grips on in the 2D view, and how a dragged rect becomes the node's own fields: a room's,
// a collider's and a trigger's size (and a trigger's offset), a character body's size on its feet, a Camera 2D's zoom
// (its frame) and dead zone, a sprite's scale (its quad, in Scale mode only). Every one but the sprite's and a shaped
// Collider 2D's or Light Occluder 2D's is world-aligned, as the 2D world is (transformCaps2D): those turn with the node.
// The two share their shapes (Shape2DNode): a circle's grips size its radius; a capsule's its size; a polygon's (in
// Scale mode) stretch its corners, which have grips of their own (polygonPointsTarget, for PointsGizmo).

/** The grips' and outlines' colours: each kind's wireframe colour (editorHelpers). */
export const RECT_COLORS = {
  room: '#73e68c',
  characterBody: '#59e6ff',
  collider: '#ff594d',
  occluder: '#bf8cff',
  trigger: '#ffbf40',
  camera: '#f2d959',
  sprite: '#c4b5fd',
  nav: '#1ad9bf',
  shape: '#fb923c',
} as const

/** The smallest side a dragged size keeps, world units. */
export const MIN_RECT_SIZE = 0.05

export interface Rect2DContext {
  /** The gizmo's mode: a sprite shows its grips in Scale mode, where its size is what is being edited. */
  mode: 'position' | 'rotation' | 'scale'
  /** The scene is a 2D one: a Trigger is a 2D box only there. */
  sceneIs2D: boolean
}

const worldXY = (n: Node): [number, number] => [n.worldPosition[0], n.worldPosition[1]]
const sizeOf = (r: Rect2): [number, number] => [r.max[0] - r.min[0], r.max[1] - r.min[1]]
const centreOf = (r: Rect2): [number, number] => [(r.min[0] + r.max[0]) / 2, (r.min[1] + r.max[1]) / 2]
const fromBounds = (b: readonly number[]): Rect2 => rect2(b[0], b[1], b[2], b[3])

/** Move `node` so its world XY is `xy`, its depth kept, and bring its world transform up to date. */
function placeXY(node: Node, xy: readonly [number, number]): void {
  node.setWorldPosition([xy[0], xy[1], node.worldPosition[2]])
  node.updateTransforms(node.parent ? node.parent.worldTransform : null)
}

/** What the drag changes on `node` (its local position, and `extra`), to put back on Escape. */
function captureWith(node: Node, extra: () => () => void): () => () => void {
  return () => {
    const position: [number, number, number] = [node.position[0], node.position[1], node.position[2]]
    const restoreExtra = extra()
    return () => {
      restoreExtra()
      node.setPosition(position)
      node.updateTransforms(node.parent ? node.parent.worldTransform : null)
    }
  }
}

const pairCopy = (get: () => [number, number], set: (v: [number, number]) => void) => () => {
  const v = get()
  const saved: [number, number] = [v[0], v[1]]
  return () => set([saved[0], saved[1]])
}

/** A room: its rectangle, centred on the node. */
function roomTarget(room: Room2DNode): RectTarget {
  return {
    label: 'Room', color: RECT_COLORS.room,
    rect: () => fromBounds(room.bounds()),
    z: () => room.worldPosition[2],
    capture: captureWith(room, pairCopy(() => room.size, v => { room.size = v })),
    apply: next => { room.size = sizeOf(next); placeXY(room, centreOf(next)) },
    minSize: [MIN_RECT_SIZE, MIN_RECT_SIZE],
  }
}

/** How far a node is turned about Z in the world, radians (the 2D view's turn: no tilt). */
function zAngle(node: Node): number {
  const q = node.worldQuaternion
  return 2 * Math.atan2(q[2], q[3])
}
/** A node's world scale in X and Y, unsigned (a mirrored node's outline is the same size). */
const scaleXY = (node: Node): [number, number] => [Math.abs(node.worldScale[0]) || 1, Math.abs(node.worldScale[1]) || 1]

/** What a shaped node's grips are called and coloured: a Collider 2D's, or a Light Occluder 2D's. */
function shapeLook(node: Shape2DNode): { name: string; color: string } {
  if (node instanceof DrawnShape2DNode) return { name: 'Shape 2D', color: RECT_COLORS.shape }
  return node instanceof LightOccluder2DNode
    ? { name: 'Light Occluder 2D', color: RECT_COLORS.occluder }
    : { name: 'Collider 2D', color: RECT_COLORS.collider }
}

/** A circle Collider 2D (or occluder): the square round it, about its centre, sizing its radius. */
function circleTarget(body: Shape2DNode): RectTarget {
  let startRadius = body.radius
  const look = shapeLook(body)
  return {
    label: `${look.name} circle`, color: look.color,
    rect: () => fromBounds(body.bounds()),
    z: () => body.worldPosition[2],
    capture: () => {
      startRadius = body.radius
      const r = body.radius
      return () => { body.radius = r }
    },
    apply: (next, start) => {
      const w0 = start.max[0] - start.min[0], w1 = next.max[0] - next.min[0]
      if (w0 > 0) body.radius = Math.max(MIN_RECT_SIZE / 2, startRadius * (w1 / w0))
    },
    keepAspect: 'always', centred: true,
    minSize: [MIN_RECT_SIZE, MIN_RECT_SIZE],
  }
}

/** A capsule Collider 2D: its size, in the node's turned frame, the node following the rectangle's centre. */
function capsuleTarget(body: Shape2DNode): RectTarget {
  const angle = () => zAngle(body)
  const look = shapeLook(body)
  return {
    label: body instanceof DrawnShape2DNode ? look.name : `${look.name} capsule`, color: look.color,
    angle,
    rect: () => {
      const [sx, sy] = scaleXY(body)
      const o = toFrame(worldXY(body), angle())
      const hw = body.size[0] * sx / 2, hh = body.size[1] * sy / 2
      return rect2(o[0] - hw, o[1] - hh, o[0] + hw, o[1] + hh)
    },
    z: () => body.worldPosition[2],
    capture: captureWith(body, pairCopy(() => body.size, v => { body.size = v })),
    apply: next => {
      const [sx, sy] = scaleXY(body)
      const [w, h] = sizeOf(next)
      body.size = [w / sx, h / sy]
      placeXY(body, fromFrame(centreOf(next), angle()))
    },
    minSize: [MIN_RECT_SIZE, MIN_RECT_SIZE],
  }
}

/** The box round flat xy pairs: [minX, minY, maxX, maxY]. */
function pointsBox(pts: readonly number[]): [number, number, number, number] {
  const b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity]
  for (let i = 0; i + 1 < pts.length; i += 2) {
    b[0] = Math.min(b[0], pts[i]); b[1] = Math.min(b[1], pts[i + 1])
    b[2] = Math.max(b[2], pts[i]); b[3] = Math.max(b[3], pts[i + 1])
  }
  return b
}

/**
 * A polygon Collider 2D's (or occluder's) corners' box, in the node's turned frame: dragging it stretches the corners (the node stays
 * put). Shown in Scale mode; the corners have their own grips (polygonPointsTarget).
 */
function polygonBoxTarget(body: Shape2DNode): RectTarget {
  const angle = () => zAngle(body)
  let startPoints = [...body.points]
  const look = shapeLook(body)
  return {
    label: `${look.name} polygon`, color: look.color,
    angle,
    rect: () => {
      const [sx, sy] = scaleXY(body)
      const o = toFrame(worldXY(body), angle())
      const b = pointsBox(body.points)
      return rect2(o[0] + b[0] * sx, o[1] + b[1] * sy, o[0] + b[2] * sx, o[1] + b[3] * sy)
    },
    z: () => body.worldPosition[2],
    capture: () => {
      startPoints = [...body.points]
      const saved = [...body.points]
      return () => { body.points = saved }
    },
    apply: (next, start) => {
      const [sx, sy] = scaleXY(body)
      const o = toFrame(worldXY(body), angle())
      const [w0, h0] = sizeOf(start), [w1, h1] = sizeOf(next)
      body.points = startPoints.map((v, i) => {
        const x = i % 2 === 0
        const f = (x ? o[0] + v * sx : o[1] + v * sy)
        const from = x ? start.min[0] : start.min[1], to = x ? next.min[0] : next.min[1]
        const k = x ? (w0 > 0 ? w1 / w0 : 1) : (h0 > 0 ? h1 / h0 : 1)
        return ((to + (f - from) * k) - (x ? o[0] : o[1])) / (x ? sx : sy)
      })
    },
    minSize: [MIN_RECT_SIZE, MIN_RECT_SIZE],
  }
}

/**
 * A polygon Collider 2D's (or occluder's) corners, as PointsGizmo drags them: its `points` carried into the world by the node's
 * transform, and back. Null for any other node.
 */
export function polygonPointsTarget(node: Node | null | undefined): PointsTarget | null {
  if (!(node instanceof Shape2DNode) || node.shape !== 'polygon') return null
  const body = node
  const look = shapeLook(body)
  return {
    label: `${look.name} polygon`, color: look.color,
    points: () => {
      const m = body.worldTransform, p = body.points, out: number[] = []
      for (let i = 0; i + 1 < p.length; i += 2) out.push(m[0] * p[i] + m[4] * p[i + 1] + m[12], m[1] * p[i] + m[5] * p[i + 1] + m[13])
      return out
    },
    setPoints: world => {
      // The node's XY transform undone: [m0 m4; m1 m5] (x, y) + (m12, m13) = world.
      const m = body.worldTransform
      const det = m[0] * m[5] - m[4] * m[1]
      if (Math.abs(det) < 1e-12) return
      const out: number[] = []
      for (let i = 0; i + 1 < world.length; i += 2) {
        const x = world[i] - m[12], y = world[i + 1] - m[13]
        out.push((m[5] * x - m[4] * y) / det, (-m[1] * x + m[0] * y) / det)
      }
      body.points = out
    },
    z: () => body.worldPosition[2],
    capture: () => { const saved = [...body.points]; return () => { body.points = saved } },
    minPoints: 3,
    // A Shape 2D may fold inward.
    folded: () => !(body instanceof DrawnShape2DNode) && body.points.length >= 6 && !MathUtils.isConvexPolygon(body.points),
  }
}

/** A Collider 2D (or occluder): its box, centred on the node. */
function colliderTarget(body: Shape2DNode): RectTarget {
  const look = shapeLook(body)
  return {
    label: look.name, color: look.color,
    rect: () => fromBounds(body.bounds()),
    z: () => body.worldPosition[2],
    capture: captureWith(body, pairCopy(() => body.size, v => { body.size = v })),
    apply: next => { body.size = sizeOf(next); placeXY(body, centreOf(next)) },
    minSize: [MIN_RECT_SIZE, MIN_RECT_SIZE],
  }
}

/** A Character Body 2D: its box, standing on its feet at the node. */
function characterBodyTarget(body: CharacterBody2DNode): RectTarget {
  return {
    label: 'Character Body 2D', color: RECT_COLORS.characterBody,
    rect: () => {
      const [x, y] = worldXY(body)
      return rect2(x - body.size[0] / 2, y, x + body.size[0] / 2, y + body.size[1])
    },
    z: () => body.worldPosition[2],
    capture: captureWith(body, pairCopy(() => body.size, v => { body.size = v })),
    apply: next => { body.size = sizeOf(next); placeXY(body, [centreOf(next)[0], next.min[1]]) },
    minSize: [MIN_RECT_SIZE, MIN_RECT_SIZE],
  }
}

/** A 2D trigger: its box, moved off the node by its offset. The node stays; the offset follows the box. */
function triggerTarget(trigger: TriggerNode): RectTarget {
  return {
    label: 'Trigger', color: RECT_COLORS.trigger,
    rect: () => fromBounds(trigger.bounds()),
    z: () => trigger.worldPosition[2],
    capture: () => {
      const size: [number, number] = [trigger.size[0], trigger.size[1]]
      const offset: [number, number] = [trigger.offset[0], trigger.offset[1]]
      return () => { trigger.size = size; trigger.offset = offset }
    },
    apply: next => {
      const [x, y] = worldXY(trigger)
      const c = centreOf(next)
      trigger.size = sizeOf(next)
      trigger.offset = [c[0] - x, c[1] - y]
    },
    minSize: [MIN_RECT_SIZE, MIN_RECT_SIZE],
  }
}

/** A 2D Nav Mesh's bake box: its width and height, centred on the node (its depth kept). */
function navTarget(nav: NavMeshNode): RectTarget {
  return {
    label: 'Nav Mesh box', color: RECT_COLORS.nav,
    rect: () => fromBounds(nav.bounds2D()),
    z: () => nav.worldPosition[2],
    capture: captureWith(nav, () => {
      const size: [number, number, number] = [nav.size[0], nav.size[1], nav.size[2]]
      return () => { nav.size = size }
    }),
    apply: next => {
      const [w, h] = sizeOf(next)
      nav.size = [w, h, nav.size[2]]
      placeXY(nav, centreOf(next))
    },
    minSize: [MIN_RECT_SIZE, MIN_RECT_SIZE],
  }
}

/** A Camera 2D's frame: what it shows at its zoom, centred on it, on the plane its frame is drawn on (z 0). */
export function cameraFrameRect(cam: Camera2DNode): Rect2 {
  const ppu = Math.max(1e-6, cam.pixelsPerUnit), zoom = Math.max(0.05, cam.zoom)
  const [x, y] = worldXY(cam)
  const w = cam.referenceResolution[0] / ppu / zoom, h = cam.referenceResolution[1] / ppu / zoom
  return rect2(x - w / 2, y - h / 2, x + w / 2, y + h / 2)
}

/** A Camera 2D's two rects: its frame (dragging it zooms) and its dead zone (dashed), both about its centre. */
function cameraTargets(cam: Camera2DNode): RectTarget[] {
  const frame: RectTarget = {
    label: 'Camera 2D view', color: RECT_COLORS.camera,
    rect: () => cameraFrameRect(cam),
    z: () => 0,
    capture: () => { const zoom = cam.zoom; return () => { cam.zoom = zoom } },
    apply: next => {
      const ppu = Math.max(1e-6, cam.pixelsPerUnit)
      const w = Math.max(1e-6, next.max[0] - next.min[0])
      cam.zoom = Math.min(64, Math.max(0.05, cam.referenceResolution[0] / ppu / w))
    },
    keepAspect: 'always', centred: true,
    // Where the view sits when the camera looks ahead of a target running either way.
    ghosts: () => {
      if (!(cam.lookAhead > 0)) return []
      const r = cameraFrameRect(cam), d = cam.lookAhead
      return [rect2(r.min[0] - d, r.min[1], r.max[0] - d, r.max[1]), rect2(r.min[0] + d, r.min[1], r.max[0] + d, r.max[1])]
    },
  }
  const deadZone: RectTarget = {
    label: 'Dead zone', color: RECT_COLORS.camera, dashed: true,
    rect: () => {
      const [x, y] = worldXY(cam)
      return rect2(x - cam.deadzone[0] / 2, y - cam.deadzone[1] / 2, x + cam.deadzone[0] / 2, y + cam.deadzone[1] / 2)
    },
    z: () => 0,
    capture: pairCopy(() => cam.deadzone, v => { cam.deadzone = v }),
    apply: next => { cam.deadzone = sizeOf(next) },
    centred: true,
  }
  return [frame, deadZone]
}

/** How far a sprite's quad is turned about Z: its own turn when it lies in the plane, none when it faces the camera. */
function spriteAngle(sprite: SpriteNode): number {
  if (sprite.constraints !== 'free') return 0
  const q = sprite.worldQuaternion
  return 2 * Math.atan2(q[2], q[3])
}

/** The four corners of a sprite's quad in the world (a camera-facing one as the 2D view, looking down -Z, sees it). */
export function spriteQuadCorners(sprite: SpriteNode): [number, number][] {
  const size = sprite.sprite.quadSize(sprite.currentTile, [1, 1])
  // What is on screen: a playing clip's pivot, else the sprite's own.
  const pivot = sprite.sprite.drawnPivot
  const px = sprite.flipX ? 1 - pivot[0] : pivot[0]
  const py = sprite.flipY ? 1 - pivot[1] : pivot[1]
  const s = sprite.worldScale
  const angle = spriteAngle(sprite)
  const o = worldXY(sprite)
  const out: [number, number][] = []
  for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
    const local: [number, number] = [(u - px) * size[0] * s[0], (v - py) * size[1] * s[1]]
    const w = fromFrame(local, angle)
    out.push([o[0] + w[0], o[1] + w[1]])
  }
  return out
}

/** Whether a sprite lies in the view's plane: no turn about X or Y. */
function spriteInPlane(sprite: SpriteNode): boolean {
  if (sprite.constraints !== 'free') return true
  const q = sprite.worldQuaternion
  return Math.abs(q[0]) < 1e-4 && Math.abs(q[1]) < 1e-4
}

/**
 * A sprite's quad: dragging it scales the node. The corners keep the picture's shape; the edges stretch it. The node's
 * origin keeps its place in the quad (its pivot), so the quad grows from the grip's opposite side.
 */
function spriteTarget(sprite: SpriteNode): RectTarget {
  const angle = () => spriteAngle(sprite)
  return {
    label: 'Sprite', color: RECT_COLORS.sprite,
    angle,
    rect: () => rectAround(spriteQuadCorners(sprite), angle()),
    z: () => sprite.worldPosition[2],
    capture: captureWith(sprite, () => {
      const scale: [number, number, number] = [sprite.scale[0], sprite.scale[1], sprite.scale[2]]
      return () => sprite.setScale(scale)
    }),
    apply: (next, start) => {
      const a = angle()
      const [w0, h0] = sizeOf(start), [w1, h1] = sizeOf(next)
      if (!(w0 > 0) || !(h0 > 0)) return
      // Where the node's origin sits in the quad, as a share of it: the same after the drag.
      const o = toFrame(worldXY(sprite), a)
      const fx = (o[0] - start.min[0]) / w0, fy = (o[1] - start.min[1]) / h0
      const s = sprite.scale
      sprite.setScale([s[0] * (w1 / w0), s[1] * (h1 / h0), s[2]])
      placeXY(sprite, fromFrame([next.min[0] + fx * w1, next.min[1] + fy * h1], a))
    },
    keepAspect: 'corners',
    minSize: [0.01, 0.01],
  }
}

/** The rects `node` shows grips on in the 2D view now; empty for a node with none. */
export function rect2DTargets(node: Node | null | undefined, ctx: Rect2DContext): RectTarget[] {
  if (!node) return []
  if (node instanceof Room2DNode) return [roomTarget(node)]
  if (node instanceof CharacterBody2DNode) return [characterBodyTarget(node)]
  if (node instanceof Shape2DNode) {
    if (node.shape === 'circle') return [circleTarget(node)]
    if (node.shape === 'capsule') return [capsuleTarget(node)]
    if (node.shape === 'polygon') return ctx.mode === 'scale' ? [polygonBoxTarget(node)] : []
    return [colliderTarget(node)]
  }
  if (node instanceof TriggerNode) return ctx.sceneIs2D ? [triggerTarget(node)] : []
  if (node instanceof Camera2DNode) return cameraTargets(node)
  // An unbounded one bakes the whole level: no box to grab.
  if (node instanceof NavMeshNode) return node.space === '2D' && node.bounded ? [navTarget(node)] : []
  if (node instanceof SpriteNode) return ctx.mode === 'scale' && spriteInPlane(node) ? [spriteTarget(node)] : []
  return []
}

/** The world rect a node stands for in the 2D view, for other rects' guides; null for a node that has none. */
export function rect2DOf(node: Node, sceneIs2D: boolean): Rect2 | null {
  if (node instanceof Room2DNode) return fromBounds(node.bounds())
  if (node instanceof CharacterBody2DNode) {
    const [x, y] = worldXY(node)
    return rect2(x - node.size[0] / 2, y, x + node.size[0] / 2, y + node.size[1])
  }
  if (node instanceof Shape2DNode) return fromBounds(node.bounds())
  if (node instanceof TriggerNode) return sceneIs2D ? fromBounds(node.bounds()) : null
  if (node instanceof SpriteNode) return node.tileset && spriteInPlane(node) ? rectAround(spriteQuadCorners(node)) : null
  return null
}

/** Most rects a drag gathers guides from: past it, a scene of thousands of sprites would cost a beat per drag. */
export const MAX_GUIDE_RECTS = 4000

/**
 * The rects a drag on `node` may line up with: every other node's in the scene (rooms, bodies, triggers, sprites), not
 * the node's own nor those under it, which move with it.
 */
export function guideRects(root: Node, node: Node, sceneIs2D: boolean): Rect2[] {
  const out: Rect2[] = []
  const walk = (n: Node) => {
    if (out.length >= MAX_GUIDE_RECTS || n === node || n.name.startsWith('__editor__')) return
    const r = rect2DOf(n, sceneIs2D)
    if (r && Number.isFinite(r.min[0]) && Number.isFinite(r.max[1])) out.push(r)
    for (const c of n.children) walk(c)
  }
  walk(root)
  return out
}
