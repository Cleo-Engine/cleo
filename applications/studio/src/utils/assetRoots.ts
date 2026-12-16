import { CREATOR_ROOT } from '../features/creator/creatorPins'
import { folderSegment } from '../features/assetSources/ingestFolders'
import { isUnder } from './vfs'

// The Assets explorer's roots. The application's own assets live under `/` (shown as "<Project> Files"); what came from
// elsewhere sits beside it, one root per origin: a folder per asset source (`/Poly Haven`, where its downloads land,
// see assetSources/ingestFolders.ts) and `/Creator` (the Cleo Creator sync, creator/creatorPins.ts). Those stay
// ordinary folders of the index -- same paths, same place on disk -- and only the explorer draws them as roots.
//
// One-way: what is in an external root can be moved (or copied) into the application's folders, nothing goes into one,
// and the roots themselves stay put. Pure, so the explorer, its drag patch, the agent bridge and the tests read the
// same rules.

/** The application's root. */
export const GAME_ROOT = '/'

/** A root's display name: '/Poly Haven' -> 'Poly Haven'. */
export const rootName = (root: string): string => root.slice(1)

/**
 * The external roots the index has, in the order the explorer shows them: one per asset source, by name, then
 * Creator. `sourceNames` are the registered sources' names and those recorded in the assets' provenance, so a
 * project whose source addon is off still shows its downloads apart.
 */
export function externalRootsOf(folders: Iterable<string>, sourceNames: Iterable<string>): string[] {
  const have = new Set(folders)
  const sources = new Set<string>()
  for (const name of sourceNames) {
    const root = `/${folderSegment(name)}`
    if (root !== CREATOR_ROOT && have.has(root)) sources.add(root)
  }
  const ordered = [...sources].sort((a, b) => a.localeCompare(b))
  return have.has(CREATOR_ROOT) ? [...ordered, CREATOR_ROOT] : ordered
}

/** The external root `path` lives in (the root itself included), or null for the application's own. */
export function externalRootOf(path: string, roots: readonly string[]): string | null {
  return roots.find(root => isUnder(path, root)) ?? null
}

export const isGamePath = (path: string, roots: readonly string[]): boolean => !externalRootOf(path, roots)

/** What an external root holds, for the explanations below. */
function holds(root: string): string {
  return root === CREATOR_ROOT ? 'it holds what Cleo Creator saves' : `it holds what was downloaded from ${rootName(root)}`
}

/** Why nothing can be put into `root`, naming the way that does work. */
const closedRoot = (verb: string, root: string): string =>
  `Nothing can be ${verb} into ${rootName(root)}: ${holds(root)}. Move assets out of it into the application's folders instead.`

/**
 * Why `from` cannot move to `to` (the folder it goes into, or its new path), or null. Refused: a root itself, and
 * anything into an external root -- from the application, from another root, or within the same one.
 */
export function moveRefusal(from: string, to: string, roots: readonly string[]): string | null {
  if (from === GAME_ROOT || roots.includes(from)) return `${from === GAME_ROOT ? 'The root' : rootName(from)} stays where it is: move what is inside it.`
  const into = externalRootOf(to, roots)
  return into ? closedRoot('moved', into) : null
}

/** Why nothing can be copied (Duplicate, Copy and Paste) into `target`, or null. */
export function copyRefusal(target: string, roots: readonly string[]): string | null {
  const into = externalRootOf(target, roots)
  return into ? closedRoot('copied', into) : null
}

/** Why no folder can be made in `parent`, or null. */
export function createRefusal(parent: string, roots: readonly string[]): string | null {
  const into = externalRootOf(parent, roots)
  return into ? `Folders cannot be made in ${rootName(into)}: ${holds(into)}. Make it among the application's folders.` : null
}

/**
 * Cleo Creator's assets follow its saves, wherever they sit: a name or a deletion made here is undone by the next
 * sync. Moving one into the application's folders is fine (it stays linked); `what` is the refused operation
 * ("Renaming").
 */
export const creatorManaged = (what: string): string =>
  `${what} is not possible for an asset Cleo Creator keeps in step with its own: do it in Cleo Creator, or duplicate the asset to have a copy of your own.`

/**
 * Why `path` cannot be renamed, or null. `linked`: it is an asset the Creator sync keeps (creatorPins), which can
 * sit outside /Creator once moved into the application's folders. Poly Haven's downloads can be renamed.
 */
export function renameRefusal(path: string, roots: readonly string[], linked = false): string | null {
  if (path === GAME_ROOT) return 'The root keeps its name.'
  if (roots.includes(path)) return `${rootName(path)} keeps its name.`
  if (isUnder(path, CREATOR_ROOT) || linked) return creatorManaged('Renaming')
  return null
}

/**
 * Why `paths` cannot be deleted, or null. `linkedUnder(path)`: an asset at or under it that the Creator sync keeps.
 * The roots stay (empty or not); what Poly Haven downloaded can be deleted.
 */
export function deleteRefusal(paths: readonly string[], roots: readonly string[], linkedUnder: (path: string) => boolean): string | null {
  const root = paths.find(p => p === GAME_ROOT || roots.includes(p))
  if (root) return `${root === GAME_ROOT ? 'The root' : rootName(root)} stays: delete what is inside it.`
  if (paths.some(p => isUnder(p, CREATOR_ROOT) || linkedUnder(p))) return creatorManaged('Deleting')
  return null
}

/** Where assets created while browsing `folder` land: there, unless it is inside an external root. */
export function landingFolderFor(folder: string, roots: readonly string[]): string {
  return isGamePath(folder, roots) ? folder : GAME_ROOT
}
