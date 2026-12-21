import { cryptoRandomId } from './ids'
import { regenerateIds } from './nodeSubtree'
import { VfsEntry, VfsIndex, withAncestors, uniquePath, dirOf, stemOf, extOf } from './vfs'
import type { SceneMeta, SceneAssetData } from './sceneStorage'
import type { BundleData, BundleTexture, BundleAudio, BundleScan } from './bundle'
import type { ScriptAsset } from './scripts'
import type { MaterialAsset } from './materials'
import type { TerrainMaterialAsset } from './terrainMaterials'
import type { Template } from './templates'
import type { ModelAsset } from './models'
import type { AnimationAsset } from './animationAssets'
import type { RigAsset } from './rigAssets'
import type { AnimationFieldAsset } from './animationFields'
import type { AudioSourceAsset } from './audioSources'
import type { SoundSampleAsset } from './soundSamples'
import type { TilesetAsset } from './tilesets'
import type { AiBrainAsset } from './aiBrains'
import type { ParticleSystemAsset } from './particleSystems'
import type { SpriteEffectAsset } from './spriteEffects'
import type { MotionDatabaseAsset } from './motionDatabases'
import type { SequenceAsset } from './sequenceAssets'
import type { SurfaceAsset } from './surfaces'
import type { FaceAsset } from './faces'
import type { MusicAsset } from './musicAssets'
import type { DialogueAsset } from './dialogueAssets'
import type { LandscapeGeometryAsset } from './landscapeGeometry'
import type { SpriteAnimAsset } from './spriteAnimAssets'
import type { AnimControllerAsset } from './animationControllers'
import type { BoneMaskAsset } from './boneMasks'
import type { PoseAsset } from './poseAssets'
import type { ScanAsset } from './scanAssets'
import type { VideoAsset } from './videoAssets'
import { deepClone } from '@cleo/app-kit/utils/deepClone'
import { isBinaryPayload } from './binaryPayload'

// Pure merge logic for importing a bundle alongside an existing project (the "Merge", not "Replace",
// path). An imported id that collides with a local one is re-minted, and every cross-reference to it is
// rewritten. Imported scene node ids are regenerated wholesale — the published script registry keys on
// node id, so they must never collide with a local scene's. Deterministic and engine-free.

/** What the caller knows about the local project, so collisions can be detected. */
export interface LocalState {
  materialIds: Set<string>
  terrainMaterialIds: Set<string>
  templateIds: Set<string>
  modelIds: Set<string>
  scriptIds: Set<string>
  animationFieldIds: Set<string>
  animationIds: Set<string>
  rigIds: Set<string>
  tilesetIds: Set<string>
  aiBrainIds: Set<string>
  particleSystemIds: Set<string>
  /** Optional: a caller from before sprite effects has none, and nothing re-mints. */
  spriteEffectIds?: Set<string>
  /** Optional: a caller from before motion databases has none, and nothing re-mints. */
  motionDatabaseIds?: Set<string>
  sequenceIds: Set<string>
  surfaceIds: Set<string>
  /** Optional: a caller from before faces were assets has none, and nothing re-mints. */
  faceIds?: Set<string>
  musicIds: Set<string>
  dialogueIds: Set<string>
  /** Optional: a caller from before sprite animations has none, and nothing re-mints. */
  spriteAnimIds?: Set<string>
  /** Optional: a caller from before Landscape Geometry has none, and nothing re-mints. */
  landscapeGeometryIds?: Set<string>
  /** Optional: a caller from before scans has none, and nothing re-mints. */
  pointCloudIds?: Set<string>
  splatIds?: Set<string>
  volumeScanIds?: Set<string>
  /** Optional: a caller from before videos has none, and nothing re-mints. */
  videoIds?: Set<string>
  animControllerIds: Set<string>
  boneMaskIds: Set<string>
  poseAssetIds: Set<string>
  sceneIds: Set<string>
  sceneNames: Set<string>
  /** Local stored textures, id -> {size,mime}, for reuse-vs-remint decisions. */
  textures: Map<string, { size: number; mime: string }>
  /** The same, for audio payloads. */
  audio: Map<string, { size: number; mime: string }>
  audioSourceIds: Set<string>
  soundSampleIds: Set<string>
  vfsPaths: Set<string>
  vfsFolders: Set<string>
}

export interface MergeResult {
  materials: MaterialAsset[]
  terrainMaterials: TerrainMaterialAsset[]
  templates: Template[]
  models: ModelAsset[]
  scripts: ScriptAsset[]
  animationFields: AnimationFieldAsset[]
  animations: AnimationAsset[]
  rigs: RigAsset[]
  tilesets: TilesetAsset[]
  aiBrains: AiBrainAsset[]
  particleSystems: ParticleSystemAsset[]
  spriteEffects: SpriteEffectAsset[]
  motionDatabases: MotionDatabaseAsset[]
  sequences: SequenceAsset[]
  surfaces: SurfaceAsset[]
  faces: FaceAsset[]
  musicAssets: MusicAsset[]
  dialogueAssets: DialogueAsset[]
  landscapeGeometries: LandscapeGeometryAsset[]
  pointClouds: ScanAsset[]
  splatAssets: ScanAsset[]
  volumeScanAssets: ScanAsset[]
  videoAssets: VideoAsset[]
  /** The scans' payloads and the videos' files, under their records' (possibly re-minted) ids. */
  scans: BundleScan[]
  spriteAnimAssets: SpriteAnimAsset[]
  animControllers: AnimControllerAsset[]
  boneMasks: BoneMaskAsset[]
  poseAssets: PoseAsset[]
  /** New scene entries + their blobs (project bundles only). */
  scenes: { meta: SceneMeta; data: SceneAssetData }[]
  /** Imported textures to add (ids possibly re-minted); reused-identical textures are omitted. */
  textures: BundleTexture[]
  /** The same, for audio payloads and the two record halves. */
  audio: BundleAudio[]
  audioSources: AudioSourceAsset[]
  soundSamples: SoundSampleAsset[]
  /** Folders to union into the VFS, and entries to append (assetId remapped, path de-duplicated). */
  vfsFolders: string[]
  vfsEntries: VfsEntry[]
}

export type Remaps = {
  tex: Map<string, string>
  mat: Map<string, string>
  tmat: Map<string, string>
  tpl: Map<string, string>
  model: Map<string, string>
  script: Map<string, string>
  afield: Map<string, string>
  anim: Map<string, string>
  rig: Map<string, string>
  tileset: Map<string, string>
  brain: Map<string, string>
  vfx: Map<string, string>
  sfx: Map<string, string>
  mdb: Map<string, string>
  seq: Map<string, string>
  surface: Map<string, string>
  face: Map<string, string>
  music: Map<string, string>
  dialogue: Map<string, string>
  landscapeGeometry: Map<string, string>
  /** Optional: a caller from before scans (the prefab installer, which carries none) has none, and nothing moves. */
  pointCloud?: Map<string, string>
  splats?: Map<string, string>
  volumeScan?: Map<string, string>
  video?: Map<string, string>
  spriteAnim: Map<string, string>
  ctrl: Map<string, string>
  mask: Map<string, string>
  pose: Map<string, string>
  audio: Map<string, string>
  sound: Map<string, string>
}

const sub = (m: ReadonlyMap<string, string>, v: any): any => (typeof v === 'string' && m.has(v) ? m.get(v)! : v)
const NO_REMAP: ReadonlyMap<string, string> = new Map()

/** What a video's picture is named in a texture slot (engine core/assets/videoSources.ts VIDEO_TEXTURE_PREFIX). */
const VIDEO_TEXTURE = 'video:'

/** A texture slot's id through the re-mints: `video:<id>` follows its video's, any other id its texture's. */
function subTexture(r: Remaps, v: any): any {
  if (typeof v === 'string' && v.startsWith(VIDEO_TEXTURE)) {
    const id = v.slice(VIDEO_TEXTURE.length)
    return r.video?.has(id) ? VIDEO_TEXTURE + r.video.get(id)! : v
  }
  return sub(r.tex, v)
}

/**
 * Recursively rewrite every id reference inside a serialized object (asset record or scene tree) using
 * the remap tables. Handles: texture maps (`textures` slot→id), top-level `textureId`/`displacementMap`,
 * `materialId` (terrain layer → terrain-material), `materialIds[]` (model → materials), `modelId` (foliage),
 * and node `variables` links (__materialId/__modelId/__templateId/__screenMaterialIds).
 */
export function remapDeep(obj: any, r: Remaps): void {
  if (!obj || typeof obj !== 'object') return
  // Vertex buffers carry no ids. Skipping them is what keeps a merge from walking every float in the
  // project — and from calling Object.keys on a typed array. See utils/binaryPayload.
  if (isBinaryPayload(obj)) return
  if (Array.isArray(obj)) { obj.forEach(o => remapDeep(o, r)); return }

  for (const key of Object.keys(obj)) {
    const val = obj[key]
    if (isBinaryPayload(val)) continue
    // A slot showing a video names `video:<id>`, which follows the video's re-mint (subTexture).
    if (key === 'textures' && val && typeof val === 'object' && !Array.isArray(val)) {
      for (const slot of Object.keys(val)) val[slot] = subTexture(r, val[slot])
      continue
    }
    // A lit particle emitter's normal and ORM maps sit beside its `textureId`.
    if (key === 'textureId' || key === 'displacementMap' || key === 'normalTextureId' || key === 'ormTextureId'
        || key === 'sixWayPositiveTextureId' || key === 'sixWayNegativeTextureId'
        // A sprite effect's surface atlas, and its stain's colour atlas.
        || key === 'albedoTextureId' || key === 'colorTextureId') { obj[key] = subTexture(r, val); continue }
    if (key === 'materialId') { obj[key] = sub(r.tmat, val); continue } // terrain layer → terrain material
    // A landscape-material SLOT's link to the plain Material asset its surface came from. A key of its
    // own precisely because `materialId` above means a TERRAIN material.
    if (key === 'surfaceMaterialId') { obj[key] = sub(r.mat, val); continue }
    // A weather volume's link to the Material asset its snow is drawn with. The `snowMaterial` beside it
    // is the embedded copy, walked on only for the textures it names.
    if (key === 'snowMaterialId') { obj[key] = sub(r.mat, val); continue }
    // A Water node's link to the Water material its surface is drawn with.
    if (key === 'waterMaterialId') { obj[key] = sub(r.mat, val); continue }
    // A Skybox's panorama texture.
    if (key === 'panoramaId') { obj[key] = subTexture(r, val); continue }
    // An Element Model's link to the Material asset an element type is drawn with.
    if (key === 'elementMaterialId') { obj[key] = sub(r.mat, val); continue }
    // A material instance's parent, and the texture ids its overrides name (utils/materialInstances.ts).
    if (key === 'instance' && val && typeof val === 'object' && typeof val.parentMaterialId === 'string') {
      val.parentMaterialId = sub(r.mat, val.parentMaterialId)
      for (const k of Object.keys(val.overrides ?? {}))
        if (k.startsWith('textures.')) val.overrides[k] = subTexture(r, val.overrides[k])
      continue
    }
    if (key === 'materialIds' && Array.isArray(val)) { obj[key] = val.map((x: any) => sub(r.mat, x)); continue }
    // 'meshId' is the legacy spelling of 'modelId'; both point at a model asset.
    if (key === 'modelId' || key === 'meshId') { obj[key] = sub(r.model, val); continue }
    // An animation state's link to its blend-space asset. Its EMBEDDED copy of the field is inline data,
    // not a reference, and must not be remapped.
    if (key === 'fieldId') { obj[key] = sub(r.afield, val); continue }
    // A controller's link to the AI brain asset it copied. Only the LINK moves: the machine, goals and
    // fuzzy model beside it are the embedded copy, which is inline data and must not be remapped.
    if (key === 'brainId') { obj[key] = sub(r.brain, val); continue }
    // A particle node's link to the `.vfx` asset it copied. Same split as `brainId`: the `system` beside
    // it is the embedded copy, walked on only so its emitters' texture and model links follow re-mints.
    if (key === 'particleSystemId') { obj[key] = sub(r.vfx, val); continue }
    // A Sprite Effect node's link to the `.spritefx` it copied; its embedded effect is walked on for its textures.
    if (key === 'spriteEffectId') { obj[key] = sub(r.sfx, val); continue }
    // A motion state's link to the `.motiondb` it embeds.
    if (key === 'databaseId') { obj[key] = sub(r.mdb, val); continue }
    if (key === 'databaseIds' && Array.isArray(val)) { obj[key] = val.map((x: any) => sub(r.mdb, x)); continue }
    // A Sequence node's link to the `.sequence` asset it copied. The `sequence` beside it is the embedded
    // copy: its slots name scene nodes, not assets, so nothing in it is remapped here.
    if (key === 'sequenceId') { obj[key] = sub(r.seq, val); continue }
    // A Music node's link to the `.music` asset it copied. The music beside it is the embedded copy, walked on so
    // its stems' and stingers' samples follow their re-mints.
    if (key === 'musicId') { obj[key] = sub(r.music, val); continue }
    // A Dialogue node's link to the `.dialogue` asset it copied; its lines' voices are walked on beside it.
    if (key === 'dialogueId') { obj[key] = sub(r.dialogue, val); continue }
    // A landscape's link to its Landscape Geometry asset (terrain.link), and a geometry's default landscape material.
    if (key === 'landscapeGeometryId') { obj[key] = sub(r.landscapeGeometry, val); continue }
    if (key === 'defaultMaterialId') { obj[key] = sub(r.tmat, val); continue }
    // A Point Cloud's and a Gaussian Splats node's scan, by id.
    if (key === 'pointCloudId') { obj[key] = sub(r.pointCloud ?? NO_REMAP, val); continue }
    if (key === 'splatsId') { obj[key] = sub(r.splats ?? NO_REMAP, val); continue }
    if (key === 'volumeId') { obj[key] = sub(r.volumeScan ?? NO_REMAP, val); continue }
    if (key === 'volumeSequence' && Array.isArray(val)) { obj[key] = val.map(id => sub(r.volumeScan ?? NO_REMAP, id)); continue }
    // A Video's and a UI Video's video, by id.
    if (key === 'videoId') { obj[key] = sub(r.video ?? NO_REMAP, val); continue }
    // An Animated Sprite's link to the `.spriteanim` asset it copied, and that copy's own id (the asset's).
    if (key === 'animationSetId') { obj[key] = sub(r.spriteAnim, val); continue }
    if (key === 'animationSet' && val && typeof val === 'object' && typeof (val as any).id === 'string') {
      ;(val as any).id = sub(r.spriteAnim, (val as any).id)
      continue
    }
    // What a collider, water, a landscape surface or a Footsteps node is made of: a sound surface, by id. Only a
    // string: a water column's `surface` is its height.
    if ((key === 'surface' || key === 'soundSurface' || key === 'groundSoundSurface' || key === 'fallbackSurface') && typeof val === 'string') {
      obj[key] = sub(r.surface, val); continue
    }
    // The face a placed model's morphs follow, on the root of its subtree (any node may carry one).
    if (key === 'faceAsset') { obj[key] = sub(r.face, val); continue }
    // A Face node's payload is an OBJECT, `{ asset, blink, eyeMovement, held }`, and only `asset` names a face; anywhere
    // else a `face` names one only as a string (a skeleton's default face), and anything else under that key is data.
    if (key === 'face') {
      if (typeof val === 'string') { obj[key] = sub(r.face, val); continue }
      if (obj.type === 'face' && val && typeof val === 'object') {
        if (typeof val.asset === 'string') val.asset = sub(r.face, val.asset)
        continue
      }
    }
    // A node machine's link to the animation controller it was instantiated from — the machine beside it
    // is the embedded copy and is remapped only for the references inside it.
    if (key === 'controllerId') { obj[key] = sub(r.ctrl, val); continue }
    // A machine layer's or slot's bone mask asset.
    if (key === 'maskId') { obj[key] = sub(r.mask, val); continue }
    // A rig's postures (RigAsset.retargetPostures): keyed BY SOURCE RIG ID, each naming a pose asset. Keys and
    // values both follow their re-mints, or the posture is silently lost (or applied to a stranger's pose).
    if (key === 'retargetPostures' && val && typeof val === 'object' && !Array.isArray(val)) {
      obj[key] = Object.fromEntries(Object.entries(val).map(([source, posture]: [string, any]) => [
        sub(r.rig, source), posture && typeof posture === 'object' ? { ...posture, assetId: sub(r.pose, posture.assetId) } : posture,
      ]))
      continue
    }
    // A state's stored pose: `{ assetId, poseId }`. Only `assetId` names an asset (the pose asset);
    // `poseId` is local to it. Handled as a pair because a bare `assetId` key means something else
    // elsewhere (an animation clip's shared `.anim` link) and must not be remapped as a pose.
    if (key === 'poseRef' && val && typeof val === 'object') {
      ;(val as any).assetId = sub(r.pose, (val as any).assetId)
      continue
    }
    // A pose variant's link to its base: the same pair, the asset half re-minted.
    if (key === 'baseRef' && val && typeof val === 'object' && typeof (val as any).poseId === 'string') {
      ;(val as any).assetId = sub(r.pose, (val as any).assetId)
      continue
    }
    // A tilemap layer's tileset link and the id on the embedded tileset copy must move together: the layer
    // looks its tileset up by id in the map's own embedded table.
    if (key === 'tilesetId') { obj[key] = sub(r.tileset, val); continue }
    // A model's or animation's link to the shared skeleton it uses.
    if (key === 'rigId') { obj[key] = sub(r.rig, val); continue }
    // A template variant's link to the template it is based on (utils/templateVariants.ts).
    if (key === 'baseTemplateId') { obj[key] = sub(r.tpl, val); continue }
    // A Start Point's link to the template its player is made from (`playerSpawn` in a scene saved before the rename).
    if ((key === 'startPoint' || key === 'playerSpawn') && val && typeof val === 'object') {
      if (typeof (val as any).templateId === 'string') (val as any).templateId = sub(r.tpl, (val as any).templateId)
      continue
    }
    // A SoundNode's link to the sample it plays, and a SoundSampleAsset's link to its audio file. Both
    // are plain string references, so one branch each is all they need.
    if (key === 'sampleId') { obj[key] = sub(r.sound, val); continue }
    if (key === 'audioId') { obj[key] = sub(r.audio, val); continue }
    if (key === 'audioIds' && Array.isArray(val)) { obj[key] = val.map((x: any) => sub(r.audio, x)); continue }
    // A model's links to the shared `.anim` assets it plays. Missing here meant a merged bundle re-minted
    // every animation id and left each model pointing at the OLD ones — the clips silently stopped
    // resolving, and the reference graph reported them as broken.
    if (key === 'animationIds' && Array.isArray(val)) { obj[key] = val.map((x: any) => sub(r.anim, x)); continue }
    if (key === 'soundIds' && Array.isArray(val)) { obj[key] = val.map((x: any) => sub(r.sound, x)); continue }
    if (key === 'tilesets' && Array.isArray(val)) {
      for (const ts of val) if (ts && typeof ts === 'object') { ts.id = sub(r.tileset, ts.id); remapDeep(ts, r) }
      continue
    }
    // A sprite embeds ONE tileset under the singular key, which the array branch above never matches.
    // Skipping it leaves the embedded copy on the old id and the sprite draws nothing.
    if (key === 'tileset' && val && typeof val === 'object') {
      ;(val as any).id = sub(r.tileset, (val as any).id)
      remapDeep(val, r)
      continue
    }
    if (key === 'variables' && val && typeof val === 'object') {
      remapVariables(val, r)
      continue
    }
    // A script's asset fields (`skin: Material`), each `{ $asset, id }` or a list of them: the id moves with
    // its asset. Nothing else in a node's field values names an asset.
    if (key === 'scriptVars' && val && typeof val === 'object') {
      const table: Record<string, Map<string, string>> = { material: r.mat, texture: r.tex, sound: r.sound, tileset: r.tileset }
      const one = (v: any) => { if (v && typeof v === 'object' && typeof v.$asset === 'string' && table[v.$asset]) v.id = sub(table[v.$asset], v.id) }
      for (const name of Object.keys(val)) Array.isArray(val[name]) ? val[name].forEach(one) : one(val[name])
      continue
    }
    remapDeep(val, r)
  }
}

/** Rewrite the asset-link node variables in a serialized `variables` map. */
function remapVariables(vars: any, r: Remaps): void {
  const one = (name: string, m: Map<string, string>) => {
    const entry = vars[name]
    if (entry && typeof entry.value === 'string') entry.value = sub(m, entry.value)
  }
  one('__materialId', r.mat)
  one('__modelId', r.model)
  one('__meshId', r.model) // pre-rename spelling, still present in unmigrated bundles
  one('__templateId', r.tpl)
  one('__scriptId', r.script)

  // The two JSON-STRING id lists: `__screenMaterialIds` (a camera's post passes, written by
  // setScreenMaterialIds as `JSON.stringify(ids)`) and `__materialIds` (one material per submesh of a
  // merged model). Both are strings, not arrays, so an `Array.isArray` guard silently skips them.
  list('__materialIds', r.mat)
  list('__screenMaterialIds', r.mat)

  function list(name: string, m: Map<string, string>): void {
    const entry = vars[name]
    if (!entry) return
    // Written as a JSON string; an older bundle may hold a real array. Remap either, in place.
    if (Array.isArray(entry.value)) { entry.value = entry.value.map((x: any) => (typeof x === 'string' ? sub(m, x) : x)); return }
    if (typeof entry.value !== 'string') return
    try {
      const ids = JSON.parse(entry.value)
      if (!Array.isArray(ids)) return
      entry.value = JSON.stringify(ids.map((x: any) => (typeof x === 'string' ? sub(m, x) : x)))
    } catch { /* corrupt list: leave it rather than replace it with something invented */ }
  }
}

/**
 * Rewrite, in place, what a face names through `r`: the face it extends, and the pose asset each of its controls' bone
 * poses was taken from. Field by field rather than through remapDeep: a face's controls are keyed by control NAME.
 */
export function remapFace(face: FaceAsset, r: Remaps): FaceAsset {
  if (typeof face.extends === 'string') face.extends = sub(r.face, face.extends)
  for (const control of Object.values(face.controls ?? {}))
    for (const pose of control?.poses ?? []) if (pose.ref) pose.ref = { ...pose.ref, asset: sub(r.pose, pose.ref.asset) }
  return face
}

/** A texture id that is free locally, else a fresh one; records the remap when it changes. */
function textureIdFor(t: BundleTexture, local: LocalState, r: Remaps): { keep: boolean; row: BundleTexture } {
  const existing = local.textures.get(t.id)
  if (!existing) return { keep: true, row: t } // id free — import as-is
  // Same id already present: reuse it when it looks identical, else re-mint.
  if (existing.size === t.bytes.byteLength && existing.mime === t.mime) return { keep: false, row: t }
  const newId = cryptoRandomId()
  r.tex.set(t.id, newId)
  return { keep: true, row: { ...t, id: newId } }
}

/** A scene/asset name not already taken locally, suffixing " (2)", " (3)", … */
function uniqueName(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base
  let n = 2
  while (taken.has(`${base} (${n})`)) n++
  return `${base} (${n})`
}

export function planMerge(bundle: BundleData, local: LocalState): MergeResult {
  // Deep-clone: the caller may still hold the parsed bundle. structuredClone, not a JSON round trip —
  // an imported bundle's model library can exceed the maximum string length. See utils/deepClone.
  const data = deepClone({
    manifest: bundle.manifest, scenes: bundle.scenes, libraries: bundle.libraries, vfs: bundle.vfs,
  }) as Omit<BundleData, 'textures'>
  // Textures are deliberately left out of that clone; keep the originals and remap their ids apart.
  const r: Remaps = { tex: new Map(), mat: new Map(), tmat: new Map(), tpl: new Map(), model: new Map(), script: new Map(), afield: new Map(), anim: new Map(), rig: new Map(), tileset: new Map(), brain: new Map(), vfx: new Map(), sfx: new Map(), mdb: new Map(), seq: new Map(), surface: new Map(), face: new Map(), music: new Map(), dialogue: new Map(), landscapeGeometry: new Map(), pointCloud: new Map(), splats: new Map(), volumeScan: new Map(), video: new Map(), spriteAnim: new Map(), ctrl: new Map(), mask: new Map(), pose: new Map(), audio: new Map(), sound: new Map() }

  // 1) Textures first, so their remaps are known before rewriting references.
  const textures: BundleTexture[] = []
  for (const t of bundle.textures) {
    const { keep, row } = textureIdFor(t, local, r)
    if (keep) textures.push(row)
  }

  // 1b) Audio payloads, on the same reuse-vs-remint rule as the textures above: an identical file
  // already stored under that id is reused rather than duplicated.
  const audio: BundleAudio[] = []
  for (const a of (bundle.audio ?? [])) {
    const existing = local.audio.get(a.id)
    if (!existing) { audio.push(a); continue }
    if (existing.size === a.bytes.byteLength && existing.mime === a.mime) continue // identical: reuse
    const newId = cryptoRandomId()
    r.audio.set(a.id, newId)
    audio.push({ ...a, id: newId })
  }

  // 2) Re-mint colliding asset ids.
  for (const m of data.libraries.materials) if (local.materialIds.has(m.id)) r.mat.set(m.id, cryptoRandomId())
  for (const m of data.libraries.terrainMaterials) if (local.terrainMaterialIds.has(m.id)) r.tmat.set(m.id, cryptoRandomId())
  for (const t of data.libraries.templates) if (local.templateIds.has(t.id)) r.tpl.set(t.id, cryptoRandomId())
  for (const m of data.libraries.models) if (local.modelIds.has(m.id)) r.model.set(m.id, cryptoRandomId())
  for (const s of data.libraries.scripts ?? []) if (local.scriptIds.has(s.id)) r.script.set(s.id, cryptoRandomId())
  for (const f of data.libraries.animationFields ?? []) if (local.animationFieldIds.has(f.id)) r.afield.set(f.id, cryptoRandomId())
  for (const a of data.libraries.animations ?? []) if (local.animationIds.has(a.id)) r.anim.set(a.id, cryptoRandomId())
  for (const g of data.libraries.rigs ?? []) if (local.rigIds.has(g.id)) r.rig.set(g.id, cryptoRandomId())
  for (const t of data.libraries.tilesets ?? []) if (local.tilesetIds.has(t.id)) r.tileset.set(t.id, cryptoRandomId())
  for (const b of data.libraries.aiBrains ?? []) if (local.aiBrainIds.has(b.id)) r.brain.set(b.id, cryptoRandomId())
  for (const p of data.libraries.particleSystems ?? []) if (local.particleSystemIds.has(p.id)) r.vfx.set(p.id, cryptoRandomId())
  for (const e of data.libraries.spriteEffects ?? []) if (local.spriteEffectIds?.has(e.id)) r.sfx.set(e.id, cryptoRandomId())
  for (const d of data.libraries.motionDatabases ?? []) if (local.motionDatabaseIds?.has(d.id)) r.mdb.set(d.id, cryptoRandomId())
  for (const q of data.libraries.sequences ?? []) if (local.sequenceIds.has(q.id)) r.seq.set(q.id, cryptoRandomId())
  for (const s of data.libraries.surfaces ?? []) if (local.surfaceIds.has(s.id)) r.surface.set(s.id, cryptoRandomId())
  for (const f of data.libraries.faces ?? []) if (local.faceIds?.has(f.id)) r.face.set(f.id, cryptoRandomId())
  for (const m of data.libraries.musicAssets ?? []) if (local.musicIds?.has(m.id)) r.music.set(m.id, cryptoRandomId())
  for (const d of data.libraries.dialogueAssets ?? []) if (local.dialogueIds?.has(d.id)) r.dialogue.set(d.id, cryptoRandomId())
  for (const g of data.libraries.landscapeGeometries ?? []) if (local.landscapeGeometryIds?.has(g.id)) r.landscapeGeometry.set(g.id, cryptoRandomId())
  const pointCloudRemap = r.pointCloud!, splatRemap = r.splats!
  for (const p of data.libraries.pointClouds ?? []) if (local.pointCloudIds?.has(p.id)) pointCloudRemap.set(p.id, cryptoRandomId())
  for (const s of data.libraries.splatAssets ?? []) if (local.splatIds?.has(s.id)) splatRemap.set(s.id, cryptoRandomId())
  const volumeScanRemap = r.volumeScan!
  for (const v of data.libraries.volumeScanAssets ?? []) if (local.volumeScanIds?.has(v.id)) volumeScanRemap.set(v.id, cryptoRandomId())
  const videoRemap = r.video!
  for (const v of data.libraries.videoAssets ?? []) if (local.videoIds?.has(v.id)) videoRemap.set(v.id, cryptoRandomId())
  for (const a of data.libraries.spriteAnimAssets ?? []) if (local.spriteAnimIds?.has(a.id)) r.spriteAnim.set(a.id, cryptoRandomId())
  for (const c of data.libraries.animControllers ?? []) if (local.animControllerIds.has(c.id)) r.ctrl.set(c.id, cryptoRandomId())
  for (const m of data.libraries.boneMasks ?? []) if (local.boneMaskIds.has(m.id)) r.mask.set(m.id, cryptoRandomId())
  for (const p of data.libraries.poseAssets ?? []) if (local.poseAssetIds.has(p.id)) r.pose.set(p.id, cryptoRandomId())
  // An audio source's record id must follow its PAYLOAD's re-mint, not get an independent one, or the
  // record would point at a file that is not there. Only a record with no payload (its bytes reused
  // above, or missing) falls through to the collision check.
  for (const a of data.libraries.audioSources ?? []) {
    if (r.audio.has(a.id)) continue
    if (local.audioSourceIds.has(a.id)) r.audio.set(a.id, cryptoRandomId())
  }
  for (const s of data.libraries.soundSamples ?? []) if (local.soundSampleIds.has(s.id)) r.sound.set(s.id, cryptoRandomId())

  // 3) Apply the id re-mints to the asset records' own ids, then rewrite all references within them.
  const materials = data.libraries.materials.map(m => ({ ...m, id: sub(r.mat, m.id) }))
  const terrainMaterials = data.libraries.terrainMaterials.map(m => ({ ...m, id: sub(r.tmat, m.id) }))
  const templates = data.libraries.templates.map(t => ({ ...t, id: sub(r.tpl, t.id) }))
  const models = data.libraries.models.map(m => ({ ...m, id: sub(r.model, m.id) }))
  const scripts = (data.libraries.scripts ?? []).map(s => ({ ...s, id: sub(r.script, s.id) }))
  const animationFields = (data.libraries.animationFields ?? []).map(f => ({ ...f, id: sub(r.afield, f.id) }))
  const animations = (data.libraries.animations ?? []).map(a => ({ ...a, id: sub(r.anim, a.id) }))
  const rigs = (data.libraries.rigs ?? []).map(g => ({ ...g, id: sub(r.rig, g.id) }))
  const tilesets = (data.libraries.tilesets ?? []).map(t => ({ ...t, id: sub(r.tileset, t.id) }))
  const aiBrains = (data.libraries.aiBrains ?? []).map(b => ({ ...b, id: sub(r.brain, b.id) }))
  const particleSystems = (data.libraries.particleSystems ?? []).map(p => ({ ...p, id: sub(r.vfx, p.id) }))
  const spriteEffects = (data.libraries.spriteEffects ?? []).map(e => ({ ...e, id: sub(r.sfx, e.id) }))
  const motionDatabases = (data.libraries.motionDatabases ?? []).map(d => ({ ...d, id: sub(r.mdb, d.id) }))
  const sequences = (data.libraries.sequences ?? []).map(q => ({ ...q, id: sub(r.seq, q.id) }))
  // A surface's footstep and impact samples follow their re-mints through remapDeep's `sampleId` branch.
  const surfaces = (data.libraries.surfaces ?? []).map(s => ({ ...s, id: sub(r.surface, s.id) }))
  for (const s of surfaces) remapDeep(s, r)
  // A face names the face it extends and, in its controls' bone poses, the pose assets they came from (remapFace).
  const faces = (data.libraries.faces ?? []).map(f => remapFace({ ...f, id: sub(r.face, f.id) }, r))
  // A piece of music's stems and stingers follow their samples' re-mints through the `sampleId` branch.
  const musicAssets = (data.libraries.musicAssets ?? []).map(m => ({ ...m, id: sub(r.music, m.id) }))
  for (const m of musicAssets) remapDeep(m, r)
  // A dialogue's line voices follow their samples' re-mints through the `sampleId` branch.
  const dialogueAssets = (data.libraries.dialogueAssets ?? []).map(d => ({ ...d, id: sub(r.dialogue, d.id) }))
  for (const d of dialogueAssets) remapDeep(d, r)
  // A geometry names its default landscape material, which follows that material's re-mint.
  const landscapeGeometries = (data.libraries.landscapeGeometries ?? []).map(g => ({ ...g, id: sub(r.landscapeGeometry, g.id) }))
  for (const g of landscapeGeometries) remapDeep(g, r)
  // A scan names nothing; only its own id moves, and its payload's with it (the payloads were left out of the clone,
  // as the textures were: they are kept as they are, and only their ids change).
  const pointClouds = (data.libraries.pointClouds ?? []).map(p => ({ ...p, id: sub(pointCloudRemap, p.id) }))
  const splatAssets = (data.libraries.splatAssets ?? []).map(s => ({ ...s, id: sub(splatRemap, s.id) }))
  const volumeScanAssets = (data.libraries.volumeScanAssets ?? []).map(v => ({ ...v, id: sub(volumeScanRemap, v.id) }))
  // A video names nothing either; its file is a scan payload of kind 'video'.
  const videoAssets = (data.libraries.videoAssets ?? []).map(v => ({ ...v, id: sub(videoRemap, v.id) }))
  const scans = (bundle.scans ?? []).map(s => ({
    ...s,
    id: sub(s.kind === 'splats' ? splatRemap : s.kind === 'volumeScan' ? volumeScanRemap : s.kind === 'video' ? videoRemap : pointCloudRemap, s.id),
  }))
  // A sprite animation's set carries its id too, and its tileset link follows through the `tilesetId` branch.
  const spriteAnimAssets = (data.libraries.spriteAnimAssets ?? []).map(a => {
    const id = sub(r.spriteAnim, a.id)
    return { ...a, id, set: a.set ? { ...a.set, id: sub(r.spriteAnim, a.set.id) } : a.set }
  })
  for (const a of spriteAnimAssets) remapDeep(a, r)
  const animControllers = (data.libraries.animControllers ?? []).map(c => ({ ...c, id: sub(r.ctrl, c.id) }))
  const boneMasks = (data.libraries.boneMasks ?? []).map(m => ({ ...m, id: sub(r.mask, m.id) }))
  const poseAssets = (data.libraries.poseAssets ?? []).map(p => ({ ...p, id: sub(r.pose, p.id) }))
  const audioSources = (data.libraries.audioSources ?? []).map(a => ({ ...a, id: sub(r.audio, a.id) }))
  const soundSamples = (data.libraries.soundSamples ?? []).map(x => ({ ...x, id: sub(r.sound, x.id) }))
  for (const m of materials) remapDeep(m, r)
  for (const m of terrainMaterials) remapDeep(m, r)
  for (const t of templates) remapDeep(t, r)
  for (const m of models) remapDeep(m, r)
  for (const f of animationFields) remapDeep(f, r) // its modelId follows the model library's re-mints
  for (const a of animations) remapDeep(a, r)     // its rigId follows the rig library's re-mints
  // A controller's rigId, and inside its machine every state's fieldId and poseRef plus every layer's and
  // slot's maskId. A mask's and a pose asset's only link is their rigId.
  for (const c of animControllers) remapDeep(c, r)
  for (const m of boneMasks) remapDeep(m, r)
  for (const p of poseAssets) remapDeep(p, r)
  // Each emitter's renderer names a sprite texture and a mesh model; both follow their libraries' re-mints.
  for (const p of particleSystems) remapDeep(p, r)
  for (const e of spriteEffects) remapDeep(e, r)
  for (const d of motionDatabases) remapDeep(d, r) // its rigId follows the rig library's re-mints
  // Rigs carry references two ways. `animationIds` is a value list, which `remapDeep` handles; but
  // `retargets` is keyed BY SOURCE RIG ID, and remapDeep only ever rewrites values — so a merged bundle
  // would keep every correction under a key naming a rig that no longer exists, silently losing them.
  for (const g of rigs) {
    remapDeep(g, r)
    if (g.retargets) {
      g.retargets = Object.fromEntries(
        Object.entries(g.retargets).map(([sourceRigId, overrides]) => [sub(r.rig, sourceRigId), overrides]),
      )
    }
  }
  // A tileset's atlas follows the texture re-mints, through both textureId and the textureIds mirror.
  for (const t of tilesets) {
    remapDeep(t, r)
    t.textureIds = [t.textureId]
  }
  // A sample's `source.audioId` and its `audioIds` mirror follow the PAYLOAD re-mints, and its `soundIds`
  // mirror follows its own. Both mirrors exist so the reference walkers can find dependencies by field
  // name, so leaving either stale would ship the wrong file — or none.
  for (const a of audioSources) remapDeep(a, r)
  for (const x of soundSamples) remapDeep(x, r)

  // 4) Scenes (project bundles): remap references, regenerate node ids, mint a fresh scene id + unique name.
  const takenNames = new Set(local.sceneNames)
  const scenes: { meta: SceneMeta; data: SceneAssetData }[] = []
  const metaById = new Map((bundle.manifest.sceneMetas ?? []).map(s => [s.id, s]))
  for (const [oldSceneId, sceneData] of Object.entries(data.scenes)) {
    remapDeep(sceneData.scene, r)
    regenerateIds(sceneData.scene, new Map())
    const srcMeta = metaById.get(oldSceneId)
    const name = uniqueName(srcMeta?.name ?? 'Imported Scene', takenNames)
    takenNames.add(name)
    const newId = cryptoRandomId()
    scenes.push({
      meta: { id: newId, name, updatedAt: Date.now() },
      data: { ...sceneData, savedAt: Date.now() },
    })
  }

  // 5) VFS: union folders; remap each entry's assetId and de-duplicate its path against local + accepted.
  const takenPaths = new Set(local.vfsPaths)
  const vfsFolders: string[] = []
  const folderSet = new Set(local.vfsFolders)
  for (const f of withAncestors(data.vfs.folders)) {
    if (!folderSet.has(f)) { folderSet.add(f); vfsFolders.push(f) }
  }
  const vfsEntries: VfsEntry[] = []
  for (const e of data.vfs.entries) {
    // A scene entry's assetId maps to a freshly-minted scene id that is not tracked per-old-id here.
    // Scenes appear in the explorer via the scene list regardless of a VFS entry.
    if (e.kind === 'scene') continue
    const remap = e.kind === 'material' ? r.mat
      : e.kind === 'terrainMaterial' ? r.tmat
      : e.kind === 'template' ? r.tpl
      : e.kind === 'model' ? r.model
      : e.kind === 'script' ? r.script
      : e.kind === 'animationField' ? r.afield
      : e.kind === 'tileset' ? r.tileset
      : e.kind === 'aiBrain' ? r.brain
      : e.kind === 'particleSystem' ? r.vfx
      : e.kind === 'spriteEffect' ? r.sfx
      : e.kind === 'motionDatabase' ? r.mdb
      : e.kind === 'sequence' ? r.seq
      : e.kind === 'surface' ? r.surface
      : e.kind === 'face' ? r.face
      : e.kind === 'music' ? r.music
      : e.kind === 'dialogue' ? r.dialogue
      : e.kind === 'landscapeGeometry' ? r.landscapeGeometry
      : e.kind === 'pointCloud' ? pointCloudRemap
      : e.kind === 'splats' ? splatRemap
      : e.kind === 'volumeScan' ? volumeScanRemap
      : e.kind === 'video' ? videoRemap
      : e.kind === 'spriteAnim' ? r.spriteAnim
      : e.kind === 'animController' ? r.ctrl
      : e.kind === 'boneMask' ? r.mask
      : e.kind === 'pose' ? r.pose
      : e.kind === 'audioSource' ? r.audio
      : e.kind === 'soundSample' ? r.sound
      // Was absent, so an animation entry fell through to the TEXTURE table and kept its pre-remint id.
      : e.kind === 'animation' ? r.anim
      : e.kind === 'rig' ? r.rig
      // `image` and `texture` genuinely share one table — an image id IS a texture id (see images.ts).
      : r.tex
    const assetId = sub(remap, e.assetId)
    let path = e.path
    if (takenPaths.has(path)) path = uniquePath(takenPaths, dirOf(path), stemOf(path), extOf(path))
    takenPaths.add(path)
    vfsEntries.push({ ...e, path, assetId })
  }

  return { materials, terrainMaterials, templates, models, scripts, animationFields, animations, rigs, tilesets, aiBrains, particleSystems, spriteEffects, motionDatabases, sequences, surfaces, faces, musicAssets, dialogueAssets, spriteAnimAssets, landscapeGeometries, pointClouds, splatAssets, volumeScanAssets, videoAssets, scans, animControllers, boneMasks, poseAssets, scenes, textures, audio, audioSources, soundSamples, vfsFolders, vfsEntries }
}
