import { SOURCE_FOLDER, dirOf, isRawByteKind, joinPath, type AssetKind } from './vfs'
import { onProjectClose } from './projectLifecycle'

// Where NEW assets should first appear in the asset explorer, when whatever made them asked for a folder: an
// asset-source download dropped on a folder, or one placed from the viewport into `/Poly Haven/Models/<Name>`.
// The explorer's reconcile (VfsContext → reconcileVfs `placeFolder`) reads it for an asset that has no entry yet,
// and only then: once indexed, the asset stays wherever the user moves it. Recorded BEFORE the asset is added to
// its library, because the reconcile that indexes it can run on the very next render.
//
// A texture's image shares the texture's id (reconcileTextureAssets), so placing a texture id places both.
//
// A RELOCATION is the one exception, for what a model import registers before it knows where it goes: its textures
// are registered while the file is read, and can be indexed (in the folder being browsed) while the import review is
// still open, before the import has sorted them into their materials' folders. A relocation moves such an entry once,
// on the next reconcile, and is then forgotten: the user's own moves are never undone.
//
// The importer lives outside the explorer's provider, so the explorer also lends it a view of its folders
// (`registerVfsView`): which exist, and where something new lands.

const placements = new Map<string, string>()
const relocations = new Map<string, string>()

const keyOf = (kind: AssetKind, id: string) => `${kind}:${id}`

/** A folder path as the explorer holds it: absolute, `/`-separated, no empty or trailing segment. */
export function normalizeFolder(folder: string): string {
  const parts = folder.split('/').map(p => p.trim()).filter(Boolean)
  return parts.length ? `/${parts.join('/')}` : '/'
}

/** The assets of `kind` with these ids land in `folder` when they are first indexed. */
export function placeAssetsIn(folder: string, kind: AssetKind, ids: Iterable<string>): void {
  const target = normalizeFolder(folder)
  for (const id of ids) {
    if (!id) continue
    placements.set(keyOf(kind, id), target)
    // A texture's image row has the same id and lands beside it (in its Source subfolder).
    if (kind === 'texture') placements.set(keyOf('image', id), target)
  }
}

/** The folder a new asset was asked to land in, if any. */
export function placementFor(kind: AssetKind, id: string): string | undefined {
  return placements.get(keyOf(kind, id))
}

/**
 * The assets of `kind` with these ids go to `folder`: where they land when first indexed, and, once, where they move
 * to if they were indexed already. A texture's image goes with it (into its Source subfolder).
 */
export function relocateAssets(folder: string, kind: AssetKind, ids: Iterable<string>): void {
  const target = normalizeFolder(folder)
  const list = [...ids].filter(Boolean)
  placeAssetsIn(target, kind, list)
  for (const id of list) {
    relocations.set(keyOf(kind, id), target)
    if (kind === 'texture') relocations.set(keyOf('image', id), target)
  }
}

/** The folder an indexed asset is still to be moved to, if any. */
export function relocationFor(kind: AssetKind, id: string): string | undefined {
  return relocations.get(keyOf(kind, id))
}

/**
 * Forget every relocation whose asset is now indexed in its folder (an image in that folder's Source): it has moved,
 * and from here on it stays wherever the user puts it. Run on each committed index (VfsContext), never inside a
 * state updater, which React may run twice.
 */
export function settleRelocations(entries: readonly { kind: AssetKind; assetId: string; path: string }[]): void {
  if (!relocations.size) return
  for (const e of entries) {
    const target = relocations.get(keyOf(e.kind, e.assetId))
    if (target === undefined) continue
    const folder = isRawByteKind(e.kind) ? joinPath(target, SOURCE_FOLDER) : target
    if (dirOf(e.path) === folder) relocations.delete(keyOf(e.kind, e.assetId))
  }
}

// --- the explorer's view, lent to the importer ---------------------------------------------------------------------

interface VfsView {
  /** Every folder the explorer holds. */
  folders(): readonly string[]
  /** Where something new lands: the folder being browsed when it is the application's own, else the application's root. */
  landing(): string
  /** The folder an indexed asset is filed in, if it is indexed. */
  folderOf?(kind: AssetKind, id: string): string | undefined
}

let view: VfsView | null = null

/** The explorer's provider lends its view while it is mounted (VfsContext). */
export function registerVfsView(next: VfsView | null): void {
  view = next
}

/** Where something new lands now ('/' before the explorer has loaded). */
export function landingFolder(): string {
  return view?.landing() ?? '/'
}

/** The folder asset `id` of `kind` is filed in, when the explorer has indexed it (a new part lands beside its model). */
export function folderOfAsset(kind: AssetKind, id: string): string | undefined {
  return view?.folderOf?.(kind, id)
}

/** Names of the folders directly inside `parent`. */
export function childFolderNames(parent: string): string[] {
  const p = normalizeFolder(parent)
  const prefix = p === '/' ? '/' : `${p}/`
  return (view?.folders() ?? [])
    .filter(f => f.startsWith(prefix) && f.length > prefix.length && !f.slice(prefix.length).includes('/'))
    .map(f => f.slice(prefix.length))
}

/**
 * A new folder for `name` inside `parent`, named apart from the folders already there, ignoring case:
 * `/Props/Chair`, or `/Props/Chair (2)` when a Chair is there already. `alsoTaken`: names claimed but not made yet
 * (the other models of one import).
 */
export function uniqueChildFolder(parent: string, name: string, alsoTaken: Iterable<string> = []): string {
  const p = normalizeFolder(parent)
  const taken = new Set([...childFolderNames(p), ...alsoTaken].map(n => n.toLowerCase()))
  let candidate = name
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${name} (${n})`
  return normalizeFolder(`${p}/${candidate}`)
}

onProjectClose(() => { placements.clear(); relocations.clear() })
