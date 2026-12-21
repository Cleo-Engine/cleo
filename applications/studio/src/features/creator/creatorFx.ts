import { defaultSpriteEffect, parseSpriteEffect, SPRITE_EFFECT_VIEW_SIDES, type SpriteEffectDef } from 'cleo'
import { creatorIds } from './creatorLinks'
import type { SpriteEffectAsset } from '../../utils/spriteEffects'

// A Cleo Creator FX bake as a Studio sprite effect (`.spritefx`), read from its sidecar alone: pure, so the planner's
// tests drive it with sidecars. What the bake carries decides how the effect plays, with nothing for the user to set:
// six-way lightmaps light it from the scene's lights (and it casts a shadow, unless it glows), surface maps shade a
// liquid, a multi-view bake turns with the camera, a liquid's floor decal becomes its stain. The tile's size and its
// foot come from the sidecar's `frame` (generateFx.ts `bakeFrame`); a bake made before it falls back to the region.
//
// Two kinds of field. The CREATOR'S (the atlases, their layout, the views, the stain's maps) are rewritten by every
// sync. The LOOK (size, speed, lighting, colour, shadow...) is only a default: what the sync wrote is kept beside the
// asset (`creatorDefaults`), and a field the user has changed since is left as they set it when the next bake lands.

type Sidecar = {
  params?: Record<string, any>
  output?: {
    columns?: number; rows?: number; frames?: number; fps?: number; medium?: string
    tileWidth?: number; tileHeight?: number; glows?: boolean
    particleFlipbook?: { columns?: number; rows?: number; frames?: number; mode?: string; fps?: number }
    frame?: { size?: [number, number]; pivot?: [number, number] }
    // `octahedral`: views from every angle, lined up on `anchor` (where the effect's body sits, tiles from the middle).
    // An older bake's rings (`ring`, `ring45`, `top`) play as their first view.
    views?: { octahedral?: number; framesPerView?: number; anchor?: number[] }
    outputs?: {
      sixWay?: { positive?: string; negative?: string }
      surface?: { albedo?: string; normal?: string; orm?: string }
      decal?: {
        size?: [number, number]; offset?: [number, number]; albedoOpacity?: number; roughness?: number
        flipbook?: { columns?: number; rows?: number; frames?: number; fps?: number }
        atlas?: { color?: string; normal?: string; orm?: string }
      }
    }
  }
}

/** The look fields the sync only defaults (the user's once changed), by name. */
export const FX_LOOK_FIELDS = [
  'fps', 'loop', 'crossFade', 'randomStart', 'size', 'aspect', 'pivot', 'facing', 'lighting', 'roughness', 'metallic',
  'color', 'opacity', 'brightness', 'emissive', 'blend', 'softness', 'castShadow', 'spray',
] as const satisfies readonly (keyof SpriteEffectDef)[]

/** The stain's look fields, kept in `creatorDefaults` under `stain.<field>`. */
const STAIN_LOOK = ['lifetime', 'enabled'] as const

/** How long a fresh stain stays before it fades, seconds. */
export const DEFAULT_STAIN_LIFETIME = 12

const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)

/** The effect a bake makes, every field set (look and Creator's alike), before any user edit is weighed. */
export function spriteEffectFromBake(cid: string, sidecar: Sidecar | undefined): SpriteEffectDef {
  const out = sidecar?.output ?? {}
  const params = sidecar?.params ?? {}
  const tex = (file?: string) => (file ? creatorIds.texture(cid, file) : null)
  const fb = out.particleFlipbook ?? {}
  const liquid = out.medium === 'liquid'
  const glows = typeof out.glows === 'boolean' ? out.glows : !liquid && num(params.emission, 0) > 0
  const sixWay = out.outputs?.sixWay
  const surface = out.outputs?.surface
  const hasSixWay = !!(sixWay?.positive && sixWay?.negative)
  const hasSurface = !!(surface?.albedo && surface?.normal && surface?.orm)
  const octahedral = num(out.views?.octahedral, 0)
  // The anchor is read (and held within half a tile) by parseSpriteEffect.
  const views = (SPRITE_EFFECT_VIEW_SIDES as readonly number[]).includes(octahedral)
    ? { octahedral, ...(Array.isArray(out.views?.anchor) ? { anchor: out.views!.anchor } : {}) } : null

  // The tile in the world: the sidecar says; an older bake is framed round its region.
  let width: number, height: number, pivot: [number, number]
  if (out.frame?.size && out.frame.pivot) {
    ;[width, height] = out.frame.size
    pivot = [out.frame.pivot[0], out.frame.pivot[1]]
  } else {
    const region = Array.isArray(params.regionSize) ? params.regionSize : [1, 1.5, 1]
    const tw = num(out.tileWidth, 1), th = num(out.tileHeight, 1)
    const aspect = views ? 1 : tw / th
    const side = Math.max(num(region[0], 1), num(region[2], 1)) * 1.02, tall = num(region[1], 1.5) * 1.02
    height = Math.max(tall, side / Math.max(aspect, 1e-3))
    width = height * aspect
    pivot = [0.5, Math.max(0, 0.5 - tall / 2 / height)]
  }

  const decal = out.outputs?.decal
  const stain = decal?.atlas?.color ? {
    colorTextureId: tex(decal.atlas.color)!, normalTextureId: tex(decal.atlas.normal), ormTextureId: tex(decal.atlas.orm),
    columns: num(decal.flipbook?.columns, 1), rows: num(decal.flipbook?.rows, 1), frames: num(decal.flipbook?.frames, 1),
    fps: num(decal.flipbook?.fps, num(out.fps, 24)),
    size: decal.size ?? [1, 1], offset: decal.offset ?? [0, 0],
    albedoOpacity: num(decal.albedoOpacity, 1), roughness: num(decal.roughness, 1),
    lifetime: DEFAULT_STAIN_LIFETIME, enabled: true,
  } : null

  const smoke = Array.isArray(params.smokeColor) ? params.smokeColor : null
  return parseSpriteEffect({
    ...defaultSpriteEffect(),
    textureId: creatorIds.texture(cid, 'flipbook'),
    columns: num(fb.columns ?? out.columns, 1), rows: num(fb.rows ?? out.rows, 1),
    frames: num(out.views?.framesPerView ?? out.frames ?? fb.frames, 1),
    fps: num(out.fps ?? fb.fps, 24),
    loop: liquid ? false : fb.mode !== 'life',
    crossFade: true,
    randomStart: !liquid,
    views,
    size: Math.max(width, height),
    aspect: width / height,
    pivot,
    // A camera-facing card, as an octahedral impostor's: a multi-view bake turns through its views on it, a single view
    // leans back from its foot.
    facing: 'camera',
    lighting: hasSixWay ? 'sixWay' : hasSurface ? 'surface' : liquid ? 'lit' : 'unlit',
    sixWayPositiveTextureId: hasSixWay ? tex(sixWay!.positive) : null,
    sixWayNegativeTextureId: hasSixWay ? tex(sixWay!.negative) : null,
    albedoTextureId: hasSurface ? tex(surface!.albedo) : null,
    normalTextureId: hasSurface ? tex(surface!.normal) : null,
    ormTextureId: hasSurface ? tex(surface!.orm) : null,
    // The maps carry the roughness and metal of the liquid as baked: factors of 1 let them land as they are.
    roughness: 1, metallic: hasSurface ? 1 : 0,
    color: hasSixWay && smoke ? [num(smoke[0], 1), num(smoke[1], 1), num(smoke[2], 1)] : [1, 1, 1],
    // A glowing gas burns brighter than the screen's white, so it blooms (the tileset's overdrive).
    emissive: glows ? 2 : 1,
    blend: 'alpha',
    castShadow: (hasSixWay || hasSurface) && !glows,
    spray: true,
    stain,
  })
}

/** The look values of `def`, as `creatorDefaults` keeps them. */
export function lookOf(def: SpriteEffectDef): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const k of FX_LOOK_FIELDS) out[k] = JSON.parse(JSON.stringify(def[k]))
  if (def.stain) for (const k of STAIN_LOOK) out[`stain.${k}`] = def.stain[k]
  return out
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * The effect a sync writes over `existing`: the bake's Creator fields as they are, and each look field the bake's
 * default unless the user changed it from the default the last sync wrote. Returns the asset with its new defaults.
 */
export function mergeCreatorEffect(baked: SpriteEffectDef, existing: SpriteEffectAsset | undefined,
                                   id: string, name: string): SpriteEffectAsset {
  if (!existing) return { id, name, effect: baked, creatorDefaults: lookOf(baked) as SpriteEffectAsset['creatorDefaults'] }
  const was = (existing.creatorDefaults ?? {}) as Record<string, unknown>
  const mine = existing.effect
  const kept = (key: string, current: unknown) => key in was && !same(current, was[key])
  const effect: SpriteEffectDef = { ...baked }
  for (const k of FX_LOOK_FIELDS) if (kept(k, mine[k])) (effect as any)[k] = JSON.parse(JSON.stringify(mine[k]))
  if (effect.stain && mine.stain)
    for (const k of STAIN_LOOK) if (kept(`stain.${k}`, mine.stain[k])) (effect.stain as any)[k] = mine.stain[k]
  return { ...existing, id, name, effect: parseSpriteEffect(effect), creatorDefaults: lookOf(baked) as SpriteEffectAsset['creatorDefaults'] }
}
