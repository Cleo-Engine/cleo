import { baseOf, dirOf, extOf, isUnder, stemOf, subtreeOf, topMostIds, uniquePath, type AssetKind, type VfsEntry, type VfsIndex } from '../../utils/vfs'
import { externalRootOf, landingFolderFor } from '../../utils/assetRoots'

// The asset explorer's Duplicate (right-click, or Ctrl+D): where each copy goes and what it is called, worked out
// from the folder index alone so it can be tested without the libraries. useFileManagerBridge then mints an asset
// behind each planned path (assetKinds.ts duplicateAsset: a new id, the same references).

/** One asset to copy and the path its copy takes. */
export interface PlannedCopy {
  readonly source: VfsEntry
  readonly path: string
}

export interface DuplicatePlan {
  /** Folders the copies need that do not exist yet: a duplicated folder and every folder inside it. */
  readonly folders: string[]
  readonly copies: PlannedCopy[]
}

/** "Rock (3)" → "Rock": a copy of a copy counts on from the original's name rather than reading "Rock (3) (2)". */
export function copyBaseName(name: string): string {
  return name.replace(/ \(\d+\)$/, '') || name
}

/**
 * Copies of `paths` (files and folders) beside their originals, each named like the original with the first free
 * " (n)": "Rock.mat" → "Rock (2).mat", a material instance keeping its `.mati`, a folder "Props" → "Props (2)" with
 * everything in it. A folder and something inside it, both selected, copy once (as the folder).
 *
 * Nothing is made inside Poly Haven, Sketchfab or Creator (utils/assetRoots.ts): a copy of something there lands in
 * `landing`, the folder being browsed when that is an application folder, else the application's root. The roots
 * themselves are not copied.
 */
export function planDuplicate(vfs: VfsIndex, paths: readonly string[], opts: { roots: readonly string[]; landing: string }): DuplicatePlan {
  const folderSet = new Set(vfs.folders)
  const entryPaths = new Set(vfs.entries.map(e => e.path))
  const isRoot = (path: string) => path === '/' || opts.roots.includes(path)
  const known = paths.filter(p => !isRoot(p) && (folderSet.has(p) || entryPaths.has(p)))
  // Everything already named, plus every copy planned so far: two selected "Rock"s become "Rock (2)" and "Rock (3)".
  const taken = new Set<string>([...vfs.folders, ...entryPaths])
  const landing = landingFolderFor(opts.landing, opts.roots)
  const targetOf = (path: string) => {
    const dir = dirOf(path)
    return externalRootOf(dir, opts.roots) ? landing : dir
  }

  // Each planned folder and the folder it copies, to drop one that only the skipped files below would fill.
  const folders: { path: string; from: string }[] = []
  const copies: PlannedCopy[] = []
  for (const path of topMostIds(known)) {
    const dir = targetOf(path)
    if (folderSet.has(path)) {
      const to = uniquePath(taken, dir, copyBaseName(baseOf(path)), '')
      taken.add(to)
      folders.push({ path: to, from: path })
      const sub = subtreeOf(vfs, [path])
      for (const f of sub.folders) {
        if (f === path) continue
        const mapped = to + f.slice(path.length)
        taken.add(mapped)
        folders.push({ path: mapped, from: f })
      }
      for (const e of sub.entries) {
        const mapped = to + e.path.slice(path.length)
        taken.add(mapped)
        copies.push({ source: e, path: mapped })
      }
      continue
    }
    const source = vfs.entries.find(e => e.path === path)
    if (!source) continue
    const to = uniquePath(taken, dir, copyBaseName(stemOf(path)), extOf(path))
    taken.add(to)
    copies.push({ source, path: to })
  }

  const kept = withoutSharedSources(copies)
  // A folder only the images left out filled (a `Source`) is not made; one that was empty to begin with still is.
  const keptFolders = folders.filter(f =>
    kept.some(c => isUnder(c.path, f.path)) || !vfs.entries.some(e => isUnder(e.path, f.from)))
  return { folders: keptFolders.map(f => f.path), copies: kept }
}

/** The kind made from a raw byte asset, sharing its id: an image's texture, an audio file's sound sample. */
const DERIVED_KIND: Partial<Record<AssetKind, AssetKind>> = { image: 'texture', audioSource: 'soundSample' }

/**
 * `copies` without the image of a texture (the audio file of a sound sample) copied with it. Both carry the same id:
 * the texture's copy already reads the image's bytes, and a copy of the image as well would come back on the next
 * load as a third asset, a texture of its own under a hash name at the top of the application's files. An image copied
 * without its texture stays. Duplicate and Copy then Paste both go through it.
 */
export function withoutSharedSources<T extends { source: Pick<VfsEntry, 'kind' | 'assetId'> }>(copies: readonly T[]): T[] {
  const copied = new Set(copies.map(c => `${c.source.kind}:${c.source.assetId}`))
  return copies.filter(c => {
    const derived = DERIVED_KIND[c.source.kind]
    return !derived || !copied.has(`${derived}:${c.source.assetId}`)
  })
}
