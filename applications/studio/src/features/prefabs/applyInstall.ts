import { AudioManager, TextureManager, type InputMap } from 'cleo'
import type { AssetDeps } from '../assets/assetKinds'
import type { BundleAudio, BundleTexture } from '../../utils/bundle'
import { putAudio } from '../../utils/audioStore'
import { putTextures } from '../../utils/textureStore'
import { toTextureConfig } from '../../utils/textureAssets'
import type { Template } from '../../utils/templates'
import { placeAssetsIn } from '../../utils/vfsPlacements'
import { dirOf } from '../../utils/vfs'
import type { AnyRecord, PackKind } from './libraries'
import type { PlannedAsset, PrefabInstallPlan } from './installPlan'

// Applying an install plan to the open project, live: no reload, no reopen. Each record goes through the same
// library action the explorer's own Add and Duplicate use (features/assets/assetKinds.ts AssetDeps), which is
// what the persistence hooks, the folder writer and the live-GPU retune are wired to; each is filed in its
// folder first (vfsPlacements), so the explorer indexes it where the plan put it on the next render. Bytes go
// where Studio keeps them: images and audio in their stores (and the project folder), decoded textures in the
// TextureManager, decoded sounds in the AudioManager.
//
// Updating a template goes through commitTemplate, so its variants and every placed copy follow; updating a
// script is followed by saveScriptSource, so the scripts extending it re-derive their fields.

/** What applying needs of Studio. */
export interface InstallHost {
  readonly deps: AssetDeps
  /** The template save path (cascade to variants, sync placed copies). Without it, an update is a plain record update. */
  readonly commitTemplate?: (t: Template) => void
  /** The script save path (re-derive dependents, hot reload), with the stamp the update gives the script. */
  readonly saveScriptSource?: (id: string, source: string, stamp?: AnyRecord['prefab']) => void
  readonly setInputMap: (map: InputMap) => void
  /** Turn disabled project features back on. */
  readonly enableFeatures: (ids: readonly string[]) => void
  readonly emit: (event: 'TEXTURES_CHANGED' | 'SOUNDS_CHANGED' | 'SCENE_CHANGED') => void
  /** Overridable for tests: where the bytes go. */
  readonly bytes?: {
    putImages(rows: readonly BundleTexture[]): Promise<void>
    putAudio(rows: readonly BundleAudio[]): Promise<void>
    registerTexture(id: string, bytes: ArrayBuffer, mime: string, config: unknown): void
    registerSound(id: string, bytes: ArrayBuffer, mime: string, settings: unknown): void
  }
}

type Live = { add(d: AssetDeps, r: any): void; update(d: AssetDeps, r: any): void }
const live = <A extends keyof AssetDeps, U extends keyof AssetDeps>(add: A, update: U): Live => ({
  add: (d, r) => (d[add] as (r: any) => void)(r),
  update: (d, r) => (d[update] as (id: string, r: any) => void)(r.id, r),
})

/** One library action per kind: a new kind is a compile error here, as in assetKinds.ts. */
export const LIVE: Record<PackKind, Live> = {
  image: live('addImage', 'updateImage'),
  texture: live('addTextureAsset', 'updateTextureAsset'),
  audioSource: live('addAudioSource', 'updateAudioSource'),
  soundSample: live('addSoundSample', 'updateSoundSample'),
  material: live('addMaterial', 'updateMaterial'),
  terrainMaterial: live('addTerrainMaterial', 'updateTerrainMaterial'),
  template: live('addTemplate', 'updateTemplate'),
  model: live('addModel', 'updateModel'),
  script: live('addScriptAsset', 'updateScriptAsset'),
  animationField: live('addAnimationField', 'updateAnimationField'),
  animation: live('addAnimation', 'updateAnimation'),
  rig: live('addRig', 'updateRig'),
  tileset: live('addTileset', 'updateTileset'),
  aiBrain: live('addAiBrain', 'updateAiBrain'),
  animController: live('addAnimController', 'updateAnimController'),
  boneMask: live('addBoneMask', 'updateBoneMask'),
  pose: live('addPoseAsset', 'updatePoseAsset'),
  particleSystem: live('addParticleSystem', 'updateParticleSystem'),
  spriteEffect: live('addSpriteEffect', 'updateSpriteEffect'),
  motionDatabase: live('addMotionDatabase', 'updateMotionDatabase'),
  sequence: live('addSequence', 'updateSequence'),
  surface: live('addSurface', 'updateSurface'),
  music: live('addMusicAsset', 'updateMusicAsset'),
  dialogue: live('addDialogueAsset', 'updateDialogueAsset'),
  spriteAnim: live('addSpriteAnimAsset', 'updateSpriteAnimAsset'),
  landscapeGeometry: live('addLandscapeGeometry', 'updateLandscapeGeometry'),
  face: live('addFace', 'updateFace'),
}

const studioBytes: NonNullable<InstallHost['bytes']> = {
  putImages: rows => putTextures(rows.map(r => ({ id: r.id, blob: new Blob([r.bytes], { type: r.mime }), mime: r.mime, config: r.config }))),
  putAudio: rows => putAudio(rows.map(r => ({ id: r.id, blob: new Blob([r.bytes], { type: r.mime }), mime: r.mime }))),
  registerTexture: (id, bytes, mime, config) => { TextureManager.Instance.addTextureFromBytes(new Uint8Array(bytes), mime, config as any, id) },
  registerSound: (id, bytes, mime, settings) => { AudioManager.Instance.addSoundFromBytes(new Uint8Array(bytes), mime, settings as any, id) },
}

/** What a texture record samples: its image's id, when it is image-sourced. */
const imageOf = (texture: AnyRecord): string | undefined => texture.source?.kind === 'image' ? texture.source.imageId : undefined

/**
 * Apply `plan` to the project `host` reaches. The bytes are stored before the records that read them are added,
 * and the records before the decoded textures and sounds are registered, so the explorer's reconciler finds every
 * texture already recorded (with the prefab's names and settings) instead of minting records of its own.
 */
export async function applyPrefabInstall(plan: PrefabInstallPlan, host: InstallHost): Promise<void> {
  const bytes = host.bytes ?? studioBytes
  await bytes.putImages(plan.textures)
  await bytes.putAudio(plan.audio)
  const imageBytes = new Map(plan.textures.map(t => [t.id, t]))
  const audioBytes = new Map(plan.audio.map(a => [a.id, a]))

  const updatedScripts: AnyRecord[] = []
  const textures: AnyRecord[] = []
  const samples: AnyRecord[] = []
  for (const item of plan.assets) {
    placeAssetsIn(dirOf(item.path), item.kind, [item.record.id])
    apply(item)
    if (item.kind === 'texture') textures.push(item.record)
    if (item.kind === 'soundSample') samples.push(item.record)
    if (item.kind === 'script' && item.op === 'update') updatedScripts.push(item.record)
  }

  // Decoded textures: each texture record over its image's bytes; an image the plan brings with no texture record
  // of its own is registered under its id (the reconciler mints its texture record, as for any imported image).
  const sampled = new Set<string>()
  for (const t of textures) {
    const image = imageOf(t)
    const row = image ? imageBytes.get(image) : undefined
    const source = row ?? (image ? TextureManager.Instance.getSource(image) : null)
    if (!source) continue
    if (image) sampled.add(image)
    const buffer = 'bytes' in source && source.bytes instanceof ArrayBuffer ? source.bytes : (source.bytes as Uint8Array).slice().buffer
    bytes.registerTexture(t.id, buffer as ArrayBuffer, source.mime, toTextureConfig(t.settings))
  }
  for (const row of plan.textures) if (!sampled.has(row.id) && !TextureManager.Instance.getTexture(row.id)) bytes.registerTexture(row.id, row.bytes, row.mime, row.config)

  // Decoded sounds: each sample over its audio file's bytes, under the sample's id (what Sound nodes play).
  for (const s of samples) {
    const audio = s.source?.kind === 'audio' ? s.source.audioId : undefined
    const row = audio ? audioBytes.get(audio) : undefined
    const source = row ?? (audio ? AudioManager.Instance.getSource(audio) : null)
    if (!source) continue
    const buffer = 'bytes' in source && source.bytes instanceof ArrayBuffer ? source.bytes : (source.bytes as Uint8Array).slice().buffer
    bytes.registerSound(s.id, buffer as ArrayBuffer, source.mime, s.settings)
  }

  if (plan.inputMap) host.setInputMap(plan.inputMap)
  if (plan.features.length) host.enableFeatures(plan.features)
  if (plan.textures.length || textures.length) host.emit('TEXTURES_CHANGED')
  if (samples.length) host.emit('SOUNDS_CHANGED')
  // The updated scripts once the library holds their new sources: dependents re-derive, a running application reloads.
  if (updatedScripts.length && host.saveScriptSource) {
    await Promise.resolve()
    for (const s of updatedScripts) host.saveScriptSource(s.id, s.source, s.prefab)
  }

  function apply(item: PlannedAsset): void {
    if (item.op === 'add') { LIVE[item.kind].add(host.deps, item.record); return }
    if (item.kind === 'template' && host.commitTemplate) { host.commitTemplate(item.record as Template); return }
    LIVE[item.kind].update(host.deps, item.record)
  }
}
