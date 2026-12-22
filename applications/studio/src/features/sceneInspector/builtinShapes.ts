import { Geometry } from 'cleo'

// The shapes the engine makes itself: what the Add catalog's Primitive and Complex Geometries are, as one table the
// catalog builds them from and `builtinShapeOf` recognises them by.

/** One built-in shape: its geometry, made anew, and whether it is flat (then it draws on both sides). */
interface BuiltinShape { geometry: () => Geometry; flat?: boolean }

const SHAPES = {
  cube: { geometry: () => Geometry.Cube() },
  roundedCube: { geometry: () => Geometry.RoundedCube(1, 1, 1, 0.1, 4) },
  sphere: { geometry: () => Geometry.Sphere() },
  geodesicSphere: { geometry: () => Geometry.Icosphere(3, 0.5) },
  hemisphere: { geometry: () => Geometry.Hemisphere(32, 0.5) },
  capsule: { geometry: () => Geometry.Capsule(24, 0.25, 0.5) },
  cylinder: { geometry: () => Geometry.Cylinder(16) },
  cone: { geometry: () => Geometry.Cone(24, 0.5, 1) },
  frustum: { geometry: () => Geometry.Frustum(24, 0.25, 0.5, 1) },
  torus: { geometry: () => Geometry.Torus(32, 16, 0.35, 0.15) },
  pyramid: { geometry: () => Geometry.Pyramid(1, 1) },
  triangularPrism: { geometry: () => Geometry.Prism(3, 1 / Math.sqrt(3), 1) },
  hexagonalPrism: { geometry: () => Geometry.Prism(6, 0.5, 1) },
  tetrahedron: { geometry: () => Geometry.Tetrahedron(0.5) },
  octahedron: { geometry: () => Geometry.Octahedron(0.5) },
  dodecahedron: { geometry: () => Geometry.Dodecahedron(0.5) },
  icosahedron: { geometry: () => Geometry.Icosahedron(0.5) },
  quad: { geometry: () => Geometry.Quad(), flat: true },
  circle: { geometry: () => Geometry.Circle(1, 32), flat: true },
  ring: { geometry: () => Geometry.Ring(1, 0.5, 32), flat: true },
  triangle: { geometry: () => Geometry.Triangle(), flat: true },
  ramp: { geometry: () => Geometry.Ramp(1, 1, 1) },
  cornerRamp: { geometry: () => Geometry.CornerRamp(1, 1, 1) },
  stairs: { geometry: () => Geometry.Stairs(8, 1, 1, 1) },
  spiralStairs: { geometry: () => Geometry.SpiralStairs(12, 0.12, 0.5, 1) },
  quarterPipe: { geometry: () => Geometry.QuarterPipe(16, 1, 0.8, 0.2) },
  arch: { geometry: () => Geometry.Arch(24, 0.5, 0.15, 0.3) },
  doorway: { geometry: () => Geometry.Wall(1, 1, 0.1, { width: 0.4, height: 0.8, bottom: 0 }) },
  windowWall: { geometry: () => Geometry.Wall(1, 1, 0.1, { width: 0.5, height: 0.4, bottom: 0.35 }) },
  curvedWall: { geometry: () => Geometry.CurvedWall(16, 1, 0.1, 1) },
  column: { geometry: () => Geometry.Column(16, 0.15, 1, 0.1, 0.4) },
  hollowBox: { geometry: () => Geometry.HollowBox(1, 1, 1, 0.1) },
  tube: { geometry: () => Geometry.Tube(32, 0.5, 0.35, 1) },
  pipeBend: { geometry: () => Geometry.PipeBend(16, 16, 0.5, 0.15) },
  ladder: { geometry: () => Geometry.Ladder(6, 0.5, 1, 0.05, 0.05) },
  railing: { geometry: () => Geometry.Railing(3, 1, 1, 0.06, 0.06) },
  spring: { geometry: () => Geometry.Spring(4, 0.35, 0.05, 1) },
  torusKnot: { geometry: () => Geometry.TorusKnot(128, 12, 0.35, 0.08) },
  gear: { geometry: () => Geometry.Gear(12, 0.5, 0.4, 0.2, 0.1) },
  star: { geometry: () => Geometry.Star(5, 0.5, 0.2, 0.2) },
} satisfies Record<string, BuiltinShape>

export type BuiltinShapeId = keyof typeof SHAPES
export const BUILTIN_SHAPES: Record<BuiltinShapeId, BuiltinShape> = SHAPES

/** How far apart two corners may be and still be the same one: saved positions are 32-bit floats. */
const SAME = 1e-4

/** Each shape's own triangles, made the first time a geometry with as many is asked about. */
let byTriangles: Map<number, { id: BuiltinShapeId; geometry: Geometry }[]> | null = null
const known = new WeakMap<Geometry, BuiltinShapeId | null>()

/** Whether two geometries draw the same triangles, corner for corner, however each shares its vertices. */
function sameTriangles(a: Geometry, b: Geometry): boolean {
  const ai = a.indices, bi = b.indices, ap = a.positions, bp = b.positions
  if (ai.length !== bi.length) return false
  for (let i = 0; i < ai.length; i++)
    for (let c = 0; c < 3; c++)
      if (!(Math.abs(ap[ai[i] * 3 + c] - bp[bi[i] * 3 + c]) <= SAME)) return false
  return true
}

/**
 * Which built-in shape `geometry` is, or null for a mesh of its own (imported, made in the Creator). Asked of the
 * triangles, so a shape in a project saved before is known too, and one whose vertices a lightmap split still is.
 */
export function builtinShapeOf(geometry: Geometry): BuiltinShapeId | null {
  const found = known.get(geometry)
  if (found !== undefined) return found
  if (!byTriangles) {
    byTriangles = new Map()
    for (const id of Object.keys(BUILTIN_SHAPES) as BuiltinShapeId[]) {
      const shape = BUILTIN_SHAPES[id].geometry()
      const count = shape.indices.length
      byTriangles.set(count, [...(byTriangles.get(count) ?? []), { id, geometry: shape }])
    }
  }
  const id = byTriangles.get(geometry.indices.length)?.find(s => sameTriangles(s.geometry, geometry))?.id ?? null
  known.set(geometry, id)
  return id
}
