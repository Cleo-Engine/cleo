import { baseOf, dirOf, extOf, stemOf, subtreeOf, topMostIds, uniquePath, type VfsEntry, type VfsIndex } from '../../utils/vfs'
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
 * `landing`, the folder being browsed when that is a game folder, else the game's root. The roots themselves are not
 * copied.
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

  const folders: string[] = []
  const copies: PlannedCopy[] = []
  for (const path of topMostIds(known)) {
    const dir = targetOf(path)
    if (folderSet.has(path)) {
      const to = uniquePath(taken, dir, copyBaseName(baseOf(path)), '')
      taken.add(to)
      folders.push(to)
      const sub = subtreeOf(vfs, [path])
      for (const f of sub.folders) {
        if (f === path) continue
        const mapped = to + f.slice(path.length)
        taken.add(mapped)
        folders.push(mapped)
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
  return { folders, copies }
}
