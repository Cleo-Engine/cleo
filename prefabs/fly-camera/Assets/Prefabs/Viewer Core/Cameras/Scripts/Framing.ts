import type { Node } from 'cleo'

/** A box in the world: its two corners. */
export interface Bounds { min: [number, number, number]; max: [number, number, number] }

/** The node types that draw something a view can be fitted to. A plain node, a light or a camera draws nothing. */
const DRAWN = new Set([
  'model', 'instancedModel', 'sprite', 'animatedSprite', 'landscape', 'tilemap', 'decal',
  'elementModel', 'pointCloud', 'splats', 'cloth',
])

/** Whether `node` draws something a view can frame (a mesh, a sprite, a scan), whatever it holds under it. */
export function drawsSomething(node: Node): boolean {
  return DRAWN.has(node.nodeType) && !node.name.startsWith('__')
}

/**
 * The box round what `roots` draw, each with everything under it: models, sprites, scans and the rest, not the empty
 * nodes that group them (a plain node's own box is a unit cube where it stands, which would pad a view with nothing).
 * A hidden branch is left out. Null when nothing in them draws.
 */
export function drawnBounds(roots: Iterable<Node>): Bounds | null {
  const min: [number, number, number] = [Infinity, Infinity, Infinity]
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  let found = false
  const walk = (node: Node) => {
    if (!node.visible) return
    if (drawsSomething(node)) {
      const box = node.getBoundingBox()
      if (box && Number.isFinite(box.min[0]) && Number.isFinite(box.max[0])) {
        for (let i = 0; i < 3; i++) {
          if (box.min[i] < min[i]) min[i] = box.min[i]
          if (box.max[i] > max[i]) max[i] = box.max[i]
        }
        found = true
      }
    }
    for (const child of node.children) walk(child)
  }
  for (const root of roots) walk(root)
  return found ? { min, max } : null
}

/** The middle of a box and the radius of the ball round it. */
export function sphereOf(bounds: Bounds): { center: [number, number, number]; radius: number } {
  const center: [number, number, number] = [
    (bounds.min[0] + bounds.max[0]) / 2, (bounds.min[1] + bounds.max[1]) / 2, (bounds.min[2] + bounds.max[2]) / 2,
  ]
  const radius = Math.hypot(bounds.max[0] - center[0], bounds.max[1] - center[1], bounds.max[2] - center[2])
  return { center, radius: Math.max(radius, 1e-3) }
}

/**
 * How far from a ball of `radius` a camera must stand to see it whole: with a vertical field of view `fovDegrees` and
 * a view `aspect` (width over height), the narrower of the two angles decides. `padding` above 1 leaves room round it.
 */
export function fitDistance(radius: number, fovDegrees: number, aspect: number, padding = 1.1): number {
  const half = (Math.max(1, Math.min(170, fovDegrees)) * Math.PI) / 360
  const horizontal = Math.atan(Math.tan(half) * (aspect > 0 ? aspect : 1))
  return (radius * padding) / Math.sin(Math.min(half, horizontal))
}
