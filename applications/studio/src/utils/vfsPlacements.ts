import type { AssetKind } from './vfs'
import { onProjectClose } from './projectLifecycle'

// Where NEW assets should first appear in the asset explorer, when whatever made them asked for a folder: an
// asset-source download dropped on a folder, or one placed from the viewport into `/Poly Haven/Models/<Name>`.
// The explorer's reconcile (VfsContext → reconcileVfs `placeFolder`) reads it for an asset that has no entry yet,
// and only then: once indexed, the asset stays wherever the user moves it. Recorded BEFORE the asset is added to
// its library, because the reconcile that indexes it can run on the very next render.
//
// A texture's image shares the texture's id (reconcileTextureAssets), so placing a texture id places both.

const placements = new Map<string, string>()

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

onProjectClose(() => placements.clear())
