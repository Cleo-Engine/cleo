// More than one root in a SVAR file manager.
//
// SVAR has a single root folder, '/', as the only child of an invisible tree node `0`. Its sidebar draws every child
// of that node, though, and once the data is loaded everything else -- the breadcrumb, `set-path`, a folder's
// contents -- follows each node's `parent`, not its id. So a top-level folder ('/Poly Haven') is shown as a root by
// re-parenting it from '/' to `0`, while its id (the app's path) stays what it was.
//
// What that leaves to look after, all here: `serialize('/')` no longer lists the promoted subtrees (serializeAll);
// SVAR's selection on navigating up counts path segments, which is off by one under a promoted root
// (fixNavigationSelection); and a promoted root must not be renamed (SVAR would build its new id from the parent:
// "0/Poly Haven"), moved or copied (guardRoots).

import type { IApi } from '@svar-ui/react-filemanager'

/** The menu actions a root never offers: it stays where it is, under its name. */
export const ROOT_FIXED_ACTIONS: ReadonlySet<string> = new Set(['rename', 'copy', 'move', 'delete', 'download'])

interface TreeNode { id: string | number; parent: string | number | null; data?: TreeNode[] | null; open?: boolean }
interface Tree {
  byId(id: string | number): TreeNode | undefined
  move(id: string | number, mode: 'child' | 'before', target: string | number): void
  update(id: string | number, values: Partial<TreeNode>): void
}

const treeOf = (api: IApi): Tree | null => {
  const data = (api.getState() as { data?: Tree }).data
  return data && typeof data.byId === 'function' ? data : null
}

/** The root (a child of the invisible node: '/' or a promoted one) the active panel is browsing. */
export function rootOfBrowsed(api: IApi): string {
  const tree = treeOf(api)
  const state = api.getState() as { panels?: { path?: string }[]; activePanel?: number }
  let at: string | number | undefined = state.panels?.[state.activePanel ?? 0]?.path
  for (let guard = 0; tree && typeof at === 'string' && guard < 256; guard++) {
    const parent: string | number | null | undefined = tree.byId(at)?.parent
    if (parent === 0 || parent == null) return at
    at = parent
  }
  return '/'
}

/** Every node, the promoted roots' subtrees included, never '/' itself: what `serialize('/')` was before. */
export function serializeAll(api: IApi): { id: string; type?: string }[] {
  return ((api.serialize(0 as unknown as string) ?? []) as { id: string; type?: string }[]).filter(e => e.id !== '/')
}

/**
 * Show `roots` (top-level folders, e.g. '/Poly Haven') beside '/', in this order, and put back under '/' any folder
 * that was a root and no longer is. Idempotent; a no-op when nothing has to move. Run after the tree is loaded and
 * after anything that can create a root folder under '/' (the store sync).
 */
export function promoteRoots(api: IApi, roots: readonly string[]): boolean {
  const tree = treeOf(api)
  const top = tree?.byId(0)
  if (!tree || !top || !tree.byId('/')) return false
  const wanted = new Set(roots)
  let changed = false
  for (const node of [...(top.data ?? [])]) {
    if (node.id === '/' || wanted.has(String(node.id))) continue
    // Back among the root's folders, in name order, where it would have been all along.
    const next = (tree.byId('/')?.data ?? []).find(n => (n as { type?: string }).type === 'folder'
      && String(n.id).localeCompare(String(node.id), undefined, { numeric: true }) > 0)
    if (next) tree.move(node.id, 'before', next.id)
    else tree.move(node.id, 'child', '/')
    changed = true
  }
  for (const id of roots) {
    if (tree.byId(id)?.parent !== '/') continue
    tree.move(id, 'child', 0)
    changed = true
  }
  // In the order asked for, after the application's own root.
  const order = ['/', ...roots]
  const nodes = tree.byId(0)?.data ?? []
  const sorted = [...nodes].sort((a, b) => order.indexOf(String(a.id)) - order.indexOf(String(b.id)))
  if (sorted.some((n, i) => n !== nodes[i])) { tree.byId(0)!.data = sorted; changed = true }
  if (!changed) return false
  // The root row decides whether it still has subfolders (its expand arrow) from its own object: renew it, and
  // have the store re-render, keeping it open or closed as it was.
  api.exec('open-tree-folder', { id: '/', mode: !!tree.byId('/')?.open })
  return true
}

/**
 * Which of `selected` to keep selected after navigating to `target`: each one walked up to the child of `target` it
 * lies under, dropped if it lies under none. SVAR picks the crumb at index `target.split('/').length`, one too deep
 * under a promoted root (navigating up from /Poly Haven/Models/Rocks to /Poly Haven would select Rocks).
 */
export function selectionUnder(target: string, selected: readonly string[], parentOf: (id: string) => string | number | null | undefined): string[] {
  const out = new Set<string>()
  for (const id of selected) {
    let at: string | undefined = id
    for (let guard = 0; at && guard < 256; guard++) {
      const parent = parentOf(at)
      if (parent === target) { out.add(at); break }
      at = typeof parent === 'string' ? parent : undefined
    }
  }
  return [...out]
}

/** Keep SVAR's navigation selection inside the folder navigated to (see selectionUnder). */
export function fixNavigationSelection(api: IApi): void {
  api.intercept('set-path', (cfg: any) => {
    if (!cfg?.selected?.length || typeof cfg.id !== 'string') return true
    const tree = treeOf(api)
    if (!tree) return true
    const kept = selectionUnder(cfg.id, cfg.selected, id => tree.byId(id)?.parent)
    if (kept.length) cfg.selected = kept
    else delete cfg.selected
    return true
  })
}

/** Refuse renaming, moving, copying and deleting a root itself (the store's own re-issues pass). */
export function guardRoots(api: IApi, isRoot: (id: string) => boolean): void {
  const touchesRoot = (ids: unknown): boolean => Array.isArray(ids) && ids.some(id => typeof id === 'string' && isRoot(id))
  api.intercept('rename-file', (cfg: any) => cfg?.skipProvider || !isRoot(cfg?.id))
  api.intercept('move-files', (cfg: any) => cfg?.skipProvider || !touchesRoot(cfg?.ids))
  api.intercept('copy-files', (cfg: any) => cfg?.skipProvider || !touchesRoot(cfg?.ids))
  api.intercept('delete-files', (cfg: any) => cfg?.skipProvider || !touchesRoot(cfg?.ids))
}
