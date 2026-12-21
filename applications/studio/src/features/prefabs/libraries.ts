import type { BundleLibraries } from '../../utils/bundle'
import { remapDeep, remapFace, type Remaps } from '../../utils/bundleMerge'
import { KIND_EXT, type AssetKind } from '../../utils/vfs'
import type { AssetProvenance } from '../assetSources/types'
import type { PrefabStamp } from './manifest'

// Which bundle library holds each asset kind, and the small record helpers the packer and the installer share.
// Pure; no engine.

/**
 * Every kind a prefab can carry: all but scenes (a prefab is assets, never a level), scans and videos. A scan's payload
 * is hundreds of megabytes of one place's points, and a video's file is as large, which a prefab's bundle does not
 * carry; its record alone would install as a node showing nothing.
 */
export type PackKind = Exclude<AssetKind, 'scene' | 'pointCloud' | 'splats' | 'volumeScan' | 'video'>

export const LIBRARY_OF: Record<PackKind, keyof BundleLibraries> = {
  image: 'images',
  texture: 'textures',
  audioSource: 'audioSources',
  soundSample: 'soundSamples',
  material: 'materials',
  terrainMaterial: 'terrainMaterials',
  template: 'templates',
  model: 'models',
  script: 'scripts',
  animationField: 'animationFields',
  animation: 'animations',
  rig: 'rigs',
  tileset: 'tilesets',
  aiBrain: 'aiBrains',
  animController: 'animControllers',
  boneMask: 'boneMasks',
  pose: 'poseAssets',
  particleSystem: 'particleSystems',
  spriteEffect: 'spriteEffects',
  motionDatabase: 'motionDatabases',
  sequence: 'sequences',
  surface: 'surfaces',
  music: 'musicAssets',
  dialogue: 'dialogueAssets',
  spriteAnim: 'spriteAnimAssets',
  landscapeGeometry: 'landscapeGeometries',
  face: 'faces',
}

export const PACK_KINDS = Object.keys(LIBRARY_OF) as PackKind[]
const PACK_KIND_SET: ReadonlySet<string> = new Set(PACK_KINDS)

/** Whether a prefab can carry an asset of `kind` (see {@link PackKind}). */
export const isPackKind = (kind: string): kind is PackKind => PACK_KIND_SET.has(kind)

/**
 * The order assets enter a project, so that nothing arrives before what it names: bytes, then what samples them,
 * then surfaces, skeletons and clips, then models, then data kinds, scripts and templates last (a template names all
 * of the others). A face comes after the poses it takes bones from; a skeleton names its default face, so that one
 * pair cannot both be in order.
 */
export const INSTALL_ORDER: readonly PackKind[] = [
  'image', 'texture', 'audioSource', 'soundSample', 'surface', 'material', 'terrainMaterial', 'tileset',
  'rig', 'animation', 'boneMask', 'pose', 'face', 'animationField', 'motionDatabase', 'animController', 'model', 'landscapeGeometry',
  'particleSystem', 'spriteEffect', 'aiBrain', 'spriteAnim', 'music', 'dialogue', 'sequence', 'script', 'template',
]

export type AnyRecord = { id: string; name?: string; provenance?: AssetProvenance; prefab?: PrefabStamp; [key: string]: any }

/** The records of `kind` in `libs` (an absent library reads as empty). */
export function recordsOf(libs: Partial<BundleLibraries>, kind: PackKind): AnyRecord[] {
  return ((libs as any)[LIBRARY_OF[kind]] ?? []) as AnyRecord[]
}

/** `kind:id`, the key every table here is indexed by. */
export const assetKeyOf = (kind: string, id: string) => `${kind}:${id}`

/** The folder an asset with no place in the folder index is filed in, inside its prefab. */
export const KIND_FOLDER_NAME: Record<PackKind, string> = {
  image: 'Textures', texture: 'Textures', audioSource: 'Audio', soundSample: 'Audio', material: 'Materials',
  terrainMaterial: 'Materials', template: 'Templates', model: 'Models', script: 'Scripts',
  animationField: 'Animation', animation: 'Animation', rig: 'Animation', tileset: 'Tilesets', aiBrain: 'AI',
  animController: 'Animation', boneMask: 'Animation', pose: 'Animation', particleSystem: 'Effects', spriteEffect: 'Effects', motionDatabase: 'Animation',
  sequence: 'Sequences', surface: 'Surfaces', music: 'Audio', dialogue: 'Dialogue', spriteAnim: 'Animation',
  landscapeGeometry: 'Landscapes', face: 'Animation',
}

/** A file name for an asset with no place in the folder index: its name and its kind's extension. */
export function fallbackFileName(kind: PackKind, rec: AnyRecord, mime?: string): string {
  const stem = String(rec.name || rec.id).replace(/[/\\:*?"<>|]+/g, '-').trim() || rec.id
  if (kind === 'image') return `${stem}.${(mime ?? rec.mime ?? 'image/png').split('/')[1]?.replace('jpeg', 'jpg') || 'png'}`
  if (kind === 'audioSource') return `${stem}.${(mime ?? rec.mime ?? 'audio/wav').split('/')[1] || 'wav'}`
  return stem + KIND_EXT[kind as Exclude<PackKind, 'image' | 'audioSource'>]
}

/** Ids Studio mints at random (32 hex digits), as opposed to the readable ones textures and sounds may keep. */
export const isRandomId = (id: string) => /^[0-9a-f]{32}$/.test(id)

/** The `Remaps` tables a prefab fills: every one but the scans' and the videos', which a prefab never carries (see {@link PackKind}). */
type PackRemap = Exclude<keyof Remaps, 'pointCloud' | 'splats' | 'volumeScan' | 'video'>

/** The table of bundleMerge's `Remaps` each kind's re-minted ids go in (images and textures share one: an image id IS a texture id). */
export const REMAP_OF: Record<PackKind, PackRemap> = {
  image: 'tex', texture: 'tex', audioSource: 'audio', soundSample: 'sound', material: 'mat', terrainMaterial: 'tmat',
  template: 'tpl', model: 'model', script: 'script', animationField: 'afield', animation: 'anim', rig: 'rig',
  tileset: 'tileset', aiBrain: 'brain', animController: 'ctrl', boneMask: 'mask', pose: 'pose', particleSystem: 'vfx', spriteEffect: 'sfx', motionDatabase: 'mdb',
  sequence: 'seq', surface: 'surface', music: 'music', dialogue: 'dialogue', spriteAnim: 'spriteAnim',
  landscapeGeometry: 'landscapeGeometry', face: 'face',
}

export function emptyRemaps(): Remaps {
  const r = {} as Remaps
  for (const k of new Set(Object.values(REMAP_OF))) (r as any)[k] = new Map<string, string>()
  return r
}

export const remapsEmpty = (r: Remaps) => Object.values(r).every(m => (m as Map<string, string>).size === 0)

/**
 * Rewrite every id `rec` (a record of `kind`) names through `r`: what bundleMerge's remapDeep reaches, plus the links a
 * texture record keeps to its image (and a pack's channel sources) and its own mirror lists, which remapDeep leaves
 * to the importer's reconciler.
 */
export function remapRecord(kind: PackKind, rec: AnyRecord, r: Remaps): void {
  remapDeep(rec, r)
  const sub = (v: unknown) => (typeof v === 'string' && r.tex.has(v) ? r.tex.get(v)! : v)
  if (kind === 'texture') {
    const source = rec.source
    if (source?.kind === 'image') source.imageId = sub(source.imageId)
    if (source?.kind === 'pack') {
      source.bakedImageId = sub(source.bakedImageId)
      for (const ch of ['r', 'g', 'b', 'a']) if (source.spec?.[ch]) source.spec[ch].textureId = sub(source.spec[ch].textureId)
    }
    if (Array.isArray(rec.textureIds)) rec.textureIds = rec.textureIds.map(sub)
    if (Array.isArray(rec.imageIds)) rec.imageIds = rec.imageIds.map(sub)
  }
  // A face's own links (what it extends, the poses its controls take bones from) are not keys remapDeep knows.
  if (kind === 'face') remapFace(rec as any, r)
}
