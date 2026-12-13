import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import type { SerializedDockview } from 'dockview-react'
import { moveSavesBesideAddPalettes, moveSavesInLayouts } from '../src/features/layout/layoutMigrations'

// Saves moved from the bottom strip to the tab after the Add palettes (layout 34). An arrangement stored by an older
// build keeps everything its user set up and gains only that move.

const leaf = (id: string, views: string[], activeView = views[0]) => ({ type: 'leaf' as const, data: { id, views, activeView }, size: 100 })

/** A tree shaped like the default: the palettes over the tree on the left, Properties on the right, the strip under the view. */
function tree(bottom: string[], activeBottom = bottom[0], add = ['sceneAdd']): SerializedDockview {
  const panels: Record<string, unknown> = {}
  for (const id of ['viewport', 'scene', 'properties', ...add, ...bottom]) panels[id] = { id, contentComponent: id, title: id }
  return {
    grid: {
      root: {
        type: 'branch',
        data: [
          { type: 'branch', data: [leaf('g-add', add), leaf('g-scene', ['scene'])], size: 300 },
          { type: 'branch', data: [leaf('g-view', ['viewport']), leaf('g-bottom', bottom, activeBottom)], size: 900 },
          leaf('g-props', ['properties']),
        ],
        size: 800,
      },
      width: 1200, height: 800, orientation: 'HORIZONTAL',
    },
    panels,
  } as unknown as SerializedDockview
}

/** Every group's views, by group id. */
function views(t: SerializedDockview): Record<string, { views: string[]; activeView?: string }> {
  const out: Record<string, { views: string[]; activeView?: string }> = {}
  const walk = (node: any) => {
    if (node.type === 'leaf') out[node.data.id] = { views: node.data.views, activeView: node.data.activeView }
    else node.data.forEach(walk)
  }
  walk(t.grid.root)
  return out
}

describe('moveSavesBesideAddPalettes', () => {
  it('moves Saves out of the bottom strip to the tab after the palettes, leaving the tabs that were up', () => {
    const before = tree(['logger', 'assets', 'saves', 'mixer'], 'assets')
    const after = moveSavesBesideAddPalettes(before)!
    expect(views(after)['g-bottom']).toEqual({ views: ['logger', 'assets', 'mixer'], activeView: 'assets' })
    expect(views(after)['g-add']).toEqual({ views: ['sceneAdd', 'saves'], activeView: 'sceneAdd' })
    expect(after.panels.saves).toBeDefined()
    // The stored tree itself is untouched.
    expect(views(before)['g-bottom'].views).toContain('saves')
  })

  it('shows the strip\'s first tab when Saves was the one showing', () => {
    const after = moveSavesBesideAddPalettes(tree(['logger', 'saves'], 'saves'))!
    expect(views(after)['g-bottom']).toEqual({ views: ['logger'], activeView: 'logger' })
  })

  it('joins whichever palette the mode has (UI mode\'s UI Elements)', () => {
    const after = moveSavesBesideAddPalettes(tree(['logger', 'saves'], 'logger', ['uiAdd']))!
    expect(views(after)['g-add'].views).toEqual(['uiAdd', 'saves'])
  })

  it('drops Saves from a tree with no palette, where the mode hides it anyway', () => {
    const t = tree(['logger', 'saves'])
    const grid = t.grid.root as any
    grid.data[0].data = [leaf('g-scene', ['scene'])]
    delete (t.panels as any).sceneAdd
    const after = moveSavesBesideAddPalettes(t)!
    expect(views(after)['g-bottom'].views).toEqual(['logger'])
    expect(after.panels.saves).toBeUndefined()
  })

  it('gives up on a tree where Saves stands alone in its group, rather than leave the group empty', () => {
    const t = tree(['logger'])
    const grid = t.grid.root as any
    grid.data[2] = leaf('g-saves', ['saves'])
    ;(t.panels as any).saves = { id: 'saves', contentComponent: 'saves', title: 'Saves' }
    expect(moveSavesBesideAddPalettes(t)).toBeNull()
  })

  it('leaves a tree alone that already has Saves beside the palettes, or no Saves at all', () => {
    const already = tree(['logger'], 'logger', ['sceneAdd', 'saves'])
    expect(views(moveSavesBesideAddPalettes(already)!)).toEqual(views(already))
    const none = tree(['logger', 'assets'])
    expect(views(moveSavesBesideAddPalettes(none)!)).toEqual(views(none))
  })

  it('finds Saves in a floating window too', () => {
    const t = tree(['logger'])
    ;(t as any).floatingGroups = [{ data: { id: 'g-float', views: ['mixer', 'saves'], activeView: 'saves' }, position: {} }]
    ;(t.panels as any).saves = { id: 'saves', contentComponent: 'saves', title: 'Saves' }
    const after = moveSavesBesideAddPalettes(t)!
    expect((after as any).floatingGroups[0].data).toMatchObject({ views: ['mixer'], activeView: 'mixer' })
    expect(views(after)['g-add'].views).toEqual(['sceneAdd', 'saves'])
  })
})

describe('moveSavesInLayouts', () => {
  it('moves Saves in every mode\'s tree and drops only the trees that cannot take it', () => {
    const lone = tree(['logger'])
    ;(lone.grid.root as any).data[2] = leaf('g-saves', ['saves'])
    const out = moveSavesInLayouts({ scene: tree(['logger', 'saves']), material: lone })
    expect(Object.keys(out)).toEqual(['scene'])
    expect(views(out.scene!)['g-add'].views).toEqual(['sceneAdd', 'saves'])
  })
})

describe('the default layout and the mode rules', () => {
  const DOCK = readFileSync(join(__dirname, '..', 'src', 'features', 'layout', 'DockLayout.tsx'), 'utf8')

  it('docks Saves as the tab after the Add palettes, out of the bottom strip', () => {
    expect(DOCK).toMatch(/id: SAVES_PANEL, component: 'saves'[\s\S]{0,120}referencePanel: 'sceneAdd', direction: 'within' \}, inactive: true/)
    expect(DOCK).not.toMatch(/id: 'saves'[\s\S]{0,120}referencePanel: 'logger'/)
  })

  it('opens a script tab with a narrow Scene panel, fresh and after Reset Layout, and rebuilds stored Script trees', () => {
    expect(DOCK).toMatch(/function sizeScriptScene\(api: DockviewApi\) \{[\s\S]{0,200}Math\.min\(280, Math\.max\(200, width \* 0\.15\)\)/)
    expect(DOCK).toMatch(/if \(editorMode === 'script' && !restored\) sizeScriptScene\(api\);/)
    expect(DOCK).toMatch(/if \(editorMode === 'options'\) sizeOptionsRail\(api\);\s+if \(editorMode === 'script'\) sizeScriptScene\(api\);/)
    expect(Number(/const LAYOUT_VERSION = (\d+)/.exec(DOCK)?.[1])).toBeGreaterThanOrEqual(35)
    // A store at 32, 33 or 34 is still read, without its Script tree, so only that mode rebuilds narrow (and without
    // its Music tree, which gained the Transitions tab at 36).
    expect(DOCK).toMatch(/version === 32 \|\| version === 33\)[\s\S]{0,120}script: _script, (music: _music, )?\.\.\.rest/)
    expect(DOCK).toMatch(/if \(version === 34\) \{\s+const \{ script: _script, (music: _music, )?\.\.\.rest \} = saved\.layouts;\s+return rest;/)
  })

  it('hides Saves where both palettes are hidden, decided before Simulate hides them', () => {
    const rule = DOCK.indexOf('if (ADD_PANELS.every(id => hidden.has(id))) hide(SAVES_PANEL);')
    expect(rule).toBeGreaterThan(0)
    expect(DOCK.indexOf('if (simulating) hide(...ADD_PANELS);')).toBeGreaterThan(rule)
  })
})
