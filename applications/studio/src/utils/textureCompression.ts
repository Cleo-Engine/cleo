import type { TextureSettings } from './textureAssets'

// How a published application ships each texture: as a KTX2 file encoded with Basis Universal, which the player
// transcodes to the GPU's own block format (engine src/graphics/ktx2), or as the image Studio keeps. Studio itself
// always works on the original image; this only decides what publishing makes of it.
//
//   etc1s  small to download (about 0.5-1.5 bits a texel), softer: background colour, foliage, decals.
//   uastc  faithful (about 6-10 bits a texel to download): normal and data maps, hero colour. Transcodes to ASTC losslessly and
//          to BC7 within about a decibel.
//   none   the image as it is: what needs exact pixels (pixel art, float data), and tiny images that would gain nothing.
//
// On the GPU both are block-compressed: 4 or 8 bits a texel against RGBA8's 32, a quarter to an eighth of the memory.

/** What a texture is for, from the material slots it is bound to (see {@link textureRole}). */
export type TextureRole = 'color' | 'normal' | 'data'

/** What publishing makes of a texture once `auto` is decided. */
export type ResolvedCompression = 'etc1s' | 'uastc' | 'none'

/** Below this on its shorter side, a texture ships as its image: blocks would save a few hundred bytes. */
export const MIN_COMPRESSED_SIZE = 16

/** Material slots whose textures are read as data. A normal map is its own role: it gets the faithful mode. */
const DATA_SLOTS = new Set(['metallicMap', 'roughnessMap', 'occlusionMap', 'metallicRoughnessTexture', 'displacementMap',
  'heightMap', 'maskMap', 'opacityMap', 'specularMap', 'aoMap'])
const NORMAL_SLOTS = new Set(['normalMap', 'normalTexture', 'clearcoatNormalMap', 'detailNormalMap'])

/** The role a texture bound to material slot `slot` plays: null for a slot that is not a texture's. */
export function slotRole(slot: string): TextureRole | null {
  if (NORMAL_SLOTS.has(slot)) return 'normal'
  if (DATA_SLOTS.has(slot)) return 'data'
  return /(Texture|Map)$/.test(slot) ? 'color' : null
}

/** The stronger of two roles for one texture: a normal map anywhere wins, then data, then colour. */
export function strongerRole(a: TextureRole | null | undefined, b: TextureRole): TextureRole {
  const rank = { color: 0, data: 1, normal: 2 } as const
  return a && rank[a] >= rank[b] ? a : b
}

/**
 * The role of texture `id` across `materials` (slot name to texture id): a normal map anywhere makes it 'normal', a
 * data slot 'data', else colour. Unbound, the authored colour space decides: Data reads as 'data'.
 */
export function textureRole(id: string, materials: readonly { textures?: Record<string, string> | Map<string, string> }[],
                            colorSpace: 'srgb' | 'linear' = 'srgb'): TextureRole {
  let role: TextureRole | null = null
  for (const m of materials) {
    const entries = m.textures instanceof Map ? [...m.textures.entries()] : Object.entries(m.textures ?? {})
    for (const [slot, bound] of entries) {
      if (bound !== id) continue
      if (NORMAL_SLOTS.has(slot)) return 'normal'
      role = DATA_SLOTS.has(slot) ? 'data' : role ?? 'color'
    }
  }
  return role ?? (colorSpace === 'linear' ? 'data' : 'color')
}

/** What publishing will do with a texture, and the reason, in a phrase. */
export interface CompressionDecision {
  mode: ResolvedCompression
  reason: string
}

/**
 * Decide `settings.compression` for a texture of `width` x `height` used as `role`. An explicit choice stands, except
 * that float precision always ships as is: Basis holds 8-bit colour, and a float texture's values would be clipped.
 */
export function resolveCompression(settings: Pick<TextureSettings, 'compression' | 'precision' | 'magFilter' | 'mipMap'>,
                                   role: TextureRole, width: number, height: number): CompressionDecision {
  if (settings.precision === 'high') return { mode: 'none', reason: 'float precision, which compression would clip to 8 bits' }
  if (settings.compression !== 'auto')
    return { mode: settings.compression, reason: 'chosen' }
  if (settings.magFilter === 'nearest' && !settings.mipMap)
    return { mode: 'none', reason: 'nearest filtering without mipmaps: pixel art needs exact pixels' }
  if (Math.min(width, height) < MIN_COMPRESSED_SIZE)
    return { mode: 'none', reason: `smaller than ${MIN_COMPRESSED_SIZE} px, so there is nothing to gain` }
  if (role === 'normal') return { mode: 'uastc', reason: 'a normal map, whose vectors need the faithful mode' }
  if (role === 'data') return { mode: 'uastc', reason: 'a data map, whose values need the faithful mode' }
  return { mode: 'etc1s', reason: 'a colour map; choose Quality for one seen up close' }
}

/** Bytes of a full mip chain at `bitsPerTexel`, each level rounded up to whole 4x4 blocks when `blocks`. */
function chainBytes(width: number, height: number, bitsPerTexel: number, blocks: boolean): number {
  let total = 0
  let w = Math.max(1, Math.round(width)), h = Math.max(1, Math.round(height))
  for (;;) {
    const area = blocks ? Math.ceil(w / 4) * 4 * Math.ceil(h / 4) * 4 : w * h
    total += area * bitsPerTexel / 8
    if (w === 1 && h === 1) break
    w = Math.max(1, w >> 1); h = Math.max(1, h >> 1)
  }
  return total
}

/** Roughly what a texture costs, as it is in Studio and as publishing will ship it. Downloads are ranges: they depend on the image. */
export interface CompressionEstimate {
  /** GPU bytes as RGBA8 with mips: what every texture costs today. */
  gpuUncompressed: number
  /** GPU bytes once transcoded: the low end where the device takes the 4-bit format, the high end the 8-bit one. */
  gpu: [number, number]
  /** Download bytes of the KTX2, low and high; null for 'none', whose download is the image itself. */
  download: [number, number] | null
}

/** Estimate {@link CompressionEstimate} for `mode` at `width` x `height`, `alpha` when the image has transparency. */
export function estimateCompression(mode: ResolvedCompression, width: number, height: number, alpha: boolean): CompressionEstimate {
  const gpuUncompressed = chainBytes(width, height, 32, false)
  if (mode === 'none') return { gpuUncompressed, gpu: [gpuUncompressed, gpuUncompressed], download: null }
  // ETC1S goes to ETC2 RGB / BC1 (4 bits) when opaque, ETC2 RGBA / BC3 (8) with alpha; UASTC to ASTC 4x4 or BC7 (8),
  // or to ETC2 / BC1 (4) on a device with neither. RGBA8 (32), the last resort, is left out of the range.
  const low = mode === 'etc1s' ? (alpha ? 8 : 4) : 8
  const gpu: [number, number] = [chainBytes(width, height, low, true), chainBytes(width, height, 8, true)]
  // Downloads measured on this release's encoder: ETC1S about 1.2-1.3 bits a texel with mips, UASTC with Zstandard
  // 6-10 (10 for noise, which does not compress).
  const bits: [number, number] = mode === 'etc1s' ? [0.5, 1.5] : [6, 10]
  const download: [number, number] = [chainBytes(width, height, bits[0], false), chainBytes(width, height, bits[1], false)]
  return { gpuUncompressed, gpu, download }
}

/** 1536 -> '1.5 KB', 22020096 -> '21 MB'. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${Math.round(bytes)} B`
  const units = ['KB', 'MB', 'GB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++ }
  return `${value >= 10 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`
}
