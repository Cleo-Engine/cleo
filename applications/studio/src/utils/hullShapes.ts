import { hullFromPositions, type HullQuality, type Node } from 'cleo'
import type { ShapeDescription } from '../features/engineContextTypes'
import { HULL_VERSION, collectHullPositions } from './editorHelpers'

/** The definition a hull gets when nothing asks for another: the highest (Very High, 50 faces). */
export const DEFAULT_HULL_QUALITY: HullQuality = 'veryHigh'

/**
 * A convex-hull collision shape round the meshes under `source`, in `frame`'s local space (the Collider's: shapes are
 * authored in it), or null when there is nothing to hull (fewer than four points, or an empty `sources`).
 *
 * Hull vertices are baked into the descriptor (and so into the scene) rather than rebuilt on load. They come back
 * centred on their own centroid, which becomes the shape's offset. `sources` (hullSources.ts) names the meshes it
 * covers, by their name paths from `source`, and is kept with it so a new Definition rebuilds it from the same ones;
 * absent, it covers every mesh under `source`, ones added later included.
 */
export function buildConvexShape(source: Node, frame: Node, quality: HullQuality, sources?: readonly string[]): ShapeDescription | null {
  if (sources && sources.length === 0) return null
  const positions = collectHullPositions(source, frame, sources)
  const hull = positions ? hullFromPositions(positions, quality) : null
  if (!hull) return null
  return {
    type: 'convex', quality, vertices: hull.vertices, faces: hull.faces, offset: hull.center, rotation: [0, 0, 0], v: HULL_VERSION,
    ...(sources ? { sources: [...sources] } : {}),
  } as ShapeDescription
}
