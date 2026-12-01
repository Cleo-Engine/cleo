import { describe, expect, it } from 'vitest'
import { DataTree } from '@svar-ui/lib-state'
import { promoteRoots, rootOfBrowsed, selectionUnder, serializeAll } from '../src/assets/fileManagerRoots'

// Roots beside SVAR's '/': the folders re-parented onto the tree's invisible node 0, their ids unchanged. Run against
// SVAR's own DataTree (FileTree extends it), with the handful of api calls the helpers make.

function fixture(paths: string[]) {
  const nodes = [{ id: '/', parent: 0, type: 'folder', open: true }, ...paths.map(id => ({
    id, parent: id.lastIndexOf('/') === 0 ? '/' : id.slice(0, id.lastIndexOf('/')), type: id.includes('.') ? 'file' : 'folder',
  }))]
  const tree = new DataTree(nodes as any) as any
  // FileTree's serialize, enough of it: every node under `id`, depth first.
  const serialize = (id: string | number): { id: string }[] =>
    (tree.byId(id)?.data ?? []).flatMap((n: any) => [{ id: n.id }, ...serialize(n.id)])
  const state = { data: tree, panels: [{ path: '/' }], activePanel: 0 }
  const execs: unknown[] = []
  const api = {
    getState: () => state,
    serialize,
    exec: (name: string, cfg: unknown) => { execs.push([name, cfg]) },
  } as any
  return { tree, api, state, execs }
}

const PATHS = ['/Props', '/Props/Rock.mat', '/Poly Haven', '/Poly Haven/Models', '/Poly Haven/Models/Stool.model', '/Creator', '/Creator/FX']

describe('promoteRoots', () => {
  it('shows the roots beside / in the order asked, ids unchanged, and is a no-op the second time', () => {
    const { tree, api, execs } = fixture(PATHS)
    expect(promoteRoots(api, ['/Poly Haven', '/Creator'])).toBe(true)
    expect(tree.byId(0).data.map((n: any) => n.id)).toEqual(['/', '/Poly Haven', '/Creator'])
    expect(tree.byId('/').data.map((n: any) => n.id)).toEqual(['/Props'])
    expect(tree.byId('/Poly Haven/Models').parent).toBe('/Poly Haven')
    expect(tree.byId('/Poly Haven/Models').$level).toBe(2)
    expect(execs).toHaveLength(1) // one redraw
    expect(promoteRoots(api, ['/Poly Haven', '/Creator'])).toBe(false)
  })

  it('puts a folder that is no longer a root back under /', () => {
    const { tree, api } = fixture(PATHS)
    promoteRoots(api, ['/Poly Haven', '/Creator'])
    promoteRoots(api, ['/Creator'])
    expect(tree.byId(0).data.map((n: any) => n.id)).toEqual(['/', '/Creator'])
    expect(tree.byId('/Poly Haven').parent).toBe('/')
    // In name order among the root's folders, not at the end.
    expect(tree.byId('/').data.map((n: any) => n.id)).toEqual(['/Poly Haven', '/Props'])
    expect(tree.byId('/Poly Haven/Models').$level).toBe(3)
  })

  it('lists the promoted subtrees in serializeAll, and never / itself', () => {
    const { api } = fixture(PATHS)
    promoteRoots(api, ['/Poly Haven', '/Creator'])
    expect(api.serialize('/').map((e: any) => e.id)).toEqual(['/Props', '/Props/Rock.mat'])
    expect(serializeAll(api).map(e => e.id).sort()).toEqual([...PATHS].sort())
  })

  it('tells which root the active panel browses', () => {
    const { api, state } = fixture(PATHS)
    promoteRoots(api, ['/Poly Haven', '/Creator'])
    state.panels[0].path = '/Poly Haven/Models'
    expect(rootOfBrowsed(api)).toBe('/Poly Haven')
    state.panels[0].path = '/Props'
    expect(rootOfBrowsed(api)).toBe('/')
  })
})

describe('selectionUnder', () => {
  const parents: Record<string, string | number> = {
    '/Poly Haven': 0, '/Poly Haven/Models': '/Poly Haven', '/Poly Haven/Models/Rocks': '/Poly Haven/Models',
  }
  const parentOf = (id: string) => parents[id]

  it('walks a too-deep pick up to the child of the folder navigated to', () => {
    // SVAR picks Rocks when going up from /Poly Haven/Models/Rocks to /Poly Haven: Models is the one in view.
    expect(selectionUnder('/Poly Haven', ['/Poly Haven/Models/Rocks'], parentOf)).toEqual(['/Poly Haven/Models'])
    expect(selectionUnder('/Poly Haven/Models', ['/Poly Haven/Models/Rocks'], parentOf)).toEqual(['/Poly Haven/Models/Rocks'])
  })

  it('drops a pick that is not under the folder at all', () => {
    expect(selectionUnder('/Props', ['/Poly Haven/Models'], parentOf)).toEqual([])
  })
})
