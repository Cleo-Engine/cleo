import { describe, it, expect } from 'vitest'
import { movedScriptModules, planAssetMoves } from '../src/utils/assetMoves'
import { rewriteImportsForMoves } from '../src/utils/scriptGraph'
import { commitAssetMoves, createAssetFolder, removeEmptyAssetFolder, type AssetOpsEnv } from '../src/features/assets/assetOps'
import type { VfsIndex } from '../src/utils/vfs'

// Moves and renames in the Assets explorer, as the agent's asset_files and the explorer's own handlers make them:
// planned whole against the index, refused whole, and followed by the records' names and the scripts' imports.

const vfs = (): VfsIndex => ({
  version: 1,
  folders: ['/Props', '/Shared', '/Characters', '/Characters/Player', '/Creator'],
  entries: [
    { path: '/Props/Crate.tpl', kind: 'template', assetId: 'tpl-crate' },
    { path: '/Props/Rock.mat', kind: 'material', assetId: 'mat-rock' },
    { path: '/Shared/Math.script', kind: 'script', assetId: 'scr-math' },
    { path: '/Shared/Util.script', kind: 'script', assetId: 'scr-util' },
    { path: '/Characters/Player/Player.script', kind: 'script', assetId: 'scr-player' },
    { path: '/Creator/Tree.model', kind: 'model', assetId: 'mdl-tree' },
  ],
})

describe('planning moves', () => {
  it('moves into a folder, renames by a new path, and keeps the extension', () => {
    const { pairs, errors } = planAssetMoves(vfs(), [
      { from: '/Props/Crate.tpl', to: '/Characters/' },
      { from: '/Props/Rock.mat', to: '/Props/Granite' },
    ])
    expect(errors).toEqual([])
    expect(pairs).toEqual([['/Props/Crate.tpl', '/Characters/Crate.tpl'], ['/Props/Rock.mat', '/Props/Granite.mat']])
  })

  it('names a script by its .ts file too, and a folder by its path', () => {
    const { pairs } = planAssetMoves(vfs(), [{ from: 'Shared/Math.ts', to: '/Props' }, { from: '/Characters/Player', to: '/Props/' }])
    expect(pairs).toEqual([['/Shared/Math.script', '/Props/Math.script'], ['/Characters/Player', '/Props/Player']])
  })

  it('moves out of Poly Haven and Creator into the game, never into them', () => {
    const v: VfsIndex = { ...vfs(), folders: [...vfs().folders, '/Poly Haven', '/Poly Haven/Models'],
      entries: [...vfs().entries, { path: '/Poly Haven/Models/Stool.model', kind: 'model', assetId: 'mdl-stool' }] }
    const rules = { roots: ['/Poly Haven', '/Creator'], isLinked: (e: { assetId: string }) => e.assetId === 'mdl-tree' }
    expect(planAssetMoves(v, [{ from: '/Creator/Tree.model', to: '/Props/' }], rules)).toEqual({ pairs: [['/Creator/Tree.model', '/Props/Tree.model']], errors: [] })
    expect(planAssetMoves(v, [{ from: '/Poly Haven/Models/Stool.model', to: '/Props/' }], rules).errors).toEqual([])
    expect(planAssetMoves(v, [{ from: '/Props/Rock.mat', to: '/Creator/' }], rules).errors[0]).toMatch(/into Creator/)
    expect(planAssetMoves(v, [{ from: '/Props/Rock.mat', to: '/Poly Haven/Models/' }], rules).errors[0]).toMatch(/into Poly Haven/)
    expect(planAssetMoves(v, [{ from: '/Poly Haven/Models/Stool.model', to: '/Creator/' }], rules).errors[0]).toMatch(/into Creator/)
    expect(planAssetMoves(v, [{ from: '/Poly Haven', to: '/Props/' }], rules).errors[0]).toMatch(/stays where it is/)
    // A new name in place: Poly Haven's downloads may be renamed, what Cleo Creator keeps may not.
    expect(planAssetMoves(v, [{ from: '/Poly Haven/Models/Stool.model', to: '/Poly Haven/Models/Seat' }], rules).errors).toEqual([])
    expect(planAssetMoves(v, [{ from: '/Creator/Tree.model', to: '/Creator/Oak' }], rules).errors[0]).toMatch(/Cleo Creator/)
    expect(planAssetMoves(v, [{ from: '/Creator/Tree.model', to: '/Props/Oak' }], rules).errors[0]).toMatch(/Cleo Creator/)
  })

  it('refuses the whole batch: a folder into itself, nothing there, a taken name', () => {
    const v = vfs()
    expect(planAssetMoves(v, [{ from: '/Characters', to: '/Characters/Player/' }]).errors[0]).toMatch(/into itself/)
    expect(planAssetMoves(v, [{ from: '/Props/Nope.mat', to: '/Shared/' }]).errors[0]).toMatch(/nothing is at/)
    expect(planAssetMoves(v, [{ from: '/Shared/Util.script', to: '/Shared/Math' }]).errors[0]).toMatch(/already exists/)
    // A later move sees an earlier one: Math leaves, so Util can take its name.
    expect(planAssetMoves(v, [{ from: '/Shared/Math.script', to: '/Props/' }, { from: '/Shared/Util.script', to: '/Shared/Math' }]).errors).toEqual([])
  })

  it('knows which script modules a batch moves, a folder\'s included', () => {
    const moved = movedScriptModules(vfs(), [['/Shared', '/Lib'], ['/Characters/Player/Player.script', '/Characters/Hero.script']])
    expect(Object.fromEntries(moved)).toEqual({
      '/Shared/Math': '/Lib/Math', '/Shared/Util': '/Lib/Util', '/Characters/Player/Player': '/Characters/Hero',
    })
  })
})

describe('rewriting imports', () => {
  const moved = new Map([['/Shared/Math', '/Lib/Math']])

  it('follows a moved module, @/ as @/ and relative as relative', () => {
    expect(rewriteImportsForMoves(`import { lerp } from '@/Shared/Math'\nimport '@/Shared/Util'`, '/Characters/Player/Player', '/Characters/Player/Player', moved))
      .toBe(`import { lerp } from '@/Lib/Math'\nimport '@/Shared/Util'`)
    expect(rewriteImportsForMoves(`import { lerp } from './Math'`, '/Shared/Util', '/Shared/Util', moved))
      .toBe(`import { lerp } from '../Lib/Math'`)
    expect(rewriteImportsForMoves(`export { lerp } from "../../Shared/Math"; const m = import('@/Shared/Math')`, '/Characters/Player/Player', '/Characters/Player/Player', moved))
      .toBe(`export { lerp } from "../../Lib/Math"; const m = import('@/Lib/Math')`)
  })

  it("follows the importer's own move for its relative imports, and leaves everything else alone", () => {
    const none = new Map<string, string>()
    expect(rewriteImportsForMoves(`import { clamp } from './Util'`, '/Shared/Math', '/Lib/Math', none)).toBe(`import { clamp } from '../Shared/Util'`)
    const src = `import { Node } from 'cleo'\nimport { attribute } from 'cleo/decorators'\nimport { lerp } from '@/Shared/Util'`
    expect(rewriteImportsForMoves(src, '/A/B', '/A/B', moved)).toBe(src)
  })
})

describe('committing moves', () => {
  function env() {
    let index = vfs()
    const scripts = [
      { id: 'scr-math', name: 'Math', source: `export const lerp = 1`, baseType: 'node', variables: [] },
      { id: 'scr-util', name: 'Util', source: `import { lerp } from './Math'`, baseType: 'node', variables: [] },
      { id: 'scr-player', name: 'Player', source: `import { lerp } from '@/Shared/Math'`, baseType: 'node', variables: [] },
    ] as any[]
    const templates = [{ id: 'tpl-crate', name: 'Crate', nodeJson: { id: 'r', name: 'Crate', type: 'node', children: [] }, scripts: {} }] as any[]
    const deps: any = {
      scripts, templates, materials: [{ id: 'mat-rock', name: 'Rock' }],
      updateScriptAsset: (id: string, s: any) => { scripts[scripts.findIndex(x => x.id === id)] = s },
      updateTemplate: (id: string, t: any) => { templates[templates.findIndex(x => x.id === id)] = t },
      updateMaterial: (id: string, m: any) => { deps.materials = deps.materials.map((x: any) => x.id === id ? m : x) },
    }
    const e: AssetOpsEnv = { vfs: () => index, setVfs: (f: any) => { index = typeof f === 'function' ? f(index) : f }, deps: () => deps }
    return { e, deps, scripts, templates, index: () => index }
  }

  it('renames the record and a template\'s root with it', () => {
    const { e, templates, index } = env()
    commitAssetMoves(e, [['/Props/Crate.tpl', '/Props/Box.tpl']])
    expect(index().entries.find(x => x.assetId === 'tpl-crate')?.path).toBe('/Props/Box.tpl')
    expect(templates[0].name).toBe('Box')
    expect(templates[0].nodeJson.name).toBe('Box')
  })

  it('moves a script and rewrites its importers, a renamed one in one write, and undoes', () => {
    const { e, scripts, index } = env()
    const r = commitAssetMoves(e, [['/Shared/Math.script', '/Lib/Maths.script']])
    expect(index().folders).toContain('/Lib')
    expect(scripts.find(s => s.id === 'scr-math')!.name).toBe('Maths')
    expect(scripts.find(s => s.id === 'scr-util')!.source).toBe(`import { lerp } from '../Lib/Maths'`)
    expect(scripts.find(s => s.id === 'scr-player')!.source).toBe(`import { lerp } from '@/Lib/Maths'`)
    expect(r.rewritten.sort()).toEqual(['Player', 'Util'])
    commitAssetMoves(e, r.inverse)
    expect(index().entries.find(x => x.assetId === 'scr-math')?.path).toBe('/Shared/Math.script')
    expect(scripts.find(s => s.id === 'scr-math')!.name).toBe('Math')
    expect(scripts.find(s => s.id === 'scr-util')!.source).toBe(`import { lerp } from './Math'`)
    expect(scripts.find(s => s.id === 'scr-player')!.source).toBe(`import { lerp } from '@/Shared/Math'`)
  })

  it('makes a folder, and takes it away only while it is empty', () => {
    const { e, index } = env()
    createAssetFolder(e, '/New/Deep')
    expect(index().folders).toEqual(expect.arrayContaining(['/New', '/New/Deep']))
    expect(removeEmptyAssetFolder(e, '/New/Deep')).toBe(true)
    expect(index().folders).not.toContain('/New/Deep')
    expect(removeEmptyAssetFolder(e, '/Props')).toBe(false)
  })
})
