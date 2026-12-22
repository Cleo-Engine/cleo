import * as cleo from 'cleo'
import type { Node } from 'cleo'
import { buildMusicAsset, type MusicAsset } from '../../utils/musicAssets'
import { buildDialogueAsset, type DialogueAsset } from '../../utils/dialogueAssets'
import { buildAiBrainAsset, type AiBrainAsset } from '../../utils/aiBrains'
import { buildParticleSystemAsset, type ParticleSystemAsset } from '../../utils/particleSystems'
import { buildSpriteEffectAsset, type SpriteEffectAsset } from '../../utils/spriteEffects'
import { buildSequenceAsset, type SequenceAsset } from '../../utils/sequenceAssets'
import { buildSpriteAnimAsset, readSpriteAnimAsset, type SpriteAnimAsset } from '../../utils/spriteAnimAssets'
import { buildSurfaceAsset, type SurfaceAsset } from '../../utils/surfaces'
import { buildFaceAsset, readFaceAsset, type FaceAsset } from '../../utils/faces'
import { buildTilesetAsset, normalizeTilesetAsset, resliceTileset, toRuntimeTileset, type TilesetAsset } from '../../utils/tilesets'
import { buildTerrainMaterialAsset, parseTerrainMaterialAsset, type TerrainMaterialAsset } from '../../utils/terrainMaterials'
import { buildControllerAsset, controllerMachineOf, instantiateController, type AnimControllerAsset } from '../../utils/animationControllers'
import { buildAnimationFieldAsset, type AnimationFieldAsset } from '../../utils/animationFields'
import { buildMotionDatabaseAsset, type MotionDatabaseAsset } from '../../utils/motionDatabases'
import { DEFAULT_TEXTURE_SETTINGS, fromTextureConfig, toTextureConfig, withSource, type TextureAsset, type TextureSettings } from '../../utils/textureAssets'
import { buildRenderTextureAsset, freeTextureId, isRenderTexture, registerRenderTexture, renderTextureSide } from '../../utils/renderTextures'
import type { SoundSampleAsset } from '../../utils/soundSamples'
import { atlasTileSize } from '../tileset/atlasGrid'
import { byName, notFound, type BridgeHost } from './bridgeHost'
import { setInstancedModelAsset } from '../instancedModels/instancedModelOps'
import { nearestNames } from './inspect'
import { buildBoneMaskAsset, presetMask, type BoneMaskAsset, type BoneTree } from '../../utils/boneMasks'
import type { StoredSkin } from '../../utils/animationAssets'
import { brainVocabulary, checkMachine, exampleMachine, particlePreset, particleVocabulary } from './assetVocabulary'

// The data-backed asset kinds an agent writes with asset_write, each as Studio's own code makes, saves and links
// it: a piece of music is built by buildMusicAsset, checked by the engine's parseMusic, saved by saveMusicAsset (which pushes
// it into every Music node that links it) and linked by linkMusicAssetToNode, exactly as the Music tab does. The
// table here only says which of those each kind uses, and what of an asset the agent sees as its `data`.
//
// Kind names are the tools' (applications/mcp/src/catalog.mjs WRITABLE_KINDS and LINK_KINDS, which the Studio
// suite checks against these tables).

type Engine = BridgeHost['engine']

export interface AssetCodec<A extends { id: string; name: string } = any> {
  /** What the asset is called in an answer: "music", "AI brain". */
  label: string
  list(e: Engine): A[]
  /** The asset's content as the agent reads and writes it (its `data`). */
  data(e: Engine, a: A): unknown
  /** Data for a new asset when the call gives none: the kind's own default (asset_read `example`). */
  example(e: Engine): unknown
  /** What its data is written with, said with the example: names no shape shows (goals, senses, modules). */
  guide?(e: Engine): string
  /** Data to start a new asset from, by a preset's id (asset_write `preset`). Throws, naming them, on another. */
  preset?(e: Engine, id: string, set: Record<string, unknown>): unknown
  /** A new asset from data, checked by the kind's parser. Throws when the data cannot make one. */
  build(e: Engine, name: string, data: unknown): A
  /** The asset with new data, checked by the kind's parser. */
  with(e: Engine, a: A, data: unknown): A
  rename(a: A, name: string): A
  add(e: Engine, a: A): void
  /** Persist an edit, and push it into whatever links the asset (re-embed). */
  save(e: Engine, a: A): void
  remove(e: Engine, id: string): void
  /** Assets of this kind are made only by importing (texture, sound): asset_write edits their settings. */
  importOnly?: boolean
  /** Of an `importOnly` kind, data that makes one all the same (a Render Texture has no file). */
  makes?(data: unknown): boolean
}

const clone = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)))
const obj = (v: unknown): Record<string, any> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, any> : {})

/** A texture or tileset by name or id. */
function textureId(e: Engine, ref: unknown): string {
  if (typeof ref !== 'string' || !ref) throw new Error('A tileset needs `texture`: the atlas image\'s texture, by name or id (asset_import brings one in).')
  const found = e.textures.find(t => t.id === ref) ?? byName(e.textures, ref)
  if (found) return found.id
  if (cleo.TextureManager.Instance.getTexture(ref)) return ref
  throw notFound('texture', ref, e.textures)
}

const tilesetData = (e: Engine, a: TilesetAsset) => {
  const { id: _id, name: _name, textureId: tex, textureIds: _ids, thumbnail: _t, imageWidth: _w, imageHeight: _h, columns: _c, rows: _r, ...rest } = a
  return { texture: e.textures.find(t => t.id === tex)?.name ?? tex, ...clone(rest) }
}

const SLICING = ['tileWidth', 'tileHeight', 'margin', 'spacing', 'regions'] as const

const brainData = (a: AiBrainAsset) => a.kind === 'goals'
  ? { kind: 'goals', graph: clone(a.graph), fuzzy: clone(a.fuzzy) }
  : { kind: 'behavior', machine: clone(a.machine), fuzzy: clone(a.fuzzy) }

function brainWith(a: AiBrainAsset, raw: unknown): AiBrainAsset {
  const d = obj(raw)
  const kind = d.kind === 'goals' ? 'goals' : d.kind === undefined || d.kind === 'behavior' ? (d.kind ?? a.kind) : null
  if (kind === 'behavior' && d.machine !== undefined) checkMachine(d.machine)
  if (!kind) throw new Error('An AI brain\'s kind is "behavior" (a behaviour machine: states and transitions) or "goals" (a goal graph).')
  return {
    ...a, kind,
    machine: kind === 'behavior' ? cleo.parseBehaviorMachine(d.machine ?? a.machine) : a.machine,
    graph: kind === 'goals' ? cleo.parseGoalGraph(d.graph ?? a.graph) : a.graph,
    fuzzy: cleo.parseFuzzyModel(d.fuzzy ?? a.fuzzy),
  }
}

function spriteAnimWith(e: Engine, a: SpriteAnimAsset, raw: unknown): SpriteAnimAsset {
  const d = obj(raw)
  let tilesetId = a.tilesetId
  if (d.tileset !== undefined) {
    if (d.tileset === null) tilesetId = null
    else {
      const t = e.tilesets.find(x => x.id === d.tileset) ?? byName(e.tilesets, String(d.tileset))
      if (!t) throw notFound('tileset', String(d.tileset), e.tilesets)
      tilesetId = t.id
    }
  }
  const read = readSpriteAnimAsset({ id: a.id, name: a.name, tilesetId, set: d.set ?? a.set, parameters: d.parameters ?? a.parameters, layout: a.layout })
  if (!read) throw new Error('That is not a sprite animation set: {clips: [{name, frames: [{tile}], fps, loop}], defaultClip, machine?}.')
  return read
}

/** A rig by id or name, or the error naming the rigs there are. */
function rigRef(e: Engine, ref: unknown): string {
  const rig = e.rigs.find(r => r.id === ref) ?? byName(e.rigs, String(ref))
  if (!rig) throw notFound('rig', String(ref), e.rigs)
  return rig.id
}

/** A stored skeleton's bones as names and parents, each bone before the ones under it. */
export function boneTreeOf(skin: StoredSkin | null | undefined): BoneTree {
  const names = new Map(skin?.nodeNames ?? [])
  const parents = new Map(skin?.nodeParents ?? [])
  const joints = new Set((skin?.joints ?? []).map(j => j.nodeIndex))
  // The nearest joint above: a skeleton may have plain nodes between two of its joints.
  const above = (n: number): number | null => {
    for (let at = parents.get(n), i = 0; at !== undefined && i < 1000; at = parents.get(at), i++) if (joints.has(at)) return at
    return null
  }
  const under = new Map<number | null, number[]>()
  for (const j of joints) { const p = above(j); under.set(p, [...(under.get(p) ?? []), j]) }
  const out: BoneTree = []
  const visit = (j: number) => {
    const name = names.get(j), p = above(j)
    if (name) out.push({ name, parent: p === null ? null : names.get(p) ?? null })
    for (const c of under.get(j) ?? []) visit(c)
  }
  for (const root of under.get(null) ?? []) visit(root)
  return out
}

const MASK_PRESETS = ['upperBody', 'lowerBody', 'leftArm', 'rightArm', 'head'] as const

function maskWith(e: Engine, a: BoneMaskAsset, raw: unknown): BoneMaskAsset {
  const d = obj(raw)
  const rigId = d.rig === undefined ? a.rigId : d.rig === null ? undefined : rigRef(e, d.rig)
  const rig = e.rigs.find(r => r.id === rigId)
  if (!rig) throw new Error(`A bone mask is of a skeleton: give rig, one of ${e.rigs.map(r => r.name).join(', ') || 'none (import a character first)'}.`)
  const bones = boneTreeOf(rig.skin).map(b => b.name)
  const weights: Record<string, number> = {}
  for (const [bone, w] of Object.entries(obj(d.weights ?? a.weights))) {
    if (!bones.includes(bone)) throw new Error(`"${rig.name}" has no bone "${bone}"${nearestNames(bone, bones, 3).length ? ` (did you mean ${nearestNames(bone, bones, 3).join(', ')}?)` : ''}.`)
    if (typeof w !== 'number' || !(w >= 0 && w <= 1)) throw new Error(`weights.${bone} is 0 to 1; got ${JSON.stringify(w)}.`)
    weights[bone] = w
  }
  return buildBoneMaskAsset(a.name, rig.id, weights, a.id)
}

/** Every layer's states, the base first, as the machine has them. */
const machineLayers = (m: cleo.AnimationStateMachine): { name: string; states: cleo.AnimationState[]; transitions: cleo.AnimationTransition[] }[] =>
  [{ name: 'base layer', states: m.states ?? [], transitions: m.transitions ?? [] },
    ...(m.layers ?? []).map(l => ({ name: `layer "${l.name}"`, states: l.states ?? [], transitions: l.transitions ?? [] }))]

/**
 * An animator as the agent reads it: a state that plays a blend space names it (`fieldId: "Locomotion"`), not its
 * id, and carries no embedded copy (Studio embeds one when the animator is applied to a character).
 */
function controllerData(e: Engine, a: AnimControllerAsset) {
  const machine = clone(a.machine)
  for (const layer of machineLayers(machine)) for (const st of layer.states) {
    // A motion state names its database, and carries no embedded copy either.
    if (st.motion?.databaseId) {
      const db = e.motionDatabases.find(d => d.id === st.motion!.databaseId)
      if (db) st.motion.databaseId = db.name
      delete st.motion.database
    }
    // A set of databases searched as one, by name too.
    if (st.motion?.databaseIds?.length) st.motion.databaseIds = st.motion.databaseIds.map(id => e.motionDatabases.find(d => d.id === id)?.name ?? id)
    const field = st.fieldId ? e.animationFields.find(f => f.id === st.fieldId) : undefined
    if (!field) continue
    st.fieldId = field.name
    delete st.field
  }
  return { rig: a.rigId ? e.rigs.find(r => r.id === a.rigId)?.name ?? a.rigId : null, machine }
}

function controllerWith(e: Engine, a: AnimControllerAsset, raw: unknown): AnimControllerAsset {
  const d = obj(raw)
  const machine = clone(obj(d.machine ?? a.machine)) as cleo.AnimationStateMachine
  for (const key of ['parameters', 'states', 'transitions', 'layers'] as const)
    if (machine[key] !== undefined && !Array.isArray(machine[key])) throw new Error(`machine.${key} is a list.`)
  let rigId = a.rigId
  if (d.rig !== undefined) rigId = d.rig === null ? undefined : rigRef(e, d.rig)
  const params = new Set((machine.parameters ?? []).map(p => p?.name))
  const paramList = () => [...params].join(', ') || 'none'
  for (const layer of machineLayers(machine)) {
    const names = new Set<string>()
    for (const st of layer.states) {
      if (!st || typeof st.name !== 'string' || !st.name) throw new Error('Every state has a name (and a clipName: the clip it plays, or fieldId: the blend space).')
      if (names.has(st.name)) throw new Error(`Two states are named "${st.name}" on the ${layer.name}.`)
      names.add(st.name)
      // A motion state by its database's name (or id): the state keeps the id, and its copy is embedded when applied.
      if (st.motion) {
        if (layer.name !== 'base layer') throw new Error(`State "${st.name}": motion matching plays on the base layer only.`)
        if (st.motion.database) throw new Error(`State "${st.name}": \`motion.database\` is the copy Studio embeds; name the database in motion.databaseId and leave database out.`)
        const db = e.motionDatabases.find(d => d.id === st.motion!.databaseId) ?? byName(e.motionDatabases, String(st.motion.databaseId ?? ''))
        if (!db) throw notFound('motion database', String(st.motion.databaseId ?? ''), e.motionDatabases)
        if (rigId && db.rigId && db.rigId !== rigId) throw new Error(`State "${st.name}": motion database "${db.name}" is written for another rig's clips.`)
        st.motion.databaseId = db.id
        // A set: its first is the one above; each by name (or id), on the same rig.
        if (st.motion.databaseIds !== undefined) {
          if (!Array.isArray(st.motion.databaseIds)) throw new Error(`State "${st.name}": motion.databaseIds is a list of databases searched as one, the first motion.databaseId.`)
          const ids = st.motion.databaseIds.map(ref => {
            const d = e.motionDatabases.find(x => x.id === ref) ?? byName(e.motionDatabases, String(ref ?? ''))
            if (!d) throw notFound('motion database', String(ref ?? ''), e.motionDatabases)
            if (rigId && d.rigId && d.rigId !== rigId) throw new Error(`State "${st.name}": motion database "${d.name}" is written for another rig's clips.`)
            return d.id
          })
          const set = [db.id, ...ids.filter(id => id !== db.id)].filter((id, i, all) => all.indexOf(id) === i)
          if (set.length > 32) throw new Error(`State "${st.name}": a set searches at most 32 databases; this one names ${set.length}.`)
          if (set.length > 1) st.motion.databaseIds = set
          else delete st.motion.databaseIds
        }
      }
      if (st.fieldId === undefined || st.fieldId === null) continue
      // A blend space by its name (or id): the state keeps the id, and its copy is embedded when the animator is applied.
      if (st.field) throw new Error(`State "${st.name}": \`field\` is the copy Studio embeds; name the blend space in fieldId and leave field out.`)
      const field = e.animationFields.find(f => f.id === st.fieldId) ?? byName(e.animationFields, String(st.fieldId))
      if (!field) throw notFound('blend space', String(st.fieldId), e.animationFields)
      if (rigId && field.rigId && field.rigId !== rigId) {
        const rigName = (id: string) => e.rigs.find(r => r.id === id)?.name ?? id
        throw new Error(`State "${st.name}": blend space "${field.name}" blends rig "${rigName(field.rigId)}"'s clips, and this animator is for rig "${rigName(rigId)}".`)
      }
      for (const axis of field.mode === '2d' ? ['x', 'y'] as const : ['x'] as const) {
        const param = st.fieldInputs?.[axis]
        if (!param) throw new Error(`State "${st.name}" plays blend space "${field.name}": name the parameter that moves it along ${axis === 'x' ? `X (${field.xAxis.name})` : `Y (${field.yAxis.name})`}: fieldInputs {${axis}: "<parameter>"}. Parameters: ${paramList()}.`)
        if (!params.has(param)) throw new Error(`State "${st.name}": fieldInputs.${axis} names "${param}", which is no parameter: ${paramList()}.`)
      }
      st.fieldId = field.id
    }
    for (const t of layer.transitions) {
      if (t.from !== '*' && !names.has(t.from)) throw new Error(`A transition on the ${layer.name} leaves "${t.from}", which is no state: ${[...names].join(', ') || 'none'}.`)
      if (!names.has(t.to)) throw new Error(`A transition on the ${layer.name} goes to "${t.to}", which is no state: ${[...names].join(', ') || 'none'}.`)
      if (t.conditions === undefined) t.conditions = []
      if (!Array.isArray(t.conditions)) throw new Error(`The transition ${t.from} -> ${t.to}: conditions is a list.`)
      // Every condition names a parameter and one of the engine's operators: a misspelt one would never fire.
      cleo.forEachCondition(t.condition, t.conditions, c => {
        if (!c || typeof c.param !== 'string') throw new Error(`The transition ${t.from} -> ${t.to}: a condition is {param, op, value}, not ${JSON.stringify(c)}.`)
        if (!params.has(c.param)) throw new Error(`The transition ${t.from} -> ${t.to}: condition on "${c.param}", which is no parameter: ${paramList()}.`)
        if (!(cleo.CONDITION_OPS as readonly string[]).includes(c.op)) throw new Error(`The transition ${t.from} -> ${t.to}: op "${String(c.op)}" is none of ${cleo.CONDITION_OPS.join(', ')}.`)
      })
    }
  }
  // Styles: a name each, conditions on parameters (as a transition's), and what they swap (tags for tags, clips for clips)
  // or search (databases of a set, tags).
  if (machine.styles !== undefined) {
    if (!Array.isArray(machine.styles)) throw new Error('machine.styles is a list.')
    const seen = new Set<string>()
    for (const st of machine.styles) {
      if (!st || typeof st.name !== 'string' || !st.name) throw new Error('Every style has a name, conditions, and tags and/or clips it swaps.')
      if (seen.has(st.name)) throw new Error(`Two styles are named "${st.name}".`)
      seen.add(st.name)
      if (st.conditions !== undefined && !Array.isArray(st.conditions)) throw new Error(`Style "${st.name}": conditions is a list.`)
      cleo.forEachCondition(st.condition, st.conditions ?? [], c => {
        if (!c || typeof c.param !== 'string') throw new Error(`Style "${st.name}": a condition is {param, op, value}, not ${JSON.stringify(c)}.`)
        if (!params.has(c.param)) throw new Error(`Style "${st.name}": condition on "${c.param}", which is no parameter: ${paramList()}.`)
        if (!(cleo.CONDITION_OPS as readonly string[]).includes(c.op)) throw new Error(`Style "${st.name}": op "${String(c.op)}" is none of ${cleo.CONDITION_OPS.join(', ')}.`)
      })
      for (const [tag, into] of Object.entries(st.tags ?? {}))
        if (!Array.isArray(into) || into.some(x => typeof x !== 'string' || !x)) throw new Error(`Style "${st.name}": tags.${tag} is the list of tags searched in its place.`)
      for (const [clip, into] of Object.entries(st.clips ?? {}))
        if (typeof into !== 'string' || !into) throw new Error(`Style "${st.name}": clips.${clip} is the name of the clip played in its place.`)
      for (const key of ['databases', 'searchTags'] as const)
        if (st[key] !== undefined && (!Array.isArray(st[key]) || st[key].some((x: unknown) => typeof x !== 'string' || !x))) throw new Error(`Style "${st.name}": ${key} is a list of names.`)
      if (!st.tags && !st.clips && !st.databases?.length && !st.searchTags?.length)
        throw new Error(`Style "${st.name}" does nothing: give it tags {tag: [tags]} or clips {clip: clip} to swap, or databases or searchTags [names] to search.`)
    }
  }
  const full = { ...{ parameters: [], states: [], transitions: [], events: [] }, ...machine } as cleo.AnimationStateMachine
  const out: AnimControllerAsset = { ...a, machine: controllerMachineOf(full) }
  if (rigId) out.rigId = rigId
  else delete out.rigId
  return out
}

// --- blend spaces --------------------------------------------------------------------------------------------

/** The clip names a rig's animations hold: what a blend space's samples, like an animator's states, play. */
function rigClipNames(e: Engine, rigId: string): Set<string> {
  const ids = new Set(e.rigs.find(r => r.id === rigId)?.animationIds ?? [])
  const names = new Set<string>()
  for (const anim of e.animations) if (ids.has(anim.id) || anim.rigId === rigId) for (const c of anim.clips ?? []) if (c?.name) names.add(c.name)
  return names
}

const finite = (v: unknown, what: string): number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`${what} is a number.`)
  return v
}

/** One axis, with only the fields an axis has (anything else is reported as not a field). */
function fieldAxis(raw: unknown, fallback: cleo.AnimationFieldAxis, which: string): cleo.AnimationFieldAxis {
  // An axis given is the whole axis: what it leaves out is off, not the old one's (a new 2D blend space's Forward
  // axis would otherwise wrap like the default Direction axis it replaced). Its name and range still fall back.
  const given = raw !== undefined && raw !== null
  const { name: fbName, min: fbMin, max: fbMax } = fallback
  const d = (given ? { name: fbName, min: fbMin, max: fbMax, ...obj(raw) } : { ...fallback }) as Record<string, unknown>
  const name = typeof d.name === 'string' && d.name.trim() ? d.name.trim() : fallback.name
  const min = finite(d.min, `${which}.min`), max = finite(d.max, `${which}.max`)
  if (!(max > min)) throw new Error(`${which}: max (${max}) must be above min (${min}).`)
  const out: cleo.AnimationFieldAxis = { name, min, max }
  if (d.smoothing !== undefined && d.smoothing !== null) out.smoothing = Math.max(0, finite(d.smoothing, `${which}.smoothing`))
  if (d.deadzone !== undefined && d.deadzone !== null) out.deadzone = Math.max(0, finite(d.deadzone, `${which}.deadzone`))
  if (d.wrap !== undefined && d.wrap !== null) out.wrap = !!d.wrap
  return out
}

/**
 * A blend space from data: the rig whose clips it blends (by name), 1D or 2D, its axes and its samples, each
 * checked: a sample plays one of the rig's clips (or holds a pose of a Pose asset) at a point inside the axes.
 */
function fieldWith(e: Engine, a: AnimationFieldAsset, raw: unknown): AnimationFieldAsset {
  const d = obj(raw)
  const rigId = d.rig !== undefined && d.rig !== null ? rigRef(e, d.rig) : a.rigId
  if (!rigId) throw new Error('A blend space blends one rig\'s clips: give rig, the rig\'s name (asset_list {kind:"rig"}).')
  const mode = d.mode ?? a.mode
  if (mode !== '1d' && mode !== '2d') throw new Error('mode is "1d" (one axis, xAxis) or "2d" (xAxis and yAxis).')
  const xAxis = fieldAxis(d.xAxis, a.xAxis, 'xAxis')
  const yAxis = fieldAxis(d.yAxis, a.yAxis, 'yAxis')
  const rawSamples = d.samples ?? a.samples
  if (!Array.isArray(rawSamples)) throw new Error('samples is a list: [{clipName, x, y?, rateScale?, phaseOffset?}].')
  const clips = rigClipNames(e, rigId)
  const keys = new Set<string>()
  const samples = rawSamples.map((raw, i): cleo.AnimationFieldSample => {
    const s = obj(raw)
    const at = `samples.${i}`
    const x = finite(s.x, `${at}.x`)
    const out: cleo.AnimationFieldSample = { clipName: '', x }
    if (mode === '2d' || s.y !== undefined) out.y = finite(s.y ?? 0, `${at}.y`)
    if (s.poseRef !== undefined && s.poseRef !== null) {
      const ref = obj(s.poseRef)
      const asset = e.poseAssets.find(p => p.id === ref.assetId)
      if (!asset || !asset.poses.some(p => p.id === ref.poseId)) throw new Error(`${at}.poseRef names no pose: {assetId, poseId} of a Pose asset (asset_list {kind:"pose"}).`)
      out.poseRef = { assetId: String(ref.assetId), poseId: String(ref.poseId) }
      out.clipName = typeof s.clipName === 'string' && s.clipName ? s.clipName : cleo.poseSampleKey(String(ref.poseId))
    } else {
      if (typeof s.clipName !== 'string' || !s.clipName) throw new Error(`${at} plays a clip: clipName, one of the rig's.`)
      if (!clips.has(s.clipName)) {
        const near = nearestNames(s.clipName, clips, 4)
        throw new Error(`${at}: the rig has no clip "${s.clipName}"${near.length ? ` (did you mean ${near.join(', ')}?)` : ''}. Its clips: ${[...clips].slice(0, 24).join(', ') || 'none'}.`)
      }
      out.clipName = s.clipName
      if (s.rateScale !== undefined && s.rateScale !== null) {
        const r = finite(s.rateScale, `${at}.rateScale`)
        if (!(r > 0)) throw new Error(`${at}.rateScale is above 0 (1 plays the clip as it is).`)
        out.rateScale = r
      }
      if (s.phaseOffset !== undefined && s.phaseOffset !== null) out.phaseOffset = ((finite(s.phaseOffset, `${at}.phaseOffset`) % 1) + 1) % 1
    }
    const key = `${out.clipName}@${out.x},${out.y ?? 0}`
    if (keys.has(key)) throw new Error(`${at} repeats another sample: the same clip at the same point.`)
    keys.add(key)
    return out
  })
  const out: AnimationFieldAsset = { ...a, rigId, mode, xAxis, yAxis, samples }
  if (d.weightSmoothing === null) delete out.weightSmoothing
  else if (d.weightSmoothing !== undefined) out.weightSmoothing = Math.max(0, finite(d.weightSmoothing, 'weightSmoothing'))
  return out
}

/** A blend space as the agent reads and writes it: its rig by name. */
/** A motion database as the agent writes it: a rig by name, entries naming that rig's clips, optional settings. */
function motionDatabaseWith(e: Engine, a: MotionDatabaseAsset, raw: unknown): MotionDatabaseAsset {
  const d = obj(raw)
  const rigId = d.rig !== undefined && d.rig !== null ? rigRef(e, d.rig) : a.rigId
  if (!rigId) throw new Error('A motion database plays one rig\'s clips: give rig, the rig\'s name (asset_list {kind:"rig"}).')
  const rawEntries = d.entries ?? a.database.entries
  if (!Array.isArray(rawEntries)) throw new Error('entries is a list: [{clip, ranges?, exclude?, tags?, tagSpans?: {tag: [[start, end]]}, mirror?, traverse?: {contact, height, depth?}, jump?: {takeoff, land}, bias?: [[start, end, cost]], noEntry?, playThrough?, values?: {attribute: number | [[start, end, value]]}}].')
  const clips = rigClipNames(e, rigId)
  // The attributes the entries' values may name: the ones given now, else the database's.
  let attributes: cleo.MotionAttribute[] | undefined
  if (d.attributes !== undefined && d.attributes !== null) {
    if (!Array.isArray(d.attributes)) throw new Error('attributes is a list: [{name, weight?, scale?, default?}], each a number the frames carry (slope in degrees, stairs) that a motion state matches against a parameter.')
    attributes = d.attributes.map((x: unknown, i: number) => {
      const o = obj(x), name = String(o.name ?? '').trim()
      if (!name) throw new Error(`attributes.${i}.name is the attribute's name, such as "slope".`)
      return { name, ...(o.weight !== undefined ? { weight: finite(o.weight, `attributes.${i}.weight`) } : {}), ...(o.scale !== undefined ? { scale: finite(o.scale, `attributes.${i}.scale`) } : {}), ...(o.default !== undefined ? { default: finite(o.default, `attributes.${i}.default`) } : {}) }
    })
  }
  const attributeNames = new Set((attributes ?? a.database.attributes ?? []).map(x => x.name))
  const span = (v: unknown, at: string): [number, number][] | undefined => {
    if (v === undefined || v === null) return undefined
    if (!Array.isArray(v)) throw new Error(`${at} is a list of [start, end] seconds.`)
    return v.map((p, i) => {
      if (!Array.isArray(p) || p.length !== 2) throw new Error(`${at}.${i} is [start, end] in seconds.`)
      const s0 = finite(p[0], `${at}.${i}.0`), s1 = finite(p[1], `${at}.${i}.1`)
      if (!(s1 > s0)) throw new Error(`${at}.${i}: the end comes after the start.`)
      return [s0, s1] as [number, number]
    })
  }
  const entries = rawEntries.map((raw, i) => {
    const en = obj(raw)
    const at = `entries.${i}`
    const clip = String(en.clip ?? '')
    if (!clips.has(clip)) { const all = [...clips]; throw new Error(`${at}.clip "${clip}" is not a clip of that rig. Its clips: ${all.slice(0, 40).join(', ')}${all.length > 40 ? ', ...' : ''}.`) }
    const ranges = span(en.ranges, `${at}.ranges`), exclude = span(en.exclude, `${at}.exclude`)
    const tags = en.tags === undefined ? undefined : (Array.isArray(en.tags) ? en.tags.map(String).filter(Boolean) : (() => { throw new Error(`${at}.tags is a list of words.`) })())
    // Tags for stretches of the clip only: a tag -> its [start, end] stretches.
    let tagSpans: Record<string, [number, number][]> | undefined
    if (en.tagSpans !== undefined && en.tagSpans !== null) {
      tagSpans = {}
      for (const [k, v] of Object.entries(obj(en.tagSpans))) {
        if (!k.trim()) throw new Error(`${at}.tagSpans: a tag is a word, not empty.`)
        const spans = span(v, `${at}.tagSpans.${k}`)
        if (spans?.length) tagSpans[k.trim()] = spans
      }
    }
    let traverse: cleo.MotionTraverse | undefined
    if (en.traverse !== undefined && en.traverse !== null) {
      const t = obj(en.traverse)
      traverse = { contact: finite(t.contact, `${at}.traverse.contact`), height: finite(t.height, `${at}.traverse.height`), ...(t.depth !== undefined ? { depth: finite(t.depth, `${at}.traverse.depth`) } : {}) }
    }
    let jump: cleo.MotionJump | undefined
    if (en.jump !== undefined && en.jump !== null) {
      const j = obj(en.jump)
      jump = { takeoff: finite(j.takeoff, `${at}.jump.takeoff`), land: finite(j.land, `${at}.jump.land`) }
    }
    const triples = (v: unknown, where: string, what: string): [number, number, number][] | undefined => {
      if (v === undefined || v === null) return undefined
      if (!Array.isArray(v)) throw new Error(`${where} is a list of [start, end, ${what}].`)
      return v.map((p, k) => {
        if (!Array.isArray(p) || p.length !== 3) throw new Error(`${where}.${k} is [start, end, ${what}].`)
        const s0 = finite(p[0], `${where}.${k}.0`), s1 = finite(p[1], `${where}.${k}.1`)
        if (!(s1 > s0)) throw new Error(`${where}.${k}: the end comes after the start.`)
        return [s0, s1, finite(p[2], `${where}.${k}.2`)] as [number, number, number]
      })
    }
    const bias = triples(en.bias, `${at}.bias`, 'cost')
    const noEntry = span(en.noEntry, `${at}.noEntry`), playThrough = span(en.playThrough, `${at}.playThrough`)
    let values: Record<string, number | [number, number, number][]> | undefined
    if (en.values !== undefined && en.values !== null) {
      values = {}
      for (const [k, v] of Object.entries(obj(en.values))) {
        if (!attributeNames.has(k)) throw new Error(`${at}.values.${k}: the database has no attribute "${k}". Its attributes: ${[...attributeNames].join(', ') || 'none (give attributes: [{name, weight?, scale?, default?}])'}.`)
        values[k] = typeof v === 'number' ? finite(v, `${at}.values.${k}`) : triples(v, `${at}.values.${k}`, 'value')!
      }
    }
    return {
      clip, ...(ranges?.length ? { ranges } : {}), ...(exclude?.length ? { exclude } : {}), ...(tags?.length ? { tags } : {}), ...(tagSpans && Object.keys(tagSpans).length ? { tagSpans } : {}), ...(en.mirror ? { mirror: true } : {}), ...(traverse ? { traverse } : {}), ...(jump ? { jump } : {}),
      ...(bias?.length ? { bias } : {}), ...(noEntry?.length ? { noEntry } : {}), ...(playThrough?.length ? { playThrough } : {}), ...(values && Object.keys(values).length ? { values } : {}),
    }
  })
  const allTags = cleo.motionTags({ entries })
  if (allTags.length > cleo.MAX_MOTION_TAGS) throw new Error(`A motion database's frames carry at most ${cleo.MAX_MOTION_TAGS} tags; these entries use ${allTags.length}. Past the limit: ${allTags.slice(cleo.MAX_MOTION_TAGS).join(', ')}. Reuse tags, or split the clips across databases.`)
  const database: cleo.MotionDatabase = { ...a.database, entries, ...(attributes ? { attributes } : {}) }
  for (const key of ['hipsVelocity', 'sampleRate', 'searchInterval', 'blendHalfLife', 'continuingBias', 'reselectHistory'] as const)
    if (d[key] !== undefined) database[key] = finite(d[key], key)
  if (d.trajectory !== undefined) database.trajectory = obj(d.trajectory) as cleo.MotionDatabase['trajectory']
  if (d.bones !== undefined) {
    if (!Array.isArray(d.bones)) throw new Error('bones is a list: [{slot, position?, velocity?}], slot a humanoid slot such as "foot.L".')
    database.bones = d.bones.map((b: unknown) => { const x = obj(b); return { slot: String(x.slot ?? ''), ...(x.position !== undefined ? { position: finite(x.position, 'bones.position') } : {}), ...(x.velocity !== undefined ? { velocity: finite(x.velocity, 'bones.velocity') } : {}) } })
  }
  return { ...a, rigId, database }
}

function motionDatabaseData(e: Engine, a: MotionDatabaseAsset) {
  return { rig: e.rigs.find(r => r.id === a.rigId)?.name ?? a.rigId, ...clone(a.database) }
}

function fieldData(e: Engine, a: AnimationFieldAsset) {
  return {
    rig: e.rigs.find(r => r.id === a.rigId)?.name ?? a.rigId,
    mode: a.mode,
    xAxis: clone(a.xAxis),
    yAxis: clone(a.yAxis),
    samples: clone(a.samples).map(({ pose: _embedded, ...s }) => s),
    ...(a.weightSmoothing !== undefined ? { weightSmoothing: a.weightSmoothing } : {}),
  }
}

/** Texture sampling settings: only the fields a texture has, normalized as Studio reads a stored config. */
function textureSettingsWith(a: TextureAsset, raw: unknown): TextureAsset {
  const d = obj(raw)
  const allowed = new Set([...Object.keys(DEFAULT_TEXTURE_SETTINGS), 'lodMin', 'lodMax'])
  for (const k of Object.keys(d)) if (!allowed.has(k)) throw new Error(`"${k}" is not a texture setting. Settings: ${[...allowed].join(', ')}.`)
  const next = { ...a.settings, ...d } as TextureSettings
  const round = fromTextureConfig(toTextureConfig(next))
  return { ...a, settings: { ...round, colorSpace: next.colorSpace === 'linear' ? 'linear' : 'srgb', precision: next.precision === 'high' ? 'high' : 'low' } }
}

/** The size `data` asks a Render Texture for (`renderTexture: [width, height]`), or null when it names none. */
function renderTextureSize(data: unknown): [number, number] | null {
  const size = obj(data).renderTexture
  return Array.isArray(size) && size.length === 2 && size.every(v => typeof v === 'number' && v > 0) ? [renderTextureSide(size[0]), renderTextureSide(size[1])] : null
}

export const CODECS: Record<string, AssetCodec> = {
  music: {
    label: 'music',
    list: e => e.musicAssets,
    data: (_e, a: MusicAsset) => clone(a.music),
    example: () => cleo.defaultMusic(),
    build: (_e, name, data) => ({ ...buildMusicAsset(name), music: cleo.parseMusic(clone(data)) }),
    with: (_e, a: MusicAsset, data) => ({ ...a, music: cleo.parseMusic(clone(data)) }),
    rename: (a, name) => ({ ...a, name }),
    add: (e, a) => e.addMusicAsset(a),
    save: (e, a) => e.saveMusicAsset(a),
    remove: (e, id) => e.removeMusicAsset(id),
  } satisfies AssetCodec<MusicAsset>,
  dialogue: {
    label: 'dialogue',
    list: e => e.dialogueAssets,
    data: (_e, a: DialogueAsset) => clone(a.dialogue),
    example: () => cleo.defaultDialogue(),
    build: (_e, name, data) => ({ ...buildDialogueAsset(name), dialogue: cleo.parseDialogue(clone(data)) }),
    with: (_e, a: DialogueAsset, data) => ({ ...a, dialogue: cleo.parseDialogue(clone(data)) }),
    rename: (a, name) => ({ ...a, name }),
    add: (e, a) => e.addDialogueAsset(a),
    save: (e, a) => e.saveDialogueAsset(a),
    remove: (e, id) => e.removeDialogueAsset(id),
  } satisfies AssetCodec<DialogueAsset>,
  aiBrain: {
    label: 'AI brain',
    list: e => e.aiBrains,
    data: (_e, a: AiBrainAsset) => brainData(a),
    example: () => brainData({ ...buildAiBrainAsset('Brain', 'behavior'), machine: exampleMachine() }),
    guide: () => brainVocabulary(),
    build: (_e, name, data) => brainWith(buildAiBrainAsset(name, obj(data).kind === 'goals' ? 'goals' : 'behavior'), data),
    with: (_e, a: AiBrainAsset, data) => brainWith(a, data),
    rename: (a, name) => ({ ...a, name }),
    add: (e, a) => e.addAiBrain(a),
    save: (e, a) => e.saveAiBrain(a),
    remove: (e, id) => e.removeAiBrain(id),
  } satisfies AssetCodec<AiBrainAsset>,
  boneMask: {
    label: 'bone mask',
    list: e => e.boneMasks,
    data: (e, a: BoneMaskAsset) => ({ rig: e.rigs.find(r => r.id === a.rigId)?.name ?? a.rigId ?? null, weights: clone(a.weights) }),
    example: e => ({ rig: e.rigs[0]?.name ?? null, weights: {} }),
    guide: e => `preset, with set {"rig":...}: ${MASK_PRESETS.join(', ')}. weights: bone name to 0..1, a bone left out is 0. An animator's layer or action slot names the mask. Rigs: ${e.rigs.map(r => r.name).join(', ') || 'none'}.`,
    preset: (e, id, set) => {
      const name = MASK_PRESETS.find(p => p.toLowerCase() === id.toLowerCase())
      if (!name) throw new Error(`No bone mask preset "${id}": ${MASK_PRESETS.join(', ')}.`)
      if (set.rig === undefined && e.rigs.length !== 1) throw new Error(`Say which skeleton: set {"rig":...}, one of ${e.rigs.map(r => r.name).join(', ') || 'none (import a character first)'}.`)
      const rig = e.rigs.find(r => r.id === rigRef(e, set.rig ?? e.rigs[0].name))!
      const weights = presetMask(boneTreeOf(rig.skin), name)
      if (!weights) throw new Error(`No bones of "${rig.name}" are named as its ${name} would be: give weights by bone name (${boneTreeOf(rig.skin).slice(0, 12).map(b => b.name).join(', ')}...).`)
      return { rig: rig.name, weights }
    },
    build: (e, name, data) => maskWith(e, buildBoneMaskAsset(name), data),
    with: (e, a: BoneMaskAsset, data) => maskWith(e, a, data),
    rename: (a, name) => ({ ...a, name }),
    add: (e, a) => e.addBoneMask(a),
    save: (e, a) => e.updateBoneMask(a.id, a),
    remove: (e, id) => e.removeBoneMask(id),
  } satisfies AssetCodec<BoneMaskAsset>,
  particleSystem: {
    label: 'particle system',
    list: e => e.particleSystems,
    data: (_e, a: ParticleSystemAsset) => clone(a.system),
    example: () => cleo.defaultParticleSystem(),
    guide: () => particleVocabulary(),
    preset: (_e, id) => particlePreset(id),
    build: (_e, name, data) => ({ ...buildParticleSystemAsset(name), system: cleo.parseParticleSystem(clone(data)) }),
    with: (_e, a: ParticleSystemAsset, data) => ({ ...a, system: cleo.parseParticleSystem(clone(data)) }),
    rename: (a, name) => ({ ...a, name }),
    add: (e, a) => e.addParticleSystem(a),
    save: (e, a) => e.saveParticleSystem(a),
    remove: (e, id) => e.removeParticleSystem(id),
  } satisfies AssetCodec<ParticleSystemAsset>,
  spriteEffect: {
    label: 'sprite effect',
    list: e => e.spriteEffects,
    data: (_e, a: SpriteEffectAsset) => clone(a.effect),
    example: () => cleo.defaultSpriteEffect(),
    build: (_e, name, data) => buildSpriteEffectAsset(name, cleo.parseSpriteEffect(clone(data))),
    with: (_e, a: SpriteEffectAsset, data) => ({ ...a, effect: cleo.parseSpriteEffect(clone(data)) }),
    rename: (a, name) => ({ ...a, name }),
    add: (e, a) => e.addSpriteEffect(a),
    save: (e, a) => e.saveSpriteEffect(a),
    remove: (e, id) => e.removeSpriteEffect(id),
  } satisfies AssetCodec<SpriteEffectAsset>,
  sequence: {
    label: 'sequence',
    list: e => e.sequences,
    data: (_e, a: SequenceAsset) => clone(a.sequence),
    example: () => cleo.emptySequence('Sequence'),
    build: (_e, name, data) => buildSequenceAsset(name, cleo.parseSequence(clone(data))),
    with: (_e, a: SequenceAsset, data) => ({ ...a, sequence: { ...cleo.parseSequence(clone(data)), name: a.name } }),
    rename: (a, name) => ({ ...a, name, sequence: { ...a.sequence, name } }),
    add: (e, a) => e.addSequence(a),
    save: (e, a) => { e.saveSequence(a) },
    remove: (e, id) => e.removeSequence(id),
  } satisfies AssetCodec<SequenceAsset>,
  spriteAnim: {
    label: 'sprite animation',
    list: e => e.spriteAnimAssets,
    data: (e, a: SpriteAnimAsset) => ({
      tileset: a.tilesetId ? e.tilesets.find(t => t.id === a.tilesetId)?.name ?? a.tilesetId : null,
      set: (({ id: _i, name: _n, ...rest }) => clone(rest))(a.set),
      ...(a.parameters?.length ? { parameters: clone(a.parameters) } : {}),
    }),
    example: () => ({ tileset: null, set: { clips: [{ name: 'idle', frames: [{ tile: 0 }], fps: 8, loop: 'loop' }], defaultClip: 'idle' } }),
    build: (e, name, data) => spriteAnimWith(e, buildSpriteAnimAsset(name), data),
    with: (e, a: SpriteAnimAsset, data) => spriteAnimWith(e, a, data),
    rename: (a, name) => ({ ...a, name, set: { ...a.set, name } }),
    add: (e, a) => e.addSpriteAnimAsset(a),
    save: (e, a) => e.saveSpriteAnimAsset(a),
    remove: (e, id) => e.removeSpriteAnimAsset(id),
  } satisfies AssetCodec<SpriteAnimAsset>,
  surface: {
    label: 'sound surface',
    list: e => e.surfaces,
    data: (_e, a: SurfaceAsset) => (({ id: _i, name: _n, ...rest }) => clone(rest))(a),
    example: () => (({ id: _i, name: _n, ...rest }) => rest)(buildSurfaceAsset('Surface')),
    build: (_e, name, data) => {
      const s = cleo.parseSurface({ ...clone(obj(data)), id: buildSurfaceAsset(name).id, name })
      if (!s) throw new Error('That is not a surface: {footsteps?: {...}, impacts?: {...}} (asset_read {kind:"surface", example:true}).')
      return s
    },
    with: (_e, a: SurfaceAsset, data) => {
      const s = cleo.parseSurface({ ...clone(obj(data)), id: a.id, name: a.name })
      if (!s) throw new Error('That is not a surface.')
      return s
    },
    rename: (a, name) => ({ ...a, name }),
    add: (e, a) => e.addSurface(a),
    save: (e, a) => e.saveSurface(a),
    remove: (e, id) => e.removeSurface(id),
  } satisfies AssetCodec<SurfaceAsset>,
  // A face: its controls (each the morphs, bone poses and other controls it moves), what it extends, its look and life.
  // Read back through the engine's tolerant parser, which keeps what it understands.
  face: {
    label: 'face',
    list: e => e.faces,
    data: (_e, a: FaceAsset) => (({ id: _i, name: _n, version: _v, ...rest }) => clone(rest))(a),
    example: () => ({ controls: { jawOpen: { morphs: [['jawOpen', 1]] }, blinkLeft: { morphs: [['eyeBlinkLeft', 1]] } } }),
    build: (_e, name, data) => {
      const f = readFaceAsset({ ...clone(obj(data)), id: buildFaceAsset(name).id, name })
      if (!f) throw new Error('That is not a face: {controls: {jawOpen: {morphs: [["jawOpen", 1]]}}, extends?} (asset_read {kind:"face", example:true}).')
      return f
    },
    with: (_e, a: FaceAsset, data) => {
      const f = readFaceAsset({ ...clone(obj(data)), id: a.id, name: a.name })
      if (!f) throw new Error('That is not a face.')
      return f
    },
    rename: (a, name) => ({ ...a, name }),
    add: (e, a) => e.addFace(a),
    save: (e, a) => e.saveFace(a),
    remove: (e, id) => e.removeFace(id),
  } satisfies AssetCodec<FaceAsset>,
  tileset: {
    label: 'tileset',
    list: e => e.tilesets,
    data: (e, a: TilesetAsset) => tilesetData(e, a),
    example: () => ({ texture: '<texture name>', tileWidth: 16, tileHeight: 16, margin: 0, spacing: 0, pixelsPerUnit: 16, tiles: {}, terrains: [], variantSets: [] }),
    build: (e, name, data) => {
      const d = obj(data)
      const tex = textureId(e, d.texture)
      const t = cleo.TextureManager.Instance.getTexture(tex)
      const w = t?.width ?? 0, h = t?.height ?? 0
      if (!(w > 0 && h > 0)) throw new Error(`The texture "${d.texture}" has no pixels yet (still loading?): try again in a moment.`)
      const { texture: _t, ...rest } = d
      const tile = d.tileWidth || d.tileHeight ? {} : atlasTileSize(tex, w, h)
      return normalizeTilesetAsset(buildTilesetAsset(name, tex, w, h, { ...tile, ...clone(rest) }))
    },
    with: (e, a: TilesetAsset, data) => {
      const d = obj(data)
      if (d.texture !== undefined && textureId(e, d.texture) !== a.textureId) throw new Error('A tileset keeps its atlas texture: make a new tileset for another image.')
      const { texture: _t, ...rest } = d
      // A new cut re-slices: the grid is re-derived and the tiles' metadata follows them (resliceTileset).
      const cut = Object.fromEntries(SLICING.filter(k => rest[k] !== undefined && JSON.stringify(rest[k]) !== JSON.stringify(a[k])).map(k => [k, rest[k]]))
      const sliced = Object.keys(cut).length ? resliceTileset(a, cut as Partial<TilesetAsset>) : a
      const others = Object.fromEntries(Object.entries(rest).filter(([k]) => !(SLICING as readonly string[]).includes(k)))
      return normalizeTilesetAsset({ ...sliced, ...clone(others), id: a.id, name: a.name, textureId: a.textureId, columns: sliced.columns, rows: sliced.rows })
    },
    rename: (a, name) => ({ ...a, name }),
    add: (e, a) => e.addTileset(a),
    save: (e, a) => e.saveTileset(a),
    remove: (e, id) => e.removeTileset(id),
  } satisfies AssetCodec<TilesetAsset>,
  terrainMaterial: {
    label: 'landscape material',
    list: e => e.terrainMaterials,
    data: (_e, a: TerrainMaterialAsset) => clone(a.material),
    example: () => new cleo.TerrainMaterial().serialize(),
    build: (_e, name, data) => buildTerrainMaterialAsset(cleo.TerrainMaterial.parse(clone(data)), name, ''),
    with: (_e, a: TerrainMaterialAsset, data) => {
      const tm = parseTerrainMaterialAsset({ ...a, material: clone(data) })
      return buildTerrainMaterialAsset(tm, a.name, a.thumbnail, a.id)
    },
    rename: (a, name) => ({ ...a, name }),
    add: (e, a) => e.addTerrainMaterial(a),
    save: (e, a) => e.updateTerrainMaterial(a.id, a),
    remove: (e, id) => e.removeTerrainMaterial(id),
  } satisfies AssetCodec<TerrainMaterialAsset>,
  animController: {
    label: 'animator',
    list: e => e.animControllers,
    data: (e, a: AnimControllerAsset) => controllerData(e, a),
    // `speed` reads the body's measured speed; a state plays a clip, or a blend space by name (fieldId, its axes
    // moved by parameters: fieldInputs).
    example: () => ({ rig: '<rig name>', machine: {
      parameters: [{ name: 'speed', type: 'variable', default: 0, variable: { nodeRef: 'bodied', varName: 'planarSpeed', varType: 'number', source: 'builtin' } }],
      states: [
        { name: 'Idle', clipName: 'Idle', loop: true, speed: 1 },
        { name: 'Move', clipName: '', fieldId: '<blend space name>', fieldInputs: { x: 'speed' }, loop: true, speed: 1 },
      ],
      transitions: [
        { from: 'Idle', to: 'Move', conditions: [{ param: 'speed', op: 'gt', value: 0.15 }], blendTime: 0.2 },
        { from: 'Move', to: 'Idle', conditions: [{ param: 'speed', op: 'lt', value: 0.1 }], blendTime: 0.25 },
      ],
      events: [],
    } }),
    build: (e, name, data) => controllerWith(e, buildControllerAsset(name), data),
    with: (e, a: AnimControllerAsset, data) => controllerWith(e, a, data),
    rename: (a, name) => ({ ...a, name }),
    add: (e, a) => e.addAnimController(a),
    // The library change re-embeds every live character playing it (EngineContext reembedLiveMachines).
    save: (e, a) => e.updateAnimController(a.id, a),
    remove: (e, id) => e.removeAnimController(id),
  } satisfies AssetCodec<AnimControllerAsset>,
  animationField: {
    label: 'blend space',
    list: e => e.animationFields,
    data: (e, a: AnimationFieldAsset) => fieldData(e, a),
    example: () => ({
      rig: '<rig name>', mode: '1d',
      xAxis: { name: 'Speed', min: 0, max: 8 },
      yAxis: { name: 'Direction', min: -180, max: 180, wrap: true },
      samples: [{ clipName: 'Walk', x: 1.5 }, { clipName: 'Jog', x: 4 }, { clipName: 'Sprint', x: 7 }],
    }),
    build: (e, name, data) => fieldWith(e, buildAnimationFieldAsset(name, ''), data),
    with: (e, a: AnimationFieldAsset, data) => fieldWith(e, a, data),
    rename: (a, name) => ({ ...a, name }),
    add: (e, a) => e.addAnimationField(a),
    // As the Blend Space tab saves: every character playing it takes the new copy (useAnimationFieldEditor).
    save: (e, a) => e.saveAnimationField(a),
    remove: (e, id) => e.removeAnimationField(id),
  } satisfies AssetCodec<AnimationFieldAsset>,
  motionDatabase: {
    label: 'motion database',
    list: e => e.motionDatabases,
    data: (e, a: MotionDatabaseAsset) => motionDatabaseData(e, a),
    example: () => ({
      rig: '<rig name>',
      entries: [{ clip: 'Walk Take', tags: ['walk'], mirror: true }, { clip: 'Idle Take', tags: ['idle'], ranges: [[1, 30]] }],
    }),
    build: (e, name, data) => motionDatabaseWith(e, buildMotionDatabaseAsset(name, ''), data),
    with: (e, a: MotionDatabaseAsset, data) => motionDatabaseWith(e, a, data),
    rename: (a, name) => ({ ...a, name }),
    add: (e, a) => e.addMotionDatabase(a),
    // As the tab saves: every state playing it takes the new copy through the library change.
    save: (e, a) => e.saveMotionDatabase(a),
    remove: (e, id) => e.removeMotionDatabase(id),
  } satisfies AssetCodec<MotionDatabaseAsset>,
  texture: {
    label: 'texture',
    importOnly: true,
    list: e => e.textures,
    data: (_e, a: TextureAsset) => ({ ...(isRenderTexture(a) ? { renderTexture: [a.source.width, a.source.height] } : {}), ...clone(a.settings) }),
    example: () => clone(DEFAULT_TEXTURE_SETTINGS),
    guide: () => 'A Render Texture (what a camera with an `output` draws into) is made with data {"renderTexture": [512, 512]}: a width and height in pixels.',
    makes: data => renderTextureSize(data) !== null,
    build: (e, name, data) => {
      const size = renderTextureSize(data)
      if (!size) throw new Error('A texture comes from an image: bring one in with asset_import, then asset_write its settings. A Render Texture is made with data {"renderTexture": [512, 512]}.')
      const id = freeTextureId(name, t => !!cleo.TextureManager.Instance.getTexture(t) || e.textures.some(x => x.id === t))
      const { renderTexture: _size, ...settings } = obj(data)
      return textureSettingsWith(buildRenderTextureAsset(id, name, ...size), settings)
    },
    with: (_e, a: TextureAsset, data) => {
      const { renderTexture, ...settings } = obj(data)
      if (renderTexture === undefined) return textureSettingsWith(a, settings)
      const size = renderTextureSize(data)
      if (!isRenderTexture(a) || !size) throw new Error('renderTexture is a Render Texture\'s [width, height]; a texture made from an image has the image\'s size.')
      return textureSettingsWith(withSource(a, { kind: 'renderTarget', width: size[0], height: size[1] }), settings)
    },
    rename: (a, name) => ({ ...a, name }),
    add: (e, a) => { if (isRenderTexture(a)) registerRenderTexture(a); e.addTextureAsset(a) },
    save: (e, a) => e.saveTexture(a),
    remove: () => {},
  } satisfies AssetCodec<TextureAsset>,
  sound: {
    label: 'sound',
    importOnly: true,
    list: e => e.soundSamples,
    data: (_e, a: SoundSampleAsset) => clone(a.settings),
    example: () => clone(cleo.DEFAULT_SOUND_SETTINGS),
    build: () => { throw new Error('A sound comes from an audio file: bring one in with asset_import, then asset_write its settings.') },
    with: (_e, a: SoundSampleAsset, data) => ({ ...a, settings: cleo.parseSoundSettings({ ...clone(a.settings), ...clone(obj(data)) }) }),
    rename: (a, name) => ({ ...a, name }),
    add: () => {},
    save: (e, a) => e.saveSoundSample(a),
    remove: () => {},
  } satisfies AssetCodec<SoundSampleAsset>,
}

// --- node links ------------------------------------------------------------------------------------------

export interface AssetLink {
  /** What links it, in an error: "a Music node". */
  takes: string
  fits(node: Node): boolean
  list(e: Engine): { id: string; name: string }[]
  /** Link `asset` to the node (null unlinks, keeping what the node holds). Returns the outline tag. */
  apply(e: Engine, node: Node, asset: { id: string; name: string } | null): string
  /** A refusal for this pairing beyond its type (a template that cannot be a player). */
  check?(e: Engine, asset: { id: string; name: string }): string | null
}

/**
 * What a node links by kind: scene_edit `assets` and asset_write `assignTo`. Each is the call Studio's own slot
 * makes when an asset is dropped on it, so the node gets its copy and the link that keeps it current.
 */
export const LINKS: Record<string, AssetLink> = {
  tileset: {
    takes: 'a sprite or animated sprite (a tilemap\'s layers name their own)',
    fits: n => n instanceof cleo.SpriteNode,
    list: e => e.tilesets,
    apply: (e, node, asset) => {
      const sprite = node as cleo.SpriteNode
      const full = asset ? e.tilesets.find(t => t.id === asset.id) ?? asset as TilesetAsset : null
      sprite.tileset = full ? toRuntimeTileset(full as TilesetAsset) : null
      if (full) sprite.tileIndex = 0
      e.eventEmitter.emit('TEXTURES_CHANGED')
      return `tileset=${asset?.name ?? 'none'}`
    },
  },
  sequence: {
    takes: 'a Sequence node',
    fits: n => n instanceof cleo.SequenceNode,
    list: e => e.sequences,
    apply: (e, node, asset) => { e.linkSequenceToNode(node as cleo.SequenceNode, asset?.id ?? null); return `sequence=${asset?.name ?? 'none'}` },
  },
  particleSystem: {
    takes: 'a Particle System node',
    fits: n => n instanceof cleo.ParticleSystemNode,
    list: e => e.particleSystems,
    apply: (e, node, asset) => { e.linkParticleSystemToNode(node as cleo.ParticleSystemNode, asset?.id ?? null); return `particles=${asset?.name ?? 'none'}` },
  },
  spriteEffect: {
    takes: 'a Sprite Effect node',
    fits: n => n instanceof cleo.SpriteEffectNode,
    list: e => e.spriteEffects,
    apply: (e, node, asset) => { e.linkSpriteEffectToNode(node as cleo.SpriteEffectNode, asset?.id ?? null); return `spriteEffect=${asset?.name ?? 'none'}` },
  },
  spriteAnim: {
    takes: 'an Animated Sprite',
    fits: n => n instanceof cleo.AnimatedSpriteNode,
    list: e => e.spriteAnimAssets,
    apply: (e, node, asset) => {
      e.linkSpriteAnimAssetToNode(node as cleo.AnimatedSpriteNode, asset?.id ?? null)
      e.eventEmitter.emit('TEXTURES_CHANGED')
      return `spriteAnim=${asset?.name ?? 'none'}`
    },
  },
  music: {
    takes: 'a Music node',
    fits: n => n instanceof cleo.MusicNode,
    list: e => e.musicAssets,
    apply: (e, node, asset) => { e.linkMusicAssetToNode(node as cleo.MusicNode, asset?.id ?? null); return `music=${asset?.name ?? 'none'}` },
  },
  dialogue: {
    takes: 'a Dialogue node',
    fits: n => n instanceof cleo.DialogueNode,
    list: e => e.dialogueAssets,
    apply: (e, node, asset) => { e.linkDialogueAssetToNode(node as cleo.DialogueNode, asset?.id ?? null); return `dialogue=${asset?.name ?? 'none'}` },
  },
  aiBrain: {
    takes: 'a Controller (its Source set to AI)',
    fits: n => n instanceof cleo.ControllerNode,
    list: e => e.aiBrains,
    apply: (e, node, asset) => { e.linkBrainToController(node as cleo.ControllerNode, asset?.id ?? null); return `brain=${asset?.name ?? 'none'}` },
  },
  surface: {
    takes: 'a Collider (or a 2D body)',
    fits: n => 'surface' in (n as any) && (n instanceof cleo.ColliderNode || n instanceof cleo.Body2DNode),
    list: e => e.surfaces,
    apply: (_e, node, asset) => { (node as any).surface = asset?.id ?? null; return `surface=${asset?.name ?? 'default'}` },
  },
  // A character's animator, as the inspector's Animator picker sets it: the node runs the shared one's copy (with every
  // blend space, mask, pose and motion database it names) and follows its edits. Unlinking keeps what it runs, as its
  // own machine.
  animController: {
    takes: 'a character (a model with a skeleton)',
    fits: n => n instanceof cleo.ModelNode && !!n.animator,
    list: e => e.animControllers,
    apply: (e, node, asset) => {
      const animator = (node as cleo.ModelNode).animator!
      const sm = animator.getStateMachine()
      const full = asset ? e.animControllers.find(c => c.id === asset.id) : undefined
      if (!full) {
        if (sm?.controllerId) { const { controllerId: _c, clipOverrides: _o, ...own } = sm; animator.setStateMachine(own) }
        return 'animator=own'
      }
      const libs = { animationFields: e.animationFields, boneMasks: e.boneMasks, poses: e.poseAssets, motionDatabases: e.motionDatabases }
      animator.setStateMachine(instantiateController(full, libs, sm?.controllerId === full.id ? sm.clipOverrides : undefined))
      return `animator=${full.name}`
    },
  },
  // Named by id like a surface: unlinking a Face node sets it back to Automatic (the face its models link).
  face: {
    takes: 'a Face node',
    fits: n => n instanceof cleo.FaceNode,
    list: e => e.faces,
    apply: (_e, node, asset) => { (node as cleo.FaceNode).asset = asset?.id ?? null; return `face=${asset?.name ?? 'Automatic'}` },
  },
  model: {
    takes: 'an Instanced Model',
    fits: n => n.nodeType === 'instancedModel',
    // Generated LOD levels are a model's own, never a model to draw.
    list: e => e.models.filter(m => !m.lodSource),
    check: (e, asset) => {
      const model = e.models.find(m => m.id === asset.id)
      const skinned = JSON.stringify(model?.nodeJson ?? {}).includes('"jointIndices"')
      return skinned ? `Model "${asset.name}" is skinned: an Instanced Model draws static models.` : null
    },
    apply: (e, node, asset) => {
      const model = asset ? e.models.find(m => m.id === asset.id) : null
      if (model) {
        setInstancedModelAsset(node as cleo.InstancedModelNode, model, { models: e.models, materials: e.materials })
        e.eventEmitter.emit('TEXTURES_CHANGED')
      }
      return `model=${model?.name ?? 'unchanged'}`
    },
  },
  playerTemplate: {
    takes: 'a Start Point',
    fits: n => n instanceof cleo.StartPointNode,
    list: e => e.templates,
    check: (e, asset) => {
      const t = e.templates.find(x => x.id === asset.id)
      const problem = t ? cleo.playerTemplateProblem(t.nodeJson) : null
      if (!problem) return null
      const fit = e.templates.filter(x => cleo.isPlayerTemplate(x.nodeJson)).map(x => x.name)
      return `Template "${asset.name}" cannot be a player: ${problem}. Templates a player can be made from: ${fit.join(', ') || 'none (make one from a Character and a player Controller)'}.`
    },
    apply: (_e, node, asset) => { (node as cleo.StartPointNode).templateId = asset?.id ?? null; return `playerTemplate=${asset?.name ?? 'none'}` },
  },
}

/** The asset a link names (by name or id), or null for an unlink; throws with the names there are. */
export function linkTarget(e: Engine, kind: string, ref: string | null, extra: readonly { id: string; name: string }[] = []): { id: string; name: string } | null {
  if (ref === null) return null
  const link = LINKS[kind]
  const list = [...link.list(e), ...extra]
  const found = list.find(a => a.id === ref) ?? byName(list, ref)
  if (!found) throw notFound(CODECS[kind]?.label ?? kind, ref, list)
  return found
}

// --- checking what the parsers kept -------------------------------------------------------------------------

/** What a value counts as when a parser leaves it out: nothing was lost. */
const isBlank = (v: unknown) => v === undefined || v === null || v === '' || v === false || v === 0
  || (Array.isArray(v) && v.length === 0) || (typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).length === 0)

/** Every key any object in `v` has, merged through arrays: the shape the parser's output allows. */
function shapeOf(v: unknown): unknown {
  if (Array.isArray(v)) {
    const items = v.map(shapeOf)
    const merged = items.reduce((a, b) => merge(a, b), undefined as unknown)
    return [merged]
  }
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, x] of Object.entries(v)) out[k] = shapeOf(x)
    return out
  }
  return v === undefined ? undefined : true
}

function merge(a: unknown, b: unknown): unknown {
  if (a === undefined) return b
  if (b === undefined) return a
  if (Array.isArray(a) && Array.isArray(b)) return [merge(a[0], b[0])]
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    const out: Record<string, unknown> = { ...(a as object) }
    for (const [k, x] of Object.entries(b)) out[k] = merge(out[k], x)
    return out
  }
  return a
}

/**
 * The fields of `input` that the kind's parser dropped (a misspelt key, one the format does not have): the
 * parsers repair what they cannot read, silently, so this is how an agent learns that "loops" was never "loop".
 * Values the parser normalized or clamped are fine; blank values left out are fine.
 */
export function droppedFields(input: unknown, kept: unknown): string[] {
  const out: string[] = []
  const walk = (inp: unknown, shape: unknown, path: string) => {
    if (Array.isArray(inp)) {
      const item = Array.isArray(shape) ? shape[0] : undefined
      if (item === undefined) return
      inp.forEach((x, i) => walk(x, item, `${path}.${i}`))
      return
    }
    if (!inp || typeof inp !== 'object') return
    if (!shape || typeof shape !== 'object' || Array.isArray(shape)) return
    const keys = Object.keys(shape as object)
    for (const [k, v] of Object.entries(inp)) {
      const at = path ? `${path}.${k}` : k
      if (!(k in (shape as object))) {
        if (isBlank(v)) continue
        const near = nearestNames(k, keys, 3)
        out.push(`${at}${near.length ? ` (did you mean ${near.join(', ')}?)` : ''}`)
      } else walk(v, (shape as Record<string, unknown>)[k], at)
    }
  }
  walk(input, shapeOf(kept), '')
  return out
}

// --- `set`: dotted paths into data ----------------------------------------------------------------------------

/**
 * Apply `set` to a copy of `data`: each key a dotted path ("sections.0.bars", "eventTracks.0.events.-" appends),
 * each value what goes there; null deletes (a key, or an array entry). The same grammar as scene_edit `props`.
 */
export function applySet(data: unknown, set: Record<string, unknown>): unknown {
  const root = clone(data ?? {}) as any
  for (const [path, value] of Object.entries(set)) {
    const parts = path.split('.').filter(Boolean)
    if (!parts.length) throw new Error('A `set` key is a dotted path, e.g. "tempo" or "sections.0.bars".')
    let at: any = root
    for (let i = 0; i < parts.length - 1; i++) {
      const key = Array.isArray(at) ? index(at, parts[i], path) : parts[i]
      if (at[key] === undefined || at[key] === null) at[key] = /^\d+$|^-$/.test(parts[i + 1]) ? [] : {}
      if (typeof at[key] !== 'object') throw new Error(`"${parts.slice(0, i + 1).join('.')}" is a ${typeof at[key]}, not an object or list: "${path}" cannot reach into it.`)
      at = at[key]
    }
    const last = parts[parts.length - 1]
    if (Array.isArray(at)) {
      if (last === '-') { if (value !== null) at.push(clone(value)); continue }
      const i = index(at, last, path)
      if (value === null) at.splice(i, 1)
      else at[i] = clone(value)
    } else if (value === null) delete at[last]
    else at[last] = clone(value)
  }
  return root
}

function index(list: unknown[], part: string, path: string): number {
  if (part === '-') return list.length
  if (!/^\d+$/.test(part)) throw new Error(`"${path}": "${part}" indexes a list, so it is a number (or "-" to append).`)
  const i = Number(part)
  if (i > list.length) throw new Error(`"${path}": the list has ${list.length} entries.`)
  return i
}
