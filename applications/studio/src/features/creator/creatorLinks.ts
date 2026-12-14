// What a project holds of the Creator library: one link per Creator asset, naming Studio assets the
// sync made from it and the revision they were made from. Pure, so the planning is tested on its own.
//
// Editor ids are DERIVED from the Creator id rather than minted, so syncing the same asset twice -- after
// a reload, in another project, after a lost link table -- lands on the same records instead of piling
// up copies.

import type { CreatorAssetKind, CreatorAssetMeta } from '@cleo/app-kit/creatorLibrary'
import { deterministicInstanceId } from '../../utils/materialInstances'
import { CREATOR_ROOT } from './creatorPins'

/**
 * What this Studio makes of each kind, as a number: raised when a kind's sync starts making more of an asset (foliage
 * 2: the model wears material instances of its Creator materials; fx 2: the emitter is lit by its six-way lightmaps
 * and draws its baked views; world 2: a Landscape Geometry and its landscape material). A link made by an older sync is re-applied once,
 * so a project upgrades without the asset being edited in the Creator again. Kinds not listed are at 1.
 */
export const CREATOR_SYNC_VERSIONS: Partial<Record<CreatorAssetKind, number>> = { foliage: 2, fx: 3, world: 2, character: 2 }

/** The sync version this Studio applies a kind at. */
export const syncVersionOf = (kind: CreatorAssetKind): number => CREATOR_SYNC_VERSIONS[kind] ?? 1

export interface CreatorLink {
  kind: CreatorAssetKind
  name: string
  /** The Creator revision these assets were made from. */
  revision: number
  /** The folder they are kept in (/Creator/<Kind>/<Name>). */
  folder: string
  modelId?: string
  /** An FX bake's particle system, made by syncs before sprite effects (fx sync 3); kept up to date, never made now. */
  particleSystemId?: string
  /** An FX bake's sprite effect. */
  spriteEffectId?: string
  /** A Motion Creator clip's `.anim` asset. */
  animationId?: string
  /** A Character's clips (one `.anim` each). */
  animationIds?: string[]
  /** A Pose asset's pose asset, or (older revisions) a Character's pose library. */
  poseAssetId?: string
  /** A character rigged in the Creator: the rig its skeleton made (retired when a later skeleton makes another). */
  rigId?: string
  /** A world's Landscape Geometry and the landscape material it is painted with. */
  landscapeGeometryId?: string
  terrainMaterialId?: string
  materialIds: string[]
  /**
   * The material instances the sync made for the asset (a foliage model's, one per part): project assets the user
   * edits, so never pinned into /Creator; retired with the asset when nothing else uses them.
   */
  instanceIds?: string[]
  /** Every texture the sync registered for the asset (garbage-collected when a revision drops one). */
  textureIds: string[]
  /**
   * A Character's model as last imported: its source files and the materials its parts wear. The same key on a
   * later revision (a clip renamed) keeps the model as it is rather than reading the source again.
   */
  modelKey?: string
  /** A Character's face (its wrinkle maps over the Standard face), the default face of its skeleton. */
  faceId?: string
  /** Its wrinkle maps (also in `textureIds`). */
  faceTextureIds?: string[]
  /** The sync version that made this link (absent = 1); see CREATOR_SYNC_VERSIONS. */
  syncVersion?: number
  /** The asset was deleted in the Creator while this project still used it: kept, marked removed. */
  removed?: true
}

export type CreatorLinks = Record<string, CreatorLink>

export interface CreatorSyncPlan {
  /** Assets to (re)build: new, or at a revision the project has not applied. */
  upsert: CreatorAssetMeta[]
  /** Creator ids whose asset is gone (deleted, or no longer in the library) and are still linked. */
  retire: string[]
}

/** What to do to bring a project's links up to the library. */
export function planCreatorSync(assets: readonly CreatorAssetMeta[], links: Readonly<CreatorLinks>): CreatorSyncPlan {
  const upsert: CreatorAssetMeta[] = []
  const retire: string[] = []
  const seen = new Set<string>()
  for (const a of assets) {
    seen.add(a.id)
    const link = links[a.id]
    if (a.deleted) {
      if (link && !link.removed) retire.push(a.id)
      continue
    }
    // An asset saved but not yet built has no files: nothing to make until its first publish. A draft (a Creator tab
    // never saved as an asset) is the Creator's alone.
    if (!a.fileNames.length || a.draft) continue
    if (!isLinkCurrent(link, a)) upsert.push(a)
  }
  for (const id of Object.keys(links)) if (!seen.has(id) && !links[id].removed) retire.push(id)
  return { upsert, retire }
}

/** Whether `link` already holds what this Studio makes of `asset`'s revision. */
export function isLinkCurrent(link: CreatorLink | undefined, asset: Pick<CreatorAssetMeta, 'kind' | 'revision'>): boolean {
  return !!link && !link.removed && link.revision >= asset.revision && (link.syncVersion ?? 1) >= syncVersionOf(asset.kind)
}

const KIND_FOLDER: Record<CreatorAssetKind, string> = {
  foliage: 'Foliage', fx: 'FX', world: 'World', motion: 'Motion', character: 'Characters', pose: 'Poses',
  // A Motion Creator reference clip: kept in the Creator only (no public files), never imported.
  video: 'Video',
  // A material made in the Creator (a character's, or its own): a read-only Creator material and its textures.
  material: 'Materials',
}

/** A name safe as one path segment. */
export function folderSafe(name: string): string {
  return name.replace(/[\\/]/g, '-').trim() || 'Untitled'
}

/** The folder a Creator asset's editor assets are kept in. */
export function creatorFolder(kind: CreatorAssetKind, name: string): string {
  return `${CREATOR_ROOT}/${KIND_FOLDER[kind]}/${folderSafe(name)}`
}

/** Where removed assets a project still uses are kept. */
export const REMOVED_FOLDER = `${CREATOR_ROOT}/Removed`

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'x'

export const creatorIds = {
  model: (cid: string) => `cr_${cid}`,
  particleSystem: (cid: string) => `cr_${cid}`,
  spriteEffect: (cid: string) => `cr_${cid}`,
  animation: (cid: string) => `cr_${cid}`,
  /** One `.anim` per kept clip of a Character, by clip name. */
  characterClip: (cid: string, clip: string) => `cr_${cid}_${slug(clip)}`,
  /** A Character's pose library (older Creator revisions exported one beside its clips). */
  poseAsset: (cid: string) => `cr_${cid}_poses`,
  /** A Creator Pose asset: one pose asset holding one pose. */
  pose: (cid: string) => `cr_${cid}`,
  /** That pose's id inside it -- fixed, because animator states hold a pose by id. */
  poseEntry: (cid: string) => `cr_${cid}_pose`,
  /** A Character's face: the Standard face plus its wrinkle maps. */
  face: (cid: string) => `cr_${cid}_face`,
  /** One material per mesh part ("Bark", "Leaves"), so a level that adds or drops a part cannot shift them. */
  material: (cid: string, part: string) => `cr_${cid}_${slug(part)}`,
  /**
   * The foliage model's own instance of that part's material: the id the material-instance migration gives a model's
   * instance (owner model, parent material), so a migration pass and the sync always agree on it.
   */
  instance: (cid: string, part: string) => deterministicInstanceId('model', `cr_${cid}`, `cr_${cid}_${slug(part)}`),
  /** A world's Landscape Geometry, and its landscape material with one material per surface (by surface id). */
  landscapeGeometry: (cid: string) => `cr_${cid}`,
  terrainMaterial: (cid: string) => `cr_${cid}_tmat`,
  surface: (cid: string, surfaceId: string) => `cr_${cid}_surf_${slug(surfaceId)}`,
  /** A texture the sync registers from a file of the asset: `fx_flipbook.png` -> `cr_<cid>_fx_flipbook`. */
  texture: (cid: string, fileName: string) => `cr_${cid}_${slug(fileName.replace(/\.[a-z0-9]+$/i, ''))}`,
}

/**
 * A World export's splatmaps (`<n>_splat_<k>.png`) and weightmaps (`<n>_weight_<ii>_<slug>.png`): data that
 * Import world reads into a landscape's paint masks, not textures to register. The heightmap and the data
 * masks stay textures.
 */
export function isWorldImportData(fileName: string): boolean {
  return /_splat_\d+\.png$/i.test(fileName) || /_weight_\d+_.*\.png$/i.test(fileName)
}

/** The file a World export describes its surfaces' looks in (app-kit landscape/landscapeMaterial.ts). */
export const WORLD_MATERIAL_FILE = 'world_material.json'

/** A map one of a World's surfaces repeats over the ground: a generated kind's or the user's own. */
export function isWorldSurfaceMap(fileName: string): boolean {
  return /^world_surf(map)?_/i.test(fileName)
}

type StoredClipEvents ={ name: string; events?: { time: number; name: string }[]; footLocks?: Record<string, [number, number][]> }

/**
 * Carry the events and foot-lock windows the project gave a Creator clip onto its next bake.
 *
 * Cleo Creator authors neither -- they are placed in Studio, on the clip -- so a re-sync must not replace
 * them. Each incoming clip keeps those of the existing clip of the same name; when both sides hold a single clip
 * (a Motion asset, whose clip is named after the asset) it keeps that clip's, so renaming the asset in the Creator
 * does not lose them. An existing clip with no `events` field at all takes the incoming ones (a Character's clips
 * pass imported events through); an empty list is a choice and is kept. Foot locks likewise.
 */
export function keepClipEvents<C extends StoredClipEvents>(incoming: readonly C[], existing: readonly StoredClipEvents[] | undefined): C[] {
  if (!existing?.length) return [...incoming]
  return incoming.map(c => {
    const prev = existing.find(e => e.name === c.name) ?? (incoming.length === 1 && existing.length === 1 ? existing[0] : undefined)
    if (!prev) return c
    let out = c
    if (prev.events !== undefined) out = { ...out, events: prev.events.map(e => ({ ...e })) }
    if (prev.footLocks !== undefined) {
      out = { ...out, footLocks: Object.fromEntries(Object.entries(prev.footLocks).map(([k, v]) => [k, v.map(s => [s[0], s[1]] as [number, number])])) }
    }
    return out
  })
}
