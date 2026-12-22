import { TextureManager } from 'cleo'
import { buildTextureAsset, toTextureConfig, type TextureAsset } from './textureAssets'

// Render Textures: texture assets with a size and no image, which a camera draws into (the engine's CameraNode.output).
// The library's records are the truth; the live texture is registered from them, and resized as they are edited.

export type RenderTextureAsset = TextureAsset & { source: { kind: 'renderTarget'; width: number; height: number } }

export const RENDER_TEXTURE_MIN = 16
export const RENDER_TEXTURE_MAX = 4096

export function isRenderTexture(asset: TextureAsset | null | undefined): asset is RenderTextureAsset {
  return asset?.source?.kind === 'renderTarget'
}

/** A side as a Render Texture may have it. */
export function renderTextureSide(v: number): number {
  return Math.min(RENDER_TEXTURE_MAX, Math.max(RENDER_TEXTURE_MIN, Math.round(Number.isFinite(v) ? v : 512)))
}

/**
 * A new Render Texture's record. Clamped, so a screen's edge does not take the picture's other side, and with no
 * mipmaps, which would be made again after every picture.
 */
export function buildRenderTextureAsset(id: string, name: string, width = 512, height = 512): TextureAsset {
  return buildTextureAsset(id, name, { kind: 'renderTarget', width: renderTextureSide(width), height: renderTextureSide(height) },
    { wrapU: 'clamp', wrapV: 'clamp', wrapW: 'clamp', mipMap: false, compression: 'none' })
}

/** An id free among `taken`, readable: slots and scripts name a texture by it. */
export function freeTextureId(name: string, taken: (id: string) => boolean): string {
  if (!taken(name)) return name
  for (let n = 2; ; n++) if (!taken(`${name} ${n}`)) return `${name} ${n}`
}

/** Register `asset`'s texture, or give it the size and sampling it has now. Whether anything changed. */
export function registerRenderTexture(asset: RenderTextureAsset): boolean {
  const tm = TextureManager.Instance
  const before = tm.renderTexture(asset.id)
  const same = before && before.width === asset.source.width && before.height === asset.source.height
  tm.addRenderTexture(asset.source.width, asset.source.height, toTextureConfig(asset.settings), asset.id)
  return !same || tm.renderTexture(asset.id) !== before
}

/** Bring the live Render Textures in line with the library's. Whether anything changed. */
export function syncRenderTextures(textures: readonly TextureAsset[]): boolean {
  let changed = false
  for (const asset of textures) if (isRenderTexture(asset) && registerRenderTexture(asset)) changed = true
  return changed
}
