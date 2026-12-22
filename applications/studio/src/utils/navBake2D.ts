import {
  EDGE_DROP, EDGE_DROP_THROUGH, EDGE_FLY, EDGE_JUMP, EDGE_WALK, World2D, bakeNavGraph2D, navAgent2D, navGraph2DSourceHash,
  type CharacterBody2DNode, type NavAgent2D, type NavBakeStats2D, type NavBounds2D, type NavGraph2DData, type NavMeshNode,
  type Scene,
} from 'cleo'

// A Nav Mesh node's 2D bake in Studio (its space set to 2D): the box it bakes over, the agent profile taken from a
// Character Body 2D, the bake itself on the scene's collision world as it stands, whether a bake is stale, and the
// lines the view draws for a baked graph. The bake is the engine's (ai/navGraph2D); this is the editor's side of it.

/** Room left round what a 2D level holds when its box is fitted to it: a unit at the sides, more above for jumps. */
const FIT_PAD = 1
const FIT_PAD_TOP = 3

/** The agent profile a Character Body 2D moves by: its box, how it walks and how high it jumps. */
export function agentFromBody(body: CharacterBody2DNode, maxDrop = 12): NavAgent2D {
  return navAgent2D({
    movement: body.movement, width: body.size[0], height: body.size[1], walkSpeed: body.walkSpeed,
    acceleration: body.acceleration, airControl: body.airControl, jumpHeight: body.jumpHeight,
    jumpTimeToApex: body.jumpTimeToApex, fallGravityMultiplier: body.fallGravityMultiplier,
    maxFallSpeed: body.maxFallSpeed, stepHeight: body.stepHeight, maxDrop, oneWayPlatforms: body.oneWayPlatforms,
  })
}

/** Whether `agent` is the profile `body` moves by (the drop it will take aside, which a body does not say). */
export function agentMatchesBody(agent: NavAgent2D, body: CharacterBody2DNode): boolean {
  const want = agentFromBody(body, agent.maxDrop)
  return (Object.keys(want) as (keyof NavAgent2D)[]).every(k => {
    const a = agent[k], b = want[k]
    return typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 1e-6 : a === b
  })
}

/**
 * The box round everything a 2D level is walked on: its tilemaps' painted cells and its 2D colliders, with room at the
 * sides and above for jumps. Null for a scene with neither.
 */
export function levelBounds2D(scene: Pick<Scene, 'tilemaps' | 'colliders2D'> & Partial<Pick<Scene, 'shapes2D'>>): NavBounds2D | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  const grow = (x0: number, y0: number, x1: number, y1: number) => {
    if (![x0, y0, x1, y1].every(Number.isFinite)) return
    minX = Math.min(minX, x0); minY = Math.min(minY, y0); maxX = Math.max(maxX, x1); maxY = Math.max(maxY, y1)
  }
  for (const map of scene.tilemaps) {
    if (!map.tilemap.bounds()) continue
    const b = map.getBoundingBox()
    grow(b.min[0], b.min[1], b.max[0], b.max[1])
  }
  for (const body of scene.colliders2D) {
    const b = body.bounds()
    grow(b[0], b[1], b[2], b[3])
  }
  // Solid Shape 2Ds too: ground drawn as a shape.
  for (const shape of scene.shapes2D ?? []) {
    if (!shape.enabled) continue
    const b = shape.bounds()
    grow(b[0], b[1], b[2], b[3])
  }
  if (!Number.isFinite(minX)) return null
  return [minX - FIT_PAD, minY - FIT_PAD, maxX + FIT_PAD, maxY + FIT_PAD_TOP]
}

/** What a 2D bake covers: the node's box, or the whole level when the node has none. */
export function bakeBounds2D(scene: Scene, nav: NavMeshNode): NavBounds2D | null {
  return nav.bounded ? nav.bounds2D() : levelBounds2D(scene)
}

/** The scene's 2D collision world as it stands in the editor (its tilemaps and 2D colliders). */
function collisionWorldOf(scene: Scene) {
  scene.root.updateTransforms(null)
  const world = new World2D()
  world.refresh(scene)
  return world.world
}

/** Bake `nav`'s 2D graph from the scene and store it on the node. Null when there is nothing to bake over. */
export function bakeNav2D(scene: Scene, nav: NavMeshNode): NavBakeStats2D | null {
  const bounds = bakeBounds2D(scene, nav)
  if (!bounds) return null
  const world = collisionWorldOf(scene)
  const { data, stats } = bakeNavGraph2D(world, bounds, nav.agent2D)
  nav.setGraph2D(data, navGraph2DSourceHash(world, bounds, nav.agent2D))
  return stats
}

/** Whether `nav`'s 2D bake no longer matches the level or the profile: the tiles, colliders, box or agent changed. */
export function nav2DIsStale(scene: Scene, nav: NavMeshNode): boolean {
  if (!nav.isBaked) return false
  const bounds = bakeBounds2D(scene, nav)
  if (!bounds) return true
  return navGraph2DSourceHash(collisionWorldOf(scene), bounds, nav.agent2D) !== nav.bakedSource2D
}

/** A bake's one-line report. */
export function nav2DReport(stats: NavBakeStats2D, movement: 'walk' | 'fly'): string {
  if (movement === 'fly') return `${stats.freeCells.toLocaleString()} open cells · ${stats.ms.toFixed(0)} ms`
  const e = stats.edges
  const jumps = (e.jump ?? 0), drops = (e.drop ?? 0) + (e.dropThrough ?? 0)
  return `${stats.nodes} points, ${jumps} jumps, ${drops} drops · ${stats.ms.toFixed(0)} ms`
}

// ---------------------------------------------------------------------------------------------------
// The view's lines
// ---------------------------------------------------------------------------------------------------

export interface Lines { positions: [number, number, number][]; indices: number[] }

/** A baked 2D graph as line pairs, by what they stand for: the walks (and each point a tick), the jumps as arcs, the
 *  drops, and a flier's open air as its outline. */
export interface NavGraph2DLines { walk: Lines; jump: Lines; drop: Lines; air: Lines }

/** How tall a point's tick is, world units. */
const TICK = 0.15
/** Segments an arc is drawn with. */
const ARC_STEPS = 10

export function navGraph2DLines(data: NavGraph2DData, z = 0): NavGraph2DLines {
  const out: NavGraph2DLines = {
    walk: { positions: [], indices: [] }, jump: { positions: [], indices: [] },
    drop: { positions: [], indices: [] }, air: { positions: [], indices: [] },
  }
  const seg = (l: Lines, ax: number, ay: number, bx: number, by: number) => {
    l.indices.push(l.positions.length, l.positions.length + 1)
    l.positions.push([ax, ay, z], [bx, by, z])
  }
  const n = data.nodes
  for (let i = 0; i + 1 < n.length; i += 2) seg(out.walk, n[i], n[i + 1], n[i], n[i + 1] + TICK)

  // Each pair once per kind: a walk both ways is one line.
  const seen = new Set<string>()
  for (let e = 0; e < data.kinds.length; e++) {
    const a = data.edges[e * 2], b = data.edges[e * 2 + 1]
    const kind = data.kinds[e]
    const key = `${kind}:${Math.min(a, b)}:${Math.max(a, b)}`
    if (seen.has(key)) continue
    seen.add(key)
    const ax = n[a * 2], ay = n[a * 2 + 1], bx = n[b * 2], by = n[b * 2 + 1]
    if (!Number.isFinite(ax) || !Number.isFinite(bx)) continue
    if (kind === EDGE_WALK) seg(out.walk, ax, ay, bx, by)
    else if (kind === EDGE_JUMP) {
      // An arc over the higher end, as high again as a third of the way across.
      const top = Math.max(ay, by) + Math.max(0.5, Math.abs(bx - ax) / 3)
      let px = ax, py = ay
      for (let s = 1; s <= ARC_STEPS; s++) {
        const t = s / ARC_STEPS
        const x = ax + (bx - ax) * t
        const y = (1 - t) * (1 - t) * ay + 2 * (1 - t) * t * top + t * t * by
        seg(out.jump, px, py, x, y)
        px = x; py = y
      }
    } else if (kind === EDGE_DROP || kind === EDGE_DROP_THROUGH) {
      // Off the ledge, then down.
      seg(out.drop, ax, ay, bx, ay)
      seg(out.drop, bx, ay, bx, by)
    } else if (kind === EDGE_FLY) seg(out.air, ax, ay, bx, by)
  }

  // A flier's grid: the edges between an open cell and a closed one (or the box's side).
  if (data.movement === 'fly' && data.cols > 0 && data.rows > 0) {
    const { cols, rows, cell, free } = data
    const [x0, y0] = data.bounds
    const open = (c: number, r: number) => c >= 0 && r >= 0 && c < cols && r < rows && free[r * cols + c] === 1
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      if (!open(c, r)) continue
      const x = x0 + c * cell, y = y0 + r * cell
      if (!open(c - 1, r)) seg(out.air, x, y, x, y + cell)
      if (!open(c + 1, r)) seg(out.air, x + cell, y, x + cell, y + cell)
      if (!open(c, r - 1)) seg(out.air, x, y, x + cell, y)
      if (!open(c, r + 1)) seg(out.air, x, y + cell, x + cell, y + cell)
    }
  }
  return out
}
