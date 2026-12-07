import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'

// Where the paint target lives. The layer stack and its material slots were reachable ONLY from a panel
// tabbed behind Properties, which in practice meant they could not be found at all: paint mode showed
// tools and no way to say which layer, or which material, they painted. Both halves of the fix are
// pinned here — the layout that puts the stack on screen, and the toolbar that repeats the target where
// the painting happens. No renderer in this suite, so these are source contracts.

const read = (...rel: string[]) => readFileSync(join(__dirname, '..', 'src', ...rel), 'utf8')
const DOCK = read('features', 'layout', 'DockLayout.tsx')
const TOOLBAR = read('features', 'landscape', 'LandscapeToolbar.tsx')
const PANEL = read('features', 'landscape', 'LandscapeLayersPanel.tsx')

describe('the landscape layer stack is on screen', () => {
  it("is the tab next to the tools, as Tilemap mode's is, with the painted slot named in the toolbar", () => {
    expect(DOCK).toMatch(/id: 'landscapeLayers', component: 'landscapeLayers'[\s\S]{0,120}referencePanel: 'landscapeTools', direction: 'within'/)
    // …and the tools keep sharing the Properties tab strip, so no group was added.
    expect(DOCK).toMatch(/'clipInspector', 'tilemapTools', 'landscapeTools'/)
    expect(Number(/const LAYOUT_VERSION = (\d+)/.exec(DOCK)?.[1])).toBeGreaterThanOrEqual(34)
    // A store at 33 is still read, without its Landscape tree.
    expect(DOCK).toMatch(/version === 32 \|\| version === 33\)[\s\S]{0,120}landscape: _landscape/)
  })

  it('has no Shortcuts section in the tools panel (the keys are in the keymap and the docs)', () => {
    expect(read('features', 'landscape', 'LandscapeToolsPanel.tsx')).not.toMatch(/title='Shortcuts'/)
  })

  it('opens on the tools rather than Properties, every time the mode is entered', () => {
    // Not only on a freshly built tree: a saved arrangement used to come back on whatever tab it held.
    expect(DOCK).toMatch(/editorMode === 'landscape' \? \['landscapeTools'\]/)
    expect(DOCK).toMatch(/for \(const id of modeTabs\) \{[\s\S]{0,160}panel\.api\.setActive\(\)/)
  })

  it('gives Tilemap mode its tools with Properties and its layers as the tab next to them, opening on the tools', () => {
    expect(DOCK).toMatch(/const TILEMAP_PANELS = \['tilemapTools', 'tilemapLayers'\]/)
    expect(DOCK).toMatch(/id: 'tilemapLayers', component: 'tilemapLayers'[\s\S]{0,120}referencePanel: 'tilemapTools', direction: 'within'/)
    expect(DOCK).toMatch(/editorMode === 'tilemap' \? \['tilemapTools'\]/)
    expect(Number(/const LAYOUT_VERSION = (\d+)/.exec(DOCK)?.[1])).toBeGreaterThanOrEqual(33)
    // A store at 32 is still read, without its Tilemap tree.
    expect(DOCK).toMatch(/version === 32 \? rest : \{ \.\.\.rest, tilemap \}/)
  })

  it('bumped the layout version, or every existing user keeps the old arrangement', () => {
    const version = Number(/const LAYOUT_VERSION = (\d+)/.exec(DOCK)?.[1])
    expect(version).toBeGreaterThanOrEqual(18)
  })
})

describe('the paint target in the viewport toolbar', () => {
  it('picks only among the landscape material’s paint-only slots, with a way to edit that material', () => {
    expect(TOOLBAR).toMatch(/brush\.mode === 'paint' && <>[\s\S]{0,120}<PaintTarget/)
    expect(TOOLBAR).toMatch(/setBrush\(\{ paintSlotId: e\.target\.value \}\)/)
    expect(TOOLBAR).toMatch(/enterTerrainMaterialEditor\(materialId\)/)
    // Landscape mode never offers the project's Materials: those are chosen in the material editor.
    for (const source of [TOOLBAR, PANEL]) expect(source).not.toMatch(/\bMaterialPicker\b|MaterialMenu/)
  })

  it('falls back to the topmost paint slot exactly as the panel and the brush do', () => {
    for (const source of [TOOLBAR, PANEL, read('features', 'landscape', 'LandscapeBrush.tsx')])
      expect(source).toMatch(/resolvePaintTarget\([\w.]+, \w+\.paintSlotId\)/)
  })

  it('records the panel edits through the stack-edit hook, so each is one undo step', () => {
    expect(PANEL).toMatch(/useStackEdit\(node, refresh\)/)
    expect(read('features', 'landscape', 'useStackEdit.ts')).toMatch(/recordStackEdit\(/)
  })
})
