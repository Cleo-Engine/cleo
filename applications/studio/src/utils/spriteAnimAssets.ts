import { AnimatedSpriteNode, cloneSpriteAnimationSet, forEachCondition, parseSpriteAnimationSet } from 'cleo'
import type { Scene, SpriteAnimationSet, Tileset } from 'cleo'
import { cryptoRandomId } from './ids'

/**
 * A character's sprite animations as Studio keeps them: one `.spriteanim` asset each, its clips (frames of a tileset,
 * each with its own time, events and hitboxes) and the state machine that picks among them. An Animated Sprite EMBEDS
 * a copy of the set and records `animationSetId` as the link, as a Dialogue node does its lines: saving the asset
 * re-embeds it into every sprite that links it, in the open scenes at once and in the others when they are next opened.
 *
 * `tilesetId`, `parameters` and `layout` are Studio's own: the player reads only the embedded set.
 */
export interface SpriteAnimAsset {
  id: string
  name: string
  /** The tileset the frames are tiles of. Linking a sprite gives it this tileset too. */
  tilesetId: string | null
  set: SpriteAnimationSet
  /** The application's own machine parameters (a script's `setParam` / `fireTrigger`), beyond what a body feeds. */
  parameters?: SpriteAnimParam[]
  /** Where each state sits on the graph, by state name. */
  layout?: Record<string, [number, number]>
}

/** A machine parameter as the condition editor lists it. */
export interface SpriteAnimParam {
  name: string
  type: 'float' | 'bool' | 'trigger'
}

/** The drag payload a sprite animation carries from the Assets panel onto an Animated Sprite. */
export const SPRITE_ANIM_DRAG_MIME = 'text/cleo-spriteanim'

/**
 * What an Animated Sprite under a Character Body 2D sets on its machine every frame (AnimatedSpriteNode._updateClips).
 * `dashed` is an application's own trigger, but the sprite lowers it every frame as it does the body's.
 */
export const BODY_PARAMS: readonly SpriteAnimParam[] = [
  { name: 'grounded', type: 'bool' },
  { name: 'velocityX', type: 'float' },
  { name: 'velocityY', type: 'float' },
  { name: 'speedX', type: 'float' },
  { name: 'onWall', type: 'bool' },
  { name: 'facing', type: 'float' },
  { name: 'isJumping', type: 'bool' },
  { name: 'jumped', type: 'trigger' },
  { name: 'landed', type: 'trigger' },
  { name: 'dashed', type: 'trigger' },
]

const PARAM_TYPES = new Set(['float', 'bool', 'trigger'])

/** A set with one empty clip: what a new asset starts from. */
export function defaultSpriteAnimationSet(id: string, name: string): SpriteAnimationSet {
  return { id, name, clips: [{ name: 'idle', frames: [], fps: 8, loop: 'loop' }], defaultClip: 'idle' }
}

export function buildSpriteAnimAsset(name = 'Sprite animation', tilesetId: string | null = null,
                                     set?: SpriteAnimationSet, id?: string): SpriteAnimAsset {
  const assetId = id ?? cryptoRandomId()
  const own = set ? cloneSpriteAnimationSet(set) : defaultSpriteAnimationSet(assetId, name)
  return { id: assetId, name, tilesetId, set: { ...own, id: assetId, name } }
}

/** An asset out of untrusted JSON (a library file, a bundle), or null without an id. */
/**
 * A sprite animation from a character sheet: one looping clip a row (spriteSheets.sheetRows), named by the row, the
 * first the default. Null when the sheet has no row with a picture.
 */
export function spriteAnimFromSheet(name: string, tilesetId: string, rows: readonly { row: number; tiles: number[] }[],
                                    fps = 10): SpriteAnimAsset | null {
  if (rows.length === 0) return null
  const asset = buildSpriteAnimAsset(name, tilesetId)
  const clips = rows.map(r => ({ name: `row ${r.row + 1}`, frames: r.tiles.map(tile => ({ tile })), fps, loop: 'loop' as const }))
  return { ...asset, set: { ...asset.set, clips, defaultClip: clips[0].name } }
}

export function readSpriteAnimAsset(raw: any): SpriteAnimAsset | null {
  if (!raw || typeof raw.id !== 'string' || !raw.id) return null
  const name = typeof raw.name === 'string' && raw.name ? raw.name : 'Sprite animation'
  const set = parseSpriteAnimationSet(raw.set) ?? defaultSpriteAnimationSet(raw.id, name)
  const asset: SpriteAnimAsset = {
    id: raw.id, name, tilesetId: typeof raw.tilesetId === 'string' && raw.tilesetId ? raw.tilesetId : null,
    set: { ...set, id: raw.id, name },
  }
  if (Array.isArray(raw.parameters)) {
    const seen = new Set<string>()
    const params = raw.parameters.filter((p: any) => typeof p?.name === 'string' && p.name && PARAM_TYPES.has(p.type)
      && !seen.has(p.name) && seen.add(p.name)).map((p: any) => ({ name: p.name, type: p.type }))
    if (params.length) asset.parameters = params
  }
  if (raw.layout && typeof raw.layout === 'object') {
    const layout: Record<string, [number, number]> = {}
    for (const [k, v] of Object.entries(raw.layout)) {
      if (Array.isArray(v) && Number.isFinite(v[0]) && Number.isFinite(v[1])) layout[k] = [v[0], v[1]]
    }
    if (Object.keys(layout).length) asset.layout = layout
  }
  return asset
}

/** The set a sprite embeds: a detached copy carrying the asset's id and name. */
export function embeddedSpriteAnimSet(asset: SpriteAnimAsset): SpriteAnimationSet {
  return { ...cloneSpriteAnimationSet(asset.set), id: asset.id, name: asset.name }
}

/**
 * Every parameter the machine can read: what a body feeds, the asset's own, and any a condition names that neither
 * lists (typed from how the condition reads it), each once.
 */
export function spriteAnimParams(asset: SpriteAnimAsset): SpriteAnimParam[] {
  const out = new Map<string, SpriteAnimParam>()
  for (const p of BODY_PARAMS) out.set(p.name, p)
  for (const p of asset.parameters ?? []) if (!out.has(p.name)) out.set(p.name, p)
  for (const t of asset.set.machine?.transitions ?? []) {
    forEachCondition(t.condition, undefined, c => {
      if (!c.param || out.has(c.param)) return
      out.set(c.param, { name: c.param, type: c.op === 'trigger' ? 'trigger' : c.op === 'true' || c.op === 'false' ? 'bool' : 'float' })
    })
  }
  return [...out.values()]
}

/**
 * Copy a library set onto a sprite and record the link, giving it the asset's tileset when that is a different one
 * (`tileset`, the runtime copy, when the caller has it). Null unlinks, keeping the copy.
 */
export function linkSpriteAnimToNode(node: AnimatedSpriteNode, asset: SpriteAnimAsset | null, tileset?: Tileset | null): void {
  if (!asset) { node.animationSetId = null; return }
  if (tileset && node.tileset?.id !== tileset.id) node.tileset = tileset
  node.animationSet = embeddedSpriteAnimSet(asset)
  node.animationSetId = asset.id
}

/** The animated sprites of a scene. */
function animatedSprites(scene: Scene | null | undefined): AnimatedSpriteNode[] {
  return scene ? (Array.from(scene.sprites) as unknown[]).filter((n): n is AnimatedSpriteNode => n instanceof AnimatedSpriteNode) : []
}

/** Push a saved set into every sprite of `scene` that links it. Returns how many took it. */
export function reembedSpriteAnim(scene: Scene | null | undefined, asset: SpriteAnimAsset, tileset?: Tileset | null): number {
  let n = 0
  for (const node of animatedSprites(scene)) {
    if (node.animationSetId !== asset.id) continue
    linkSpriteAnimToNode(node, asset, tileset)
    n++
  }
  return n
}

/** Unlink every sprite of `scene` from a deleted set (each keeps the copy it plays). */
export function detachSpriteAnim(scene: Scene | null | undefined, id: string): boolean {
  let changed = false
  for (const node of animatedSprites(scene)) if (node.animationSetId === id) { node.animationSetId = null; changed = true }
  return changed
}

/**
 * The same over serialized nodes (a template's subtree): every node linking the asset embeds its set again. Returns
 * a new tree when anything changed, else the one given.
 */
export function reembedSpriteAnimInJson<T>(nodeJson: T, asset: SpriteAnimAsset): T {
  const walk = (n: any): any => {
    if (!n || typeof n !== 'object') return n
    let out = n
    if (n.animationSetId === asset.id) {
      const set = embeddedSpriteAnimSet(asset)
      if (JSON.stringify(n.animationSet) !== JSON.stringify(set)) out = { ...n, animationSet: set }
    }
    if (Array.isArray(n.children)) {
      let any = false
      const children = n.children.map((c: any) => { const next = walk(c); if (next !== c) any = true; return next })
      if (any) out = { ...out, children }
    }
    return out
  }
  return walk(nodeJson)
}

/** The ids of every sprite animation a serialized subtree links. */
export function spriteAnimIdsIn(nodeJson: any, out: Set<string> = new Set()): Set<string> {
  if (!nodeJson || typeof nodeJson !== 'object') return out
  if (typeof nodeJson.animationSetId === 'string' && nodeJson.animationSetId) out.add(nodeJson.animationSetId)
  for (const c of Array.isArray(nodeJson.children) ? nodeJson.children : []) spriteAnimIdsIn(c, out)
  return out
}
