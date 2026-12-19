import type { MaterialAsset } from './materials'
import type { TerrainMaterialAsset } from './terrainMaterials'
import type { Template } from './templates'
import type { ModelAsset } from './models'
import type { ScriptAsset } from './scripts'
import type { AnimationAsset } from './animationAssets'
import type { RigAsset } from './rigAssets'
import type { AnimationFieldAsset } from './animationFields'
import type { TilesetAsset } from './tilesets'
import type { AiBrainAsset } from './aiBrains'
import type { AnimControllerAsset } from './animationControllers'
import type { BoneMaskAsset } from './boneMasks'
import type { PoseAsset } from './poseAssets'
import type { ImageAsset } from './images'
import type { TextureAsset } from './textureAssets'
import type { AudioSourceAsset } from './audioSources'
import type { SoundSampleAsset } from './soundSamples'
import type { ParticleSystemAsset } from './particleSystems'
import type { SpriteEffectAsset } from './spriteEffects'
import type { MotionDatabaseAsset } from './motionDatabases'
import type { SequenceAsset } from './sequenceAssets'
import type { SurfaceAsset } from './surfaces'
import type { MusicAsset } from './musicAssets'
import type { DialogueAsset } from './dialogueAssets'
import type { LandscapeGeometryAsset } from './landscapeGeometry'
import type { SpriteAnimAsset } from './spriteAnimAssets'
import type { FaceAsset } from './faces'
import type { ScanAsset } from './scanAssets'
import type { VideoAsset } from './videoAssets'
import { MATERIAL_INSTANCE_EXT, isMaterialInstance } from './materialInstances'

// Studio's virtual filesystem: a side table giving each flat asset library a folder path.
//
// A path is also the SVAR file-manager id, so it must be unique across every kind. The kind is carried by
// a virtual extension (.mat/.tmat/.tpl/.model); textures keep their real image extension. As in SVAR's
// FileTree.normalizeFile, the extension is everything after the LAST dot.

export type AssetKind = 'image' | 'texture' | 'audioSource' | 'soundSample' | 'material' | 'terrainMaterial' | 'template' | 'model' | 'scene' | 'script' | 'animationField' | 'animation' | 'rig' | 'tileset' | 'aiBrain'
  | 'animController' | 'boneMask' | 'pose' | 'particleSystem' | 'sequence' | 'surface' | 'music' | 'dialogue' | 'spriteAnim' | 'landscapeGeometry' | 'face' | 'spriteEffect' | 'motionDatabase'
  | 'pointCloud' | 'splats' | 'volumeScan' | 'video'

/**
 * The BYTE kinds — image and audioSource — keep their real file extensions; every other kind carries a
 * virtual one.
 *
 * That exclusion used to be `texture` alone, back when a texture WAS its image file. Since the split a
 * texture is an authored record — a byte source plus sampling — so it behaves like a material: a real
 * name, a virtual extension, and renaming that does not reclassify it. A sound sample is the same shape,
 * and its audio source is the same shape as an image.
 */
export const KIND_EXT: Record<Exclude<AssetKind, RawByteKind>, string> = {
  texture: '.tex',
  soundSample: '.sound',
  material: '.mat',
  terrainMaterial: '.tmat',
  template: '.tpl',
  model: '.model',
  scene: '.scene',
  script: '.script',
  animationField: '.blendspace',
  animation: '.anim',
  rig: '.rig',
  tileset: '.tileset',
  aiBrain: '.brain',
  animController: '.animator',
  boneMask: '.mask',
  pose: '.pose',
  particleSystem: '.vfx',
  sequence: '.sequence',
  surface: '.surface',
  music: '.music',
  dialogue: '.dialogue',
  landscapeGeometry: '.landscape',
  spriteAnim: '.spriteanim',
  face: '.face',
  spriteEffect: '.spritefx',
  motionDatabase: '.motiondb',
  pointCloud: '.pointcloud',
  splats: '.splats',
  volumeScan: '.volumescan',
  video: '.video',
}

/**
 * Extensions the audio importer accepts, and therefore the ones `kindOfExt` must claim before falling
 * back to `image`. Lives here rather than beside IMAGE_EXTS in uploadRouter because `kindOfExt` needs it
 * and utils must not import from features.
 */
export const AUDIO_EXTS = ['.wav', '.mp3', '.ogg', '.m4a', '.flac', '.aac', '.opus', '.webm'] as const

/** The kinds whose VFS entry keeps the real extension of the file its bytes arrived as. */
export type RawByteKind = 'image' | 'audioSource'
export const RAW_BYTE_KINDS: readonly RawByteKind[] = ['image', 'audioSource']
export function isRawByteKind(kind: AssetKind): kind is RawByteKind {
  return kind === 'image' || kind === 'audioSource'
}

export const KIND_LABEL: Record<AssetKind, string> = {
  image: 'image',
  texture: 'texture',
  audioSource: 'audio source',
  soundSample: 'sound sample',
  material: 'material',
  terrainMaterial: 'terrain material',
  template: 'template',
  model: 'model',
  scene: 'scene',
  script: 'script',
  animationField: 'blend space',
  animation: 'animation',
  rig: 'skeleton',
  tileset: 'tileset',
  aiBrain: 'AI brain',
  animController: 'animator',
  boneMask: 'bone mask',
  pose: 'pose asset',
  particleSystem: 'particle system',
  sequence: 'sequence',
  surface: 'surface',
  music: 'music',
  dialogue: 'dialogue',
  landscapeGeometry: 'landscape geometry',
  spriteAnim: 'sprite animation',
  face: 'face',
  spriteEffect: 'sprite effect',
  motionDatabase: 'motion database',
  pointCloud: 'point cloud',
  splats: 'Gaussian splats',
  volumeScan: 'volume scan',
  video: 'video',
}

export type VfsEntry = {
  path: string      // full path == the SVAR file id, e.g. "/Props/Rock.model". Unique, authoritative.
  kind: AssetKind
  assetId: string   // MaterialAsset.id | TerrainMaterialAsset.id | Template.id | ModelAsset.id | TextureManager id
  created?: number  // epoch ms, shown as the Date column
  size?: number     // rough byte size, shown as the Size column
}

export type VfsIndex = {
  version: 1
  folders: string[] // explicit folder paths, including empty ones. '/' is implicit and NEVER stored.
  entries: VfsEntry[]
}

// Stored in IndexedDB 'cleo'/'kv'. `vfsKey` is a function, not a constant, so it can carry a project scope.
export { vfsKey } from './storageKeys'
export const EMPTY_VFS: VfsIndex = { version: 1, folders: [], entries: [] }

/** The subfolder a texture's source image is filed under, beside the texture that reads it. */
export const SOURCE_FOLDER = 'Source'

/** Snapshot of the libraries, as seen by the reconciler. */
export type LibSnapshot = {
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
  animControllers: AnimControllerAsset[]
  boneMasks: BoneMaskAsset[]
  poseAssets: PoseAsset[]
  scenes: { id: string; name: string; updatedAt: number; thumbnail?: string }[]
  images: ImageAsset[]
  textures: TextureAsset[]
  audioSources: AudioSourceAsset[]
  soundSamples: SoundSampleAsset[]
  particleSystems: ParticleSystemAsset[]
  sequences: SequenceAsset[]
  surfaces: SurfaceAsset[]
  musicAssets: MusicAsset[]
  dialogueAssets: DialogueAsset[]
  /** Optional: a snapshot from before Landscape Geometry has none. */
  landscapeGeometries?: LandscapeGeometryAsset[]
  spriteAnimAssets: SpriteAnimAsset[]
  /** Optional: a snapshot from before faces were assets has none. */
  faces?: FaceAsset[]
  /** Optional: a snapshot from before sprite effects has none. */
  spriteEffects?: SpriteEffectAsset[]
  /** Optional: a snapshot from before motion databases has none. */
  motionDatabases?: MotionDatabaseAsset[]
  /** Optional: a snapshot from before scans has none. The records only: each payload lives in the scan store. */
  pointClouds?: ScanAsset[]
  splatAssets?: ScanAsset[]
  volumeScanAssets?: ScanAsset[]
  /** Optional: a snapshot from before videos has none. The records only: each file lives in the scan store. */
  videoAssets?: VideoAsset[]
  /**
   * Every live TextureManager id. No longer drives entries — `textures` does — but bundle export and the
   * missing-asset audit still ask what is actually registered, which is not the same question.
   */
  textureIds: string[]
}

// ---------------------------------------------------------------------------------------------------
// Path helpers. Every path is absolute and starts with '/'. The root itself is '/'.
// ---------------------------------------------------------------------------------------------------

// The helpers themselves live in the app-kit, shared with the Creator's explorer.
import { ancestorsOf, baseOf, dirOf, extOf, isUnder, joinPath, stemOf, topMostIds, withAncestors } from '@cleo/app-kit/assets/paths'
export { ancestorsOf, baseOf, dirOf, extOf, isUnder, joinPath, stemOf, topMostIds, withAncestors }

/** The top-level folder a path lives in: '/Creator/FX/Fire' -> '/Creator'; '/' -> '/'. */
export function topFolderOf(path: string): string {
  const i = path.indexOf('/', 1)
  return i === -1 ? path : path.slice(0, i)
}






/**
 * Which kind an extension denotes.
 *
 * The default is `image`, so anything the audio importer accepts has to be named explicitly BEFORE it —
 * otherwise a `.wav` would be filed as a picture. That is the one asymmetry the second byte kind
 * introduced: with only images to fall back to, an unknown extension being an image was harmless.
 */
export function kindOfExt(ext: string): AssetKind {
  const lower = ext.toLowerCase()
  if ((AUDIO_EXTS as readonly string[]).includes(lower)) return 'audioSource'
  switch (lower) {
    case '.tex': return 'texture'
    case '.sound': return 'soundSample'
    case '.mat': return 'material'
    // A material instance (utils/materialInstances.ts) is a material record under its own extension.
    case MATERIAL_INSTANCE_EXT: return 'material'
    case '.tmat': return 'terrainMaterial'
    case '.tpl': return 'template'
    case '.model': return 'model'
    // '.mesh' is the legacy spelling of '.model' and must stay resolvable.
    case '.mesh': return 'model'
    case '.script': return 'script'
    case '.blendspace': return 'animationField'
    // '.afield' and '.controller' are the old spellings of '.blendspace' and '.animator'.
    case '.afield': return 'animationField'
    case '.anim': return 'animation'
    case '.rig': return 'rig'
    case '.tileset': return 'tileset'
    case '.brain': return 'aiBrain'
    case '.animator': return 'animController'
    case '.controller': return 'animController'
    case '.mask': return 'boneMask'
    case '.pose': return 'pose'
    case '.vfx': return 'particleSystem'
    case '.sequence': return 'sequence'
    case '.surface': return 'surface'
    case '.music': return 'music'
    case '.dialogue': return 'dialogue'
    case '.landscape': return 'landscapeGeometry'
    case '.spriteanim': return 'spriteAnim'
    case '.face': return 'face'
    case '.spritefx': return 'spriteEffect'
    case '.motiondb': return 'motionDatabase'
    case '.pointcloud': return 'pointCloud'
    case '.splats': return 'splats'
    case '.volumescan': return 'volumeScan'
    case '.video': return 'video'
    default: return 'image'
  }
}

/**
 * Force a user-typed name to keep its kind's extension, so renaming can never reclassify an asset.
 * The byte kinds keep whatever the user typed — their extension is the real one the bytes arrived under.
 */
export function ensureExt(name: string, kind: AssetKind, currentPath?: string): string {
  if (isRawByteKind(kind)) return name
  const want = currentPath ? extForEntry(kind, currentPath) : KIND_EXT[kind]
  const stem = stemOf(name) || name
  return `${stem}${want}`
}




/**
 * The extension an entry of `kind` keeps across a rename: its kind's, except a material instance, which is a
 * `material` under `.mati` (materialInstances.ts). Every other kind's older spellings (`.mesh`) are renamed away.
 */
export function extForEntry(kind: Exclude<AssetKind, RawByteKind>, path: string): string {
  if (kind === 'material' && extOf(path).toLowerCase() === MATERIAL_INSTANCE_EXT) return MATERIAL_INSTANCE_EXT
  return KIND_EXT[kind]
}

/**
 * Where a new material instance lands: in a `MaterialInstances` folder beside its parent (the layout a model import
 * makes: `Oak/Oak.mat`, `Oak/MaterialInstances/`), or in `/Material Instances` when the parent sits in an external
 * root (Poly Haven, Creator), which holds only what came from there. Undefined while the parent has no folder yet,
 * which means the landing folder, where the parent lands too.
 */
export function materialInstanceHome(parentFolder: string | undefined, externalRoots: readonly string[]): string | undefined {
  if (parentFolder === undefined) return undefined
  return externalRoots.some(root => isUnder(parentFolder, root))
    ? MATERIAL_INSTANCES_FOLDER
    : joinPath(parentFolder, MATERIAL_INSTANCES_SUBFOLDER)
}

/** Where the instances of a material in an external root are kept. */
export const MATERIAL_INSTANCES_FOLDER = '/Material Instances'
/** The folder beside a material that holds its instances. */
export const MATERIAL_INSTANCES_SUBFOLDER = 'MaterialInstances'

/** A path in `dir` for `stem`+`ext` that isn't already in `taken`, suffixing ' (2)', ' (3)', … */
export function uniquePath(taken: Set<string>, dir: string, stem: string, ext: string): string {
  const safeStem = (stem || 'unnamed').replace(/\//g, '-')
  let candidate = joinPath(dir, `${safeStem}${ext}`)
  let n = 2
  while (taken.has(candidate)) candidate = joinPath(dir, `${safeStem} (${n++})${ext}`)
  return candidate
}

/** path -> entry. The reverse mapping the drag-out patch and the event bridge look assets up through. */
export function indexByPath(vfs: VfsIndex): Map<string, VfsEntry> {
  const map = new Map<string, VfsEntry>()
  for (const e of vfs.entries) map.set(e.path, e)
  return map
}

function assetKey(kind: AssetKind, assetId: string): string {
  return `${kind}:${assetId}`
}

/** 'kind:assetId' -> entry. */
export function indexByAsset(vfs: VfsIndex): Map<string, VfsEntry> {
  const map = new Map<string, VfsEntry>()
  for (const e of vfs.entries) map.set(assetKey(e.kind, e.assetId), map.get(assetKey(e.kind, e.assetId)) ?? e)
  return map
}



/**
 * Of `paths`, the ones that can actually move into `target`. Every multi-item move must pass through this
 * before SVAR's store sees it: descendants of a moved folder, the target or its ancestors, and paths
 * already in the target each throw or silently cancel the whole batch.
 */
export function movablePaths(paths: string[], target: string, isKnown: (path: string) => boolean): string[] {
  return topMostIds(paths).filter(src =>
    src !== '/' && isKnown(src) && !isUnder(target, src) && dirOf(src) !== target)
}

/** Everything (entries + folders) at or beneath any of `ids`. Folders expand recursively. */
export function subtreeOf(vfs: VfsIndex, ids: string[]): { entries: VfsEntry[]; folders: string[] } {
  const folderSet = new Set(vfs.folders)
  const entries: VfsEntry[] = []
  const folders: string[] = []
  const seenEntry = new Set<string>()
  const seenFolder = new Set<string>()

  for (const id of ids) {
    if (folderSet.has(id)) {
      for (const f of vfs.folders) {
        if (isUnder(f, id) && !seenFolder.has(f)) { seenFolder.add(f); folders.push(f) }
      }
      for (const e of vfs.entries) {
        if (isUnder(e.path, id) && !seenEntry.has(e.path)) { seenEntry.add(e.path); entries.push(e) }
      }
    } else {
      const e = vfs.entries.find(x => x.path === id)
      if (e && !seenEntry.has(e.path)) { seenEntry.add(e.path); entries.push(e) }
    }
  }
  return { entries, folders }
}

/**
 * Rewrite every path at or beneath `oldPrefix` to sit under `newPrefix`.
 * SVAR's FileTree.renameFiles remaps descendants but reports only the top-level id, so this repeats it.
 */
export function remapSubtree(vfs: VfsIndex, oldPrefix: string, newPrefix: string): VfsIndex {
  if (oldPrefix === newPrefix) return vfs
  const remap = (p: string) => (isUnder(p, oldPrefix) ? newPrefix + p.slice(oldPrefix.length) : p)
  return {
    ...vfs,
    folders: withAncestors(vfs.folders.map(remap)),
    entries: vfs.entries.map(e => (isUnder(e.path, oldPrefix) ? { ...e, path: remap(e.path) } : e)),
  }
}

export function applyCreateFolder(vfs: VfsIndex, path: string): VfsIndex {
  if (!path || path === '/' || vfs.folders.includes(path)) return vfs
  return { ...vfs, folders: withAncestors([...vfs.folders, path]) }
}

/** Move/rename a single path (file or folder). Folders take their whole subtree along. */
export function applyMoveOne(vfs: VfsIndex, oldPath: string, newPath: string): VfsIndex {
  if (oldPath === newPath) return vfs
  if (vfs.folders.includes(oldPath)) return remapSubtree(vfs, oldPath, newPath)
  return {
    ...vfs,
    folders: withAncestors([...vfs.folders, ...ancestorsOf(newPath)]),
    entries: vfs.entries.map(e => (e.path === oldPath ? { ...e, path: newPath } : e)),
  }
}

/** Apply a batch of [oldPath, newPath] moves in order. */
export function applyMoves(vfs: VfsIndex, pairs: [string, string][]): VfsIndex {
  let next = vfs
  for (const [from, to] of pairs) next = applyMoveOne(next, from, to)
  return next
}

/** Remove the given paths and everything beneath them. */
export function applyDelete(vfs: VfsIndex, ids: string[]): VfsIndex {
  const gone = (p: string) => ids.some(id => isUnder(p, id))
  return {
    ...vfs,
    folders: vfs.folders.filter(f => !gone(f)),
    entries: vfs.entries.filter(e => !gone(e.path)),
  }
}

/** Add an entry verbatim (the caller has already picked a free path). */
export function applyAdd(vfs: VfsIndex, entry: VfsEntry): VfsIndex {
  return {
    ...vfs,
    folders: withAncestors([...vfs.folders, ...ancestorsOf(entry.path)]),
    entries: [...vfs.entries, entry],
  }
}

// ---------------------------------------------------------------------------------------------------
// Repair — the one place the index's structural invariants are enforced.
// ---------------------------------------------------------------------------------------------------

/**
 * Coerce anything index-shaped into an index satisfying the four invariants every consumer may assume:
 *   1. every path is absolute, has no empty segment and no trailing slash;
 *   2. every entry path's ancestors are present in `folders`;
 *   3. no path is claimed twice — not by two entries, and not by a folder and an entry;
 *   4. no asset (kind + assetId) is indexed twice.
 * Breaking (2) makes SVAR's FileTree throw on its next sync, and the bad state persists in IndexedDB.
 * Pure, idempotent and total; `notes` lists what had to be changed.
 */
export function repairVfs(vfs: VfsIndex | null | undefined): { next: VfsIndex; notes: string[] } {
  const notes: string[] = []
  const folders: string[] = []
  const folderSet = new Set<string>()
  const entries: VfsEntry[] = []

  for (const raw of Array.isArray(vfs?.folders) ? vfs!.folders : []) {
    if (typeof raw !== 'string') continue
    const path = normalizePath(raw)
    if (!path || path === '/') continue
    if (folderSet.has(path)) { notes.push(`duplicate folder "${path}"`); continue }
    if (path !== raw) notes.push(`folder "${raw}" → "${path}"`)
    folderSet.add(path)
    folders.push(path)
  }

  // Ancestors first, so an entry can never be re-homed over a folder that only appears later.
  for (const raw of Array.isArray(vfs?.entries) ? vfs!.entries : []) {
    if (!raw || typeof raw.path !== 'string') continue
    for (const a of ancestorsOf(normalizePath(raw.path))) if (!folderSet.has(a)) folderSet.add(a)
  }

  const taken = new Set<string>(folderSet)
  const seenAsset = new Set<string>()

  for (const raw of Array.isArray(vfs?.entries) ? vfs!.entries : []) {
    if (!raw || typeof raw.path !== 'string' || typeof raw.assetId !== 'string' || !raw.kind) {
      notes.push('dropped a malformed entry')
      continue
    }
    const path = normalizePath(raw.path)
    if (!path || path === '/' || !baseOf(path)) {
      notes.push(`dropped "${raw.path}" (no name)`)
      continue
    }

    const key = assetKey(raw.kind, raw.assetId)
    if (seenAsset.has(key)) {
      notes.push(`dropped "${path}" (${KIND_LABEL[raw.kind]} already indexed)`)
      continue
    }
    seenAsset.add(key)

    // On a path collision the newcomer moves and the incumbent stays; folders outrank files.
    let final = path
    if (taken.has(path)) {
      const ext = extOf(path)
      final = uniquePath(taken, dirOf(path), stemOf(path), ext)
      notes.push(`"${path}" was claimed twice → "${final}"`)
    } else if (path !== raw.path) {
      notes.push(`entry "${raw.path}" → "${path}"`)
    }
    taken.add(final)
    for (const a of ancestorsOf(final)) if (!folderSet.has(a)) folderSet.add(a)
    entries.push({ ...raw, path: final })
  }

  const closed = withAncestors(folderSet)
  if (closed.length !== folders.length) {
    const added = closed.filter(f => !folders.includes(f))
    if (added.length) notes.push(`restored ${added.length} missing folder(s): ${added.slice(0, 5).join(', ')}`)
  }

  return { next: { version: 1, folders: closed, entries }, notes }
}

/** '/a//b/' -> '/a/b'. Forces an absolute path and removes empty segments. */
function normalizePath(path: string): string {
  const parts = path.split('/').filter(Boolean)
  return parts.length ? `/${parts.join('/')}` : ''
}

// ---------------------------------------------------------------------------------------------------
// Reconciliation — the bridge between the flat libraries and the path index.
// ---------------------------------------------------------------------------------------------------

/**
 * Does this path's stem still represent `name`? A disambiguating ' (2)' suffix still counts, otherwise
 * the reconciler would read it as a rename on every pass and never reach a fixed point.
 */
export function stemRepresents(stem: string, name: string): boolean {
  if (stem === name) return true
  const m = /^(.*) \(\d+\)$/.exec(stem)
  return m ? m[1] === name : false
}

type ReconcileOpts = {
  /** Folder that assets created outside the explorer land in (the folder the user is browsing). */
  landingFolder?: string
  /**
   * Drop entries whose asset no longer exists. Only safe once the IndexedDB libraries have loaded; they
   * start as [] and pruning before that wipes the user's whole layout. Textures need `pruneTextures` too.
   */
  prune?: boolean
  /**
   * Also drop texture entries whose texture is gone. Only pass this once `preloadTextures()` has resolved
   * AND the initial scene is restored; before that every entry looks orphaned.
   */
  pruneTextures?: boolean
  /** Rough byte size for a newly indexed asset (computed once, at index time — never per render). */
  sizeOf?: (kind: AssetKind, assetId: string) => number | undefined
  /**
   * The folder an asset is KEPT in, when something owns its place (the Creator sync's /Creator folders).
   * Unlike the landing folder this is an invariant within the pin's top-level folder: a pinned asset that sits
   * anywhere else in it is moved back. One the user moved out of that folder (Creator assets can be moved into the
   * application's folders, utils/assetRoots.ts) stays where they put it.
   * Raw-byte kinds go into its `Source` subfolder, as they do under the landing folder.
   */
  pinnedFolder?: (kind: AssetKind, assetId: string) => string | undefined
  /**
   * The folder a NEW asset lands in when something asked for one (an asset source's download goes to the folder
   * it was dropped on, or `/Poly Haven/Models/…`). Only for an asset with no entry yet: once indexed it stays
   * wherever the user moves it, unlike a pin. Raw-byte kinds go into its `Source` subfolder.
   */
  placeFolder?: (kind: AssetKind, assetId: string, folderOf: (kind: AssetKind, assetId: string) => string | undefined) => string | undefined
  /**
   * The folder an asset is to be MOVED to, indexed or not (utils/vfsPlacements.ts relocateAssets: a model import
   * sorting the textures it registered while reading the file into its materials' folders). The caller forgets it
   * once the asset is there (settleRelocations), so it moves an asset once and never fights the user. Raw-byte
   * kinds go into its `Source` subfolder. A pin wins over it.
   */
  relocate?: (kind: AssetKind, assetId: string) => string | undefined
}

/**
 * Self-healing pass, run whenever a library changes: indexes assets created outside the explorer into
 * `landingFolder`, re-syncs stems after an external rename, closes the folder set under its ancestors and
 * optionally prunes dead entries. Idempotent; `changed` lets the caller skip a state update + IDB write.
 */
export function reconcileVfs(prev: VfsIndex, libs: LibSnapshot, opts: ReconcileOpts = {}): { next: VfsIndex; changed: boolean } {
  const landing = opts.landingFolder && opts.landingFolder !== '/' ? opts.landingFolder : '/'
  const byAsset = indexByAsset(prev)
  const taken = new Set<string>([...prev.entries.map(e => e.path), ...prev.folders])
  const liveTextures = new Set(libs.textureIds ?? [])

  const entries: VfsEntry[] = []
  const kept = new Set<VfsEntry>()
  let changed = false

  /**
   * Where an asset of this kind lands when it has no entry yet. Images go into a `Source` subfolder of
   * the landing folder, so the textures that read them keep the flat, familiar tree and the raw bytes sit
   * out of the way one level down.
   *
   * A DEFAULT, never an invariant: this runs only for an asset with no entry, so an image the user drags
   * back out stays where they put it. The reconciler must not fight the user over folder layout.
   */
  const landingFor = (kind: AssetKind): string =>
    isRawByteKind(kind) ? joinPath(landing, SOURCE_FOLDER) : landing

  const pinOf = (kind: AssetKind, assetId: string): string | undefined => {
    const pin = opts.pinnedFolder?.(kind, assetId)
    return pin && isRawByteKind(kind) ? joinPath(pin, SOURCE_FOLDER) : pin
  }

  // Where each asset is, as of this pass: an asset indexed earlier in it (a material made in the same batch as its
  // instance) is found here before it reaches `prev`.
  const pathNow = new Map<string, string>()
  const folderOf = (kind: AssetKind, assetId: string): string | undefined => {
    const key = assetKey(kind, assetId)
    const path = pathNow.get(key) ?? byAsset.get(key)?.path
    return path === undefined ? undefined : dirOf(path)
  }

  const placeOf = (kind: AssetKind, assetId: string): string | undefined => {
    const place = opts.placeFolder?.(kind, assetId, folderOf)
    return place && isRawByteKind(kind) ? joinPath(place, SOURCE_FOLDER) : place
  }

  /** `extOverride`: a material instance's `.mati` (its kind stays `material`). */
  const visit = (kind: AssetKind, assetId: string, name: string, extOverride?: string) => {
    const ext = isRawByteKind(kind) ? extOf(name) : (extOverride ?? KIND_EXT[kind])
    const existing = byAsset.get(assetKey(kind, assetId))
    const pin = pinOf(kind, assetId)

    const relocation = opts.relocate?.(kind, assetId)

    if (!existing) {
      const stem = isRawByteKind(kind) ? stemOf(name) : name
      const moveTo = relocation === undefined ? undefined : isRawByteKind(kind) ? joinPath(relocation, SOURCE_FOLDER) : relocation
      const path = uniquePath(taken, pin ?? moveTo ?? placeOf(kind, assetId) ?? landingFor(kind), stem, ext)
      taken.add(path)
      pathNow.set(assetKey(kind, assetId), path)
      entries.push({ path, kind, assetId, created: Date.now(), size: opts.sizeOf?.(kind, assetId) })
      changed = true
      return
    }

    kept.add(existing)
    // Pinned somewhere else in the pin's own top-level folder: back to its folder, under its current name.
    if (pin && dirOf(existing.path) !== pin && isUnder(existing.path, topFolderOf(pin))) {
      taken.delete(existing.path)
      const stem = isRawByteKind(kind) ? stemOf(name) : name
      const path = uniquePath(taken, pin, stem, ext)
      taken.add(path)
      entries.push({ ...existing, path })
      changed = true
      return
    }
    // Asked to move once (a model import sorting what it registered early): to its folder, under its current name.
    // A pinned asset only into its pin's folder (the Creator sync sorting a texture its .glb registered, and the
    // explorer indexed in the landing folder before the pin was published), never away from it.
    const relocateTo = relocation === undefined ? undefined : isRawByteKind(kind) ? joinPath(relocation, SOURCE_FOLDER) : relocation
    if (relocateTo !== undefined && (!pin || pin === relocateTo)) {
      const folder = relocateTo
      if (dirOf(existing.path) !== folder) {
        taken.delete(existing.path)
        const stem = isRawByteKind(kind) ? stemOf(name) : name
        const path = uniquePath(taken, folder, stem, ext)
        taken.add(path)
        pathNow.set(assetKey(kind, assetId), path)
        entries.push({ ...existing, path })
        changed = true
        return
      }
    }
    // A material that became an instance, or an instance flattened when its parent was deleted: the same file
    // under the other extension, in the same folder (the folder sink sees a rename, never a delete and an add).
    if (kind === 'material' && extOf(existing.path).toLowerCase() !== ext) {
      taken.delete(existing.path)
      const path = uniquePath(taken, dirOf(existing.path), name, ext)
      taken.add(path)
      pathNow.set(assetKey(kind, assetId), path)
      entries.push({ ...existing, path })
      changed = true
      return
    }
    // A byte asset's name IS the filename it arrived under; for every other kind the record's `name` wins.
    if (!isRawByteKind(kind) && !stemRepresents(stemOf(existing.path), name)) {
      taken.delete(existing.path)
      const path = uniquePath(taken, dirOf(existing.path), name, ext)
      taken.add(path)
      entries.push({ ...existing, path })
      changed = true
      return
    }
    entries.push(existing)
  }

  for (const m of libs.materials) visit('material', m.id, m.name, isMaterialInstance(m) ? MATERIAL_INSTANCE_EXT : undefined)
  for (const m of libs.terrainMaterials) visit('terrainMaterial', m.id, m.name)
  for (const t of libs.templates) visit('template', t.id, t.name)
  for (const m of libs.models) visit('model', m.id, m.name)
  for (const s of libs.scripts) visit('script', s.id, s.name)
  for (const f of libs.animationFields) visit('animationField', f.id, f.name)
  for (const a of libs.animations) visit('animation', a.id, a.name)
  for (const r of libs.rigs) visit('rig', r.id, r.name)
  for (const t of libs.tilesets) visit('tileset', t.id, t.name)
  for (const b of libs.aiBrains) visit('aiBrain', b.id, b.name)
  for (const c of libs.animControllers) visit('animController', c.id, c.name)
  for (const m of libs.boneMasks) visit('boneMask', m.id, m.name)
  for (const p of libs.poseAssets) visit('pose', p.id, p.name)
  for (const p of libs.particleSystems) visit('particleSystem', p.id, p.name)
  for (const q of libs.sequences) visit('sequence', q.id, q.name)
  for (const s of libs.surfaces ?? []) visit('surface', s.id, s.name)
  for (const m of libs.musicAssets ?? []) visit('music', m.id, m.name)
  for (const d of libs.dialogueAssets ?? []) visit('dialogue', d.id, d.name)
  for (const g of libs.landscapeGeometries ?? []) visit('landscapeGeometry', g.id, g.name)
  for (const a of libs.spriteAnimAssets ?? []) visit('spriteAnim', a.id, a.name)
  for (const f of libs.faces ?? []) visit('face', f.id, f.name)
  for (const e of libs.spriteEffects ?? []) visit('spriteEffect', e.id, e.name)
  for (const d of libs.motionDatabases ?? []) visit('motionDatabase', d.id, d.name)
  for (const p of libs.pointClouds ?? []) visit('pointCloud', p.id, p.name)
  for (const s of libs.splatAssets ?? []) visit('splats', s.id, s.name)
  for (const v of libs.volumeScanAssets ?? []) visit('volumeScan', v.id, v.name)
  for (const v of libs.videoAssets ?? []) visit('video', v.id, v.name)
  for (const s of libs.scenes) visit('scene', s.id, s.name)
  // Both halves of the image/texture split are ordinary libraries now — the entries no longer come from
  // whatever happens to be registered in the TextureManager.
  for (const i of libs.images) visit('image', i.id, i.name)
  for (const t of libs.textures) visit('texture', t.id, t.name)
  // The audio split behaves exactly like the image/texture one, down to the pruning gate below: both
  // halves are minted by a reconciler reading the AudioManager, so they are only trustworthy once
  // preloadAudio has settled.
  for (const a of libs.audioSources) visit('audioSource', a.id, a.name)
  for (const s of libs.soundSamples) visit('soundSample', s.id, s.name)

  // An unvisited entry may just be a library that hasn't loaded, so keep it unless pruning is allowed.
  for (const e of prev.entries) {
    if (kept.has(e)) continue
    // Both split halves are gated on pruneTextures: they are populated from the TextureManager by the
    // asset reconciler, so they are only trustworthy once preloadTextures has settled.
    // Both split halves of BOTH byte kinds are gated on pruneTextures: all four are populated by asset
    // reconcilers reading a manager, so they are only trustworthy once the preload has settled.
    const fromManager = isRawByteKind(e.kind) || e.kind === 'texture' || e.kind === 'soundSample'
    // Never an image or texture the TextureManager still holds: its record is about to be minted (the
    // asset reconciler runs in the same commit that arms pruneTextures, a render behind this pass), and
    // pruning it here re-lands it at the root under its hash id the moment the record arrives. That is
    // how a freshly imported project used to open with every texture loose in the root folder.
    const live = (e.kind === 'texture' || e.kind === 'image') && liveTextures.has(e.assetId)
    const prunable = !live && (fromManager ? opts.pruneTextures : opts.prune)
    if (prunable) { changed = true; continue }
    entries.push(e)
  }

  const folders = withAncestors([...prev.folders, ...entries.flatMap(e => ancestorsOf(e.path))])
  // Compare the folder SETS, not their lengths: withAncestors dedupes, so a duplicate in prev.folders can
  // mask a genuinely missing ancestor, and an un-closed index makes the file manager throw on next sync.
  if (folders.length !== prev.folders.length || folders.some((f, i) => f !== prev.folders[i])) changed = true

  if (!changed) return { next: prev, changed: false }
  return { next: { version: 1, folders, entries }, changed: true }
}

// ---------------------------------------------------------------------------------------------------
// Audit — assets that exist in a library but do not show up in the explorer.
// ---------------------------------------------------------------------------------------------------

/**
 * Why an asset is invisible. The distinction is the whole point: it says which of the two layers dropped
 * it, which is not something you can tell by looking at the explorer.
 *  - 'no-entry'    the index never got a VfsEntry for it (reconcileVfs didn't index it)
 *  - 'not-in-tree' it HAS an entry, but the file manager's own store isn't showing that path (a desync)
 */
export type MissingReason = 'no-entry' | 'not-in-tree'

export type MissingAsset = {
  kind: AssetKind
  assetId: string
  name: string
  reason: MissingReason
  path?: string // set for 'not-in-tree'
}

/**
 * Every library asset that the explorer isn't showing.
 *
 * `treeIds` is the set of ids the file manager's store currently holds (api.serialize). Pass it to catch
 * store desyncs; omit it to check the index alone.
 */
export function findMissingFromExplorer(vfs: VfsIndex, libs: LibSnapshot, treeIds?: Set<string>): MissingAsset[] {
  const byAsset = indexByAsset(vfs)
  const out: MissingAsset[] = []
  // An image a texture is made from is left out of the tree on purpose (buildFileManagerData): not a desync.
  const alive = aliveIds(libs)
  const textured = new Set(vfs.entries.filter(e => e.kind === 'texture' && alive.texture.has(e.assetId)).map(e => e.assetId))

  const check = (kind: AssetKind, assetId: string, name: string) => {
    const entry = byAsset.get(assetKey(kind, assetId))
    if (!entry) {
      out.push({ kind, assetId, name, reason: 'no-entry' })
      return
    }
    if (kind === 'image' && textured.has(assetId)) return
    if (treeIds && !treeIds.has(entry.path))
      out.push({ kind, assetId, name, reason: 'not-in-tree', path: entry.path })
  }

  for (const m of libs.materials) check('material', m.id, m.name)
  for (const m of libs.terrainMaterials) check('terrainMaterial', m.id, m.name)
  for (const t of libs.templates) check('template', t.id, t.name)
  for (const m of libs.models) check('model', m.id, m.name)
  for (const s of libs.scripts) check('script', s.id, s.name)
  for (const f of libs.animationFields) check('animationField', f.id, f.name)
  for (const a of libs.animations) check('animation', a.id, a.name)
  for (const r of libs.rigs) check('rig', r.id, r.name)
  for (const t of libs.tilesets) check('tileset', t.id, t.name)
  for (const b of libs.aiBrains) check('aiBrain', b.id, b.name)
  for (const c of libs.animControllers) check('animController', c.id, c.name)
  for (const m of libs.boneMasks) check('boneMask', m.id, m.name)
  for (const p of libs.poseAssets) check('pose', p.id, p.name)
  for (const p of libs.particleSystems) check('particleSystem', p.id, p.name)
  for (const q of libs.sequences) check('sequence', q.id, q.name)
  for (const s of libs.surfaces ?? []) check('surface', s.id, s.name)
  for (const m of libs.musicAssets ?? []) check('music', m.id, m.name)
  for (const d of libs.dialogueAssets ?? []) check('dialogue', d.id, d.name)
  for (const g of libs.landscapeGeometries ?? []) check('landscapeGeometry', g.id, g.name)
  for (const a of libs.spriteAnimAssets ?? []) check('spriteAnim', a.id, a.name)
  for (const f of libs.faces ?? []) check('face', f.id, f.name)
  for (const e of libs.spriteEffects ?? []) check('spriteEffect', e.id, e.name)
  for (const d of libs.motionDatabases ?? []) check('motionDatabase', d.id, d.name)
  for (const p of libs.pointClouds ?? []) check('pointCloud', p.id, p.name)
  for (const s of libs.splatAssets ?? []) check('splats', s.id, s.name)
  for (const v of libs.volumeScanAssets ?? []) check('volumeScan', v.id, v.name)
  for (const v of libs.videoAssets ?? []) check('video', v.id, v.name)
  for (const s of libs.scenes) check('scene', s.id, s.name)
  for (const i of libs.images) check('image', i.id, i.name)
  for (const t of libs.textures) check('texture', t.id, t.name)
  for (const a of libs.audioSources) check('audioSource', a.id, a.name)
  for (const s of libs.soundSamples) check('soundSample', s.id, s.name)

  return out
}

/** An index entry whose asset no longer exists — the opposite failure to {@link MissingAsset}. */
export type OrphanEntry = { path: string; kind: AssetKind; assetId: string }

/**
 * Entries pointing at an asset that is gone. Invisible in the explorer, but they hold their path in
 * `uniquePath`'s taken set forever, so re-importing the same file comes back as "Rock (2)".
 */
export function findOrphanEntries(vfs: VfsIndex, libs: LibSnapshot): OrphanEntry[] {
  const alive = aliveIds(libs)
  return vfs.entries
    .filter(e => !alive[e.kind]?.has(e.assetId))
    .map(e => ({ path: e.path, kind: e.kind, assetId: e.assetId }))
}

/** Index a missing asset: give it a fresh, unique path in `folder`. Idempotent per asset. */
export function restoreMissing(vfs: VfsIndex, missing: MissingAsset, folder: string, size?: number): VfsIndex {
  if (missing.reason !== 'no-entry') return vfs // already indexed; only the store is out of step
  const taken = new Set<string>([...vfs.entries.map(e => e.path), ...vfs.folders])
  const ext = isRawByteKind(missing.kind) ? extOf(missing.name) : KIND_EXT[missing.kind]
  const stem = isRawByteKind(missing.kind) ? stemOf(missing.name) : missing.name
  const path = uniquePath(taken, folder || '/', stem, ext)
  return applyAdd(vfs, { path, kind: missing.kind, assetId: missing.assetId, created: Date.now(), size })
}

// SVAR's IEntity, restated so vfs.ts stays free of library imports.
export type FmEntity = { id: string; type: 'file' | 'folder'; date?: Date; size?: number }

/** The ids each library currently holds, per kind. The single definition of "this asset still exists". */
function aliveIds(libs: LibSnapshot): Record<AssetKind, Set<string>> {
  return {
    material: new Set(libs.materials.map(m => m.id)),
    terrainMaterial: new Set(libs.terrainMaterials.map(m => m.id)),
    template: new Set(libs.templates.map(t => t.id)),
    model: new Set(libs.models.map(m => m.id)),
    script: new Set(libs.scripts.map(s => s.id)),
    animationField: new Set(libs.animationFields.map(f => f.id)),
    animation: new Set(libs.animations.map(a => a.id)),
    rig: new Set(libs.rigs.map(r => r.id)),
    tileset: new Set(libs.tilesets.map(t => t.id)),
    aiBrain: new Set(libs.aiBrains.map(b => b.id)),
    animController: new Set(libs.animControllers.map(c => c.id)),
    boneMask: new Set(libs.boneMasks.map(m => m.id)),
    pose: new Set(libs.poseAssets.map(p => p.id)),
    particleSystem: new Set(libs.particleSystems.map(p => p.id)),
    sequence: new Set(libs.sequences.map(q => q.id)),
    surface: new Set((libs.surfaces ?? []).map(s => s.id)),
    music: new Set((libs.musicAssets ?? []).map(m => m.id)),
    dialogue: new Set((libs.dialogueAssets ?? []).map(d => d.id)),
    landscapeGeometry: new Set((libs.landscapeGeometries ?? []).map(g => g.id)),
    spriteAnim: new Set((libs.spriteAnimAssets ?? []).map(a => a.id)),
    face: new Set((libs.faces ?? []).map(f => f.id)),
    spriteEffect: new Set((libs.spriteEffects ?? []).map(e => e.id)),
    motionDatabase: new Set((libs.motionDatabases ?? []).map(d => d.id)),
    pointCloud: new Set((libs.pointClouds ?? []).map(p => p.id)),
    splats: new Set((libs.splatAssets ?? []).map(s => s.id)),
    volumeScan: new Set((libs.volumeScanAssets ?? []).map(v => v.id)),
    video: new Set((libs.videoAssets ?? []).map(v => v.id)),
    scene: new Set(libs.scenes.map(s => s.id)),
    image: new Set(libs.images.map(i => i.id)),
    // The RECORD, not the live registration: a texture whose image failed to decode is still an asset the
    // user owns and can repair, and dropping its card would make it unreachable. Sound samples are judged
    // the same way, for the same reason.
    texture: new Set(libs.textures.map(t => t.id)),
    audioSource: new Set(libs.audioSources.map(a => a.id)),
    soundSample: new Set(libs.soundSamples.map(s => s.id)),
  }
}

/**
 * The flat `data[]` the SVAR file manager is initialised with. Folders come first, shallowest first —
 * FileTree.add resolves `byId(parent)` eagerly. The root '/' must not be emitted; FileTree creates it.
 * Entries whose asset no longer exists are skipped rather than dropped from the index.
 *
 * A texture's source image is not shown: the texture card is the asset, and its image (same id, kept in a
 * `Source` folder beside it) would list every texture twice. The index keeps the image entry, so moves,
 * deletes and reconcile see it as before; an image with no texture over it (a raw import) still shows. A
 * `Source` folder left with nothing to show is not shown either.
 */
export function buildFileManagerData(vfs: VfsIndex, libs: LibSnapshot): FmEntity[] {
  const alive = aliveIds(libs)
  const textured = new Set(vfs.entries.filter(e => e.kind === 'texture' && alive.texture.has(e.assetId)).map(e => e.assetId))

  const files: FmEntity[] = []
  for (const e of vfs.entries) {
    if (!alive[e.kind].has(e.assetId)) continue
    if (e.kind === 'image' && textured.has(e.assetId)) continue
    files.push({ id: e.path, type: 'file', date: e.created ? new Date(e.created) : undefined, size: e.size })
  }
  // Every folder that holds something shown, at any depth: a file, or a folder that is not a Source folder.
  const occupied = new Set<string>()
  const occupy = (p: string) => { for (let d = dirOf(p); d !== '/' && !occupied.has(d); d = dirOf(d)) occupied.add(d) }
  for (const f of files) occupy(f.id)
  for (const f of vfs.folders) if (baseOf(f) !== SOURCE_FOLDER) occupy(f)
  const folders = vfs.folders.filter(f => baseOf(f) !== SOURCE_FOLDER || occupied.has(f))
  return [...folders.map(f => ({ id: f, type: 'folder' as const })), ...files]
}
