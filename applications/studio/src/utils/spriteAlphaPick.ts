import { mat4 } from 'gl-matrix'
import type { Camera, SpriteNode } from 'cleo'
import { textureImage } from './textureReady'

// A click on a sprite picks it only where its image is drawn: a character's empty corners, the gaps round a tree, let
// the click through to what is behind (Raycaster picks a sprite by its quad's box). The image's pixels are read once
// per texture into an editor-only cache. Whatever cannot be read (an image still decoding, one too big to keep) counts
// as drawn, so a sprite is never harder to pick than it was.

/** Texels at or below this alpha (0-255) are empty. */
export const PICK_ALPHA_CUTOFF = 24
/** Images past this many pixels are not kept for picking (a 4096 x 4096 atlas would hold 64 MB). */
const MAX_PICK_PIXELS = 4096 * 2048

/**
 * Where a ray meets a sprite's quad, in the quad's own units ((-0.5, -0.5) to (0.5, 0.5) across it), from the
 * inverse of the matrix it draws with; null when the ray runs along it, or the point is off the quad.
 */
export function quadLocalHit(inverseQuad: ArrayLike<number>, origin: ArrayLike<number>, direction: ArrayLike<number>): [number, number] | null {
  const m = inverseQuad
  const ox = m[0] * origin[0] + m[4] * origin[1] + m[8] * origin[2] + m[12]
  const oy = m[1] * origin[0] + m[5] * origin[1] + m[9] * origin[2] + m[13]
  const oz = m[2] * origin[0] + m[6] * origin[1] + m[10] * origin[2] + m[14]
  const dx = m[0] * direction[0] + m[4] * direction[1] + m[8] * direction[2]
  const dy = m[1] * direction[0] + m[5] * direction[1] + m[9] * direction[2]
  const dz = m[2] * direction[0] + m[6] * direction[1] + m[10] * direction[2]
  if (Math.abs(dz) < 1e-12) return null
  const t = -oz / dz
  const x = ox + t * dx, y = oy + t * dy
  return Math.abs(x) <= 0.5 && Math.abs(y) <= 0.5 ? [x, y] : null
}

/**
 * The image pixel (column, row from the top-left) a point of the quad (`local`, from quadLocalHit) shows, for a tile
 * at `uv` ([left, bottom, right, top], V up as Tileset.uvOf gives it) of a `width` x `height` image, mirrored as the
 * sprite is.
 */
export function quadTexel(uv: ArrayLike<number>, local: readonly [number, number], flipX: boolean, flipY: boolean,
                          width: number, height: number): [number, number] {
  const s = flipX ? 0.5 - local[0] : local[0] + 0.5
  const t = flipY ? 0.5 - local[1] : local[1] + 0.5
  const u = uv[0] + s * (uv[2] - uv[0])
  const v = uv[1] + t * (uv[3] - uv[1])
  const col = Math.min(width - 1, Math.max(0, Math.floor(u * width)))
  const row = Math.min(height - 1, Math.max(0, Math.floor((1 - v) * height)))
  return [col, row]
}

const alphaCache = new WeakMap<HTMLImageElement, Uint8ClampedArray | null>()

/** The alpha channel of `image`, row-major from the top-left; null when it cannot be read. */
function alphaOf(image: HTMLImageElement): Uint8ClampedArray | null {
  if (alphaCache.has(image)) return alphaCache.get(image)!
  let alpha: Uint8ClampedArray | null = null
  const w = image.naturalWidth, h = image.naturalHeight
  if (w > 0 && h > 0 && w * h <= MAX_PICK_PIXELS) {
    try {
      const canvas = document.createElement('canvas')
      canvas.width = w; canvas.height = h
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      if (ctx) {
        ctx.drawImage(image, 0, 0)
        const rgba = ctx.getImageData(0, 0, w, h).data
        alpha = new Uint8ClampedArray(w * h)
        for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3]
      }
    } catch { alpha = null } // a tainted canvas: count every texel as drawn
  }
  alphaCache.set(image, alpha)
  return alpha
}

const _quad = mat4.create()
const _inverse = mat4.create()
const _uv = new Float32Array(4)

/**
 * Whether the ray (`origin` along `direction`) meets `node` where its image is drawn, as `camera` draws it. True too
 * whenever that cannot be told: a parallax layer (its image repeats), a viewport icon, an image not yet readable.
 */
export function spriteDrawnAt(node: SpriteNode, origin: ArrayLike<number>, direction: ArrayLike<number>, camera: Camera): boolean {
  if (node.editorIcon || node.nodeType === 'parallaxLayer') return true
  const tileset = node.sprite?.tileset
  const image = tileset?.textureId ? textureImage(tileset.textureId) : null
  if (!tileset || !image) return true
  const alpha = alphaOf(image)
  if (!alpha) return true
  node.quadMatrixInto(_quad, camera)
  if (!mat4.invert(_inverse, _quad)) return true
  const local = quadLocalHit(_inverse, origin, direction)
  if (!local) return false
  node.uvRectInto(_uv)
  const [col, row] = quadTexel(_uv, local, node.flipX, node.flipY, image.naturalWidth, image.naturalHeight)
  return alpha[row * image.naturalWidth + col] > PICK_ALPHA_CUTOFF
}

