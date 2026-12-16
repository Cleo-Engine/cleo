import { SpriteEffectNode, cloneSpriteEffect, defaultSpriteEffect, parseSpriteEffect, spriteEffectTextureIds } from 'cleo'
import type { PrefabStamp } from '../features/prefabs/manifest'
import type { Scene, SpriteEffectDef } from 'cleo'
import { cryptoRandomId } from './ids'

/**
 * A SPRITE EFFECT asset (`.spritefx`): one baked flipbook played in place, a fire, a smoke plume, a blood spray,
 * usually linked from the FX Creator. The definition is the engine's `SpriteEffectDef`; this record gives it an id
 * and a name for the library, the explorer and the nodes that play it.
 *
 * ## Embedded, not referenced
 *
 * As a particle system's: `SpriteEffectNode.effect` is the runtime copy and `spriteEffectId` says where it came
 * from, so a published application plays it with no library. {@link reembedSpriteEffects} carries an edit out to the
 * nodes.
 *
 * ## The Creator's defaults
 *
 * An effect the Creator links keeps `creatorDefaults`: the look values its last sync wrote. A re-bake changes a
 * field only while it still equals that default, so what the user changed in Studio stays theirs.
 */
export interface SpriteEffectAsset {
  id: string
  name: string
  effect: SpriteEffectDef
  thumbnail?: string
  /** The values the Creator's last sync set, by field (see the header). */
  creatorDefaults?: Partial<Record<keyof SpriteEffectDef, unknown>>
  /** The prefab that installed it, if one did. */
  prefab?: PrefabStamp
}

/** The drag MIME a sprite effect is dragged from the explorer under. */
export const SPRITE_EFFECT_DRAG_MIME = 'text/cleo-sprite-effect'

/** The editor-owned node a Sprite Effect tab plays its working copy through. */
export const SPRITE_EFFECT_PREVIEW_NODE_NAME = '__sprite_effect_preview'

export function buildSpriteEffectAsset(name = 'New Sprite Effect', effect?: SpriteEffectDef): SpriteEffectAsset {
  return { id: cryptoRandomId(), name, effect: effect ? cloneSpriteEffect(effect) : defaultSpriteEffect() }
}

/** A stored asset's effect read back through the engine's tolerant parser, sharing nothing with the library. */
export function toRuntimeEffect(asset: SpriteEffectAsset): SpriteEffectDef {
  return parseSpriteEffect(JSON.parse(JSON.stringify(asset.effect ?? {})))
}

/** The textures an effect draws, for references, bundles and publishing. */
export function spriteEffectAssetTextureIds(asset: SpriteEffectAsset): string[] {
  return spriteEffectTextureIds(toRuntimeEffect(asset))
}

function effectNodesOf(scene: Scene | null | undefined): SpriteEffectNode[] {
  if (!scene) return []
  return Array.from(scene.particleSystems ?? []).filter((n): n is SpriteEffectNode => n instanceof SpriteEffectNode)
}

/** Push the library into every sprite effect node of a live scene; returns how many changed. */
export function reembedSpriteEffects(scene: Scene | null | undefined, assets: readonly SpriteEffectAsset[]): number {
  let count = 0
  for (const node of effectNodesOf(scene)) {
    const id = node.spriteEffectId
    if (!id) continue
    const asset = assets.find(a => a.id === id)
    if (!asset) continue
    const next = toRuntimeEffect(asset)
    if (JSON.stringify(node.effect) === JSON.stringify(next)) continue
    node.setEffect(next)
    count++
  }
  return count
}

/** Clear every link to a deleted asset; the nodes keep playing their copy. */
export function detachSpriteEffect(scene: Scene | null | undefined, id: string): boolean {
  let changed = false
  for (const node of effectNodesOf(scene)) {
    if (node.spriteEffectId !== id) continue
    node.spriteEffectId = null
    changed = true
  }
  return changed
}

/** Sprite effect asset ids a live scene's nodes link. */
export function spriteEffectIdsInScene(scene: Scene | null | undefined): Set<string> {
  const ids = new Set<string>()
  for (const node of effectNodesOf(scene)) if (node.spriteEffectId) ids.add(node.spriteEffectId)
  return ids
}

/** Tolerant reader for a stored record (an old file, a bundle, a hand edit). */
export function parseSpriteEffectAsset(raw: any): SpriteEffectAsset | null {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id) return null
  return {
    id: raw.id,
    name: typeof raw.name === 'string' && raw.name ? raw.name : 'Sprite Effect',
    effect: parseSpriteEffect(raw.effect),
    ...(typeof raw.thumbnail === 'string' && raw.thumbnail ? { thumbnail: raw.thumbnail } : {}),
    ...(raw.creatorDefaults && typeof raw.creatorDefaults === 'object' ? { creatorDefaults: raw.creatorDefaults } : {}),
    ...(raw.prefab && typeof raw.prefab === 'object' ? { prefab: raw.prefab as PrefabStamp } : {}),
  }
}
