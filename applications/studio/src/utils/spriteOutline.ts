import { mat4 } from 'gl-matrix'
import { MathUtils, SpriteNode } from 'cleo'
import type { Node } from 'cleo'
import type { PixelRect, Pixels } from './spriteSheets'
import { tileShapeFromAlpha } from './tileShapes'

// A Collider 2D's polygon read from a sprite: the hull of the opaque pixels of the tile it shows, cut to a few
// corners on its pixel grid (tileShapeFromAlpha, as a tile's "From alpha"), placed where the quad draws them (its
// size, pivot and mirroring) and carried into the collider's own frame, so it fits however the two are parented,
// moved, turned or scaled. Documented in docs/studio/tilemap-2d.md (Collider 2D).

/** The most corners a collider read from a sprite gets: a rounded rock, still few enough to drag by hand. */
export const SPRITE_OUTLINE_MAX_POINTS = 10

/** The image pixels a uv rect ([left, bottom, right, top], V up, as Tileset.uvOf gives it) covers in a `width` x `height` image. */
export function uvPixelRect(uv: ArrayLike<number>, width: number, height: number): PixelRect {
  const x = Math.round(uv[0] * width), y = Math.round((1 - uv[3]) * height)
  return [x, y, Math.max(1, Math.round(uv[2] * width) - x), Math.max(1, Math.round((1 - uv[1]) * height) - y)]
}

export interface SpriteQuad {
  /** The quad's size in the sprite node's units, before its scale (Sprite.quadSize). */
  size: readonly [number, number]
  /** The point of the image at the node's origin, 0..1 from the bottom-left. */
  pivot: readonly [number, number]
  flipX: boolean
  flipY: boolean
}

/**
 * Points of a tile's square (0..1 from its bottom-left) where the sprite node draws them, in its own units: the quad
 * is `size` big with the pivot on the origin, the picture mirrored about the pivot as the sprite is.
 */
export function tileToSpriteLocal(points: readonly number[], quad: SpriteQuad): number[] {
  const [w, h] = quad.size, [px, py] = quad.pivot
  const out = new Array<number>(points.length)
  for (let i = 0; i + 1 < points.length; i += 2) {
    out[i] = (quad.flipX ? px - points[i] : points[i] - px) * w
    out[i + 1] = (quad.flipY ? py - points[i + 1] : points[i + 1] - py) * h
  }
  return out
}

const _toCollider = mat4.create()
const _between = mat4.create()

/**
 * Points in one node's frame (`fromWorld`, its world matrix) in another's (`toWorld`), as a counter-clockwise hull;
 * null when `toWorld` cannot be inverted (a collider scaled to nothing).
 */
export function outlineIntoNode(points: readonly number[], fromWorld: ArrayLike<number>, toWorld: ArrayLike<number>): number[] | null {
  if (!mat4.invert(_toCollider, toWorld as mat4)) return null
  const m = mat4.multiply(_between, _toCollider, fromWorld as mat4)
  const pairs: [number, number][] = []
  for (let i = 0; i + 1 < points.length; i += 2) {
    const x = points[i], y = points[i + 1]
    pairs.push([m[0] * x + m[4] * y + m[12], m[1] * x + m[5] * y + m[13]])
  }
  const hull = MathUtils.convexHull2D(pairs)
  return hull.length >= 3 ? hull.flat().map(v => Math.round(v * 1e4) / 1e4 || 0) : null
}

/**
 * A collider's polygon around the opaque pixels of `rect` in `pixels`, drawn by a sprite as `quad` with world matrix
 * `spriteWorld`, in the collider's own units (its world matrix `colliderWorld`). Null when the tile is empty.
 */
export function colliderPointsFromSprite(pixels: Pixels, rect: PixelRect, quad: SpriteQuad, spriteWorld: ArrayLike<number>,
                                         colliderWorld: ArrayLike<number>, maxPoints = SPRITE_OUTLINE_MAX_POINTS): number[] | null {
  const tile = tileShapeFromAlpha(pixels, rect, maxPoints)
  if (!tile) return null
  return outlineIntoNode(tileToSpriteLocal(tile, quad), spriteWorld, colliderWorld)
}

/**
 * The sprite a collider takes its outline from: one among its children (a sprite carried by the collider), else its
 * parent (a collider on a sprite), else one beside it. Parallax layers repeat their picture and never count.
 */
export function outlineSpriteFor(collider: Node): SpriteNode | null {
  const isSprite = (n: Node | null | undefined): n is SpriteNode =>
    n instanceof SpriteNode && n.nodeType !== 'parallaxLayer' && !!n.sprite?.tileset
  for (const c of collider.children) if (isSprite(c)) return c
  if (isSprite(collider.parent)) return collider.parent
  for (const c of collider.parent?.children ?? []) if (c !== collider && isSprite(c)) return c
  return null
}
