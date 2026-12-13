import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'

// The music tab's Transitions are a dock tab of their own beside Music, its Clock card shows only the tempo or meter
// selected in the tempo lane, and a change to the scene behind a scene-less asset tab is not that tab's (the user's
// asks, 2026-12-10). Source-text checks, for the reason rigPanels.test.ts gives: DockLayout, the panels and
// EngineContext pull in dockview, Monaco and the engine.

const SRC = join(__dirname, '..', 'src')
const read = (...p: string[]) => readFileSync(join(SRC, ...p), 'utf-8').replace(/\r\n/g, '\n')
const DOCK = read('features', 'layout', 'DockLayout.tsx')

describe('the music tab has a Transitions tab', () => {
  it('declares it, shows it only in music mode, and puts it beside Properties in the default tree', () => {
    expect(DOCK).toContain("const MUSIC_PANELS = ['musicTransitions'] as const;")
    expect(DOCK).toMatch(/const CHROME_PANELS = \[[\s\S]*\.\.\.MUSIC_PANELS[\s\S]*\] as const/)
    expect(DOCK).toContain("if (mode !== 'music') for (const id of MUSIC_PANELS) hidden.add(id);")
    expect(DOCK).toMatch(/for \(const id of \[[^\]]*\.\.\.MUSIC_PANELS\]\) \{\s+api\.addPanel\(\{\s+id, component: id, title: PANEL_TITLES\[id\],\s+position: \{ referencePanel: 'properties', direction: 'within' \}/)
    // Properties (Music) stays the tab in front.
    expect(DOCK.indexOf('properties.api.setActive();')).toBeGreaterThan(DOCK.indexOf('...MUSIC_PANELS]) {'))
  })

  it('rebuilds only the stored Music tree of an older store', () => {
    expect(Number(/const LAYOUT_VERSION = (\d+)/.exec(DOCK)?.[1])).toBeGreaterThanOrEqual(36)
    expect(DOCK).toMatch(/if \(version === 35\) \{\s+const \{ music: _music, \.\.\.rest \} = saved\.layouts;\s+return rest;/)
    expect(DOCK).toMatch(/version === 32 \|\| version === 33\)[\s\S]{0,120}music: _music/)
    expect(DOCK).toMatch(/if \(version === 34\) \{\s+const \{ script: _script, music: _music, \.\.\.rest \}/)
  })

  it('renders the transitions, titled and documented', () => {
    const panels = read('features', 'layout', 'panels.tsx')
    expect(panels).toContain('musicTransitions: MusicTransitionsPanel,')
    expect(panels).toMatch(/function MusicTransitionsPanel[\s\S]{0,120}<MusicTransitions \/>/)
    const titles = read('features', 'layout', 'panelTitles.ts')
    expect(titles).toContain("musicTransitions: 'Transitions',")
    expect(titles).toContain("musicTransitions: 'studio/music',")
    // Moved, not copied: the Music card list has no Transitions card left.
    expect(read('features', 'music', 'MusicProperties.tsx')).not.toContain("title='Transitions'")
    expect(read('features', 'music', 'MusicTransitions.tsx')).toContain("<DocScope page='studio/music' section='transitions'>")
  })
})

describe('the Clock card shows the selected tempo or meter', () => {
  it('selects a change in the tempo lane and edits that one, with no list of them all', () => {
    const tab = read('features', 'music', 'MusicTabView.tsx')
    expect(tab).toMatch(/selectedId=\{selectedMarker\} onSelect=/)
    const fields = read('features', 'music', 'TempoFields.tsx')
    expect(fields).toContain("if (selection?.kind === 'tempo') {")
    expect(fields).toContain("if (selection?.kind === 'meter') {")
    expect(fields).not.toContain('Tempo changes')
    expect(fields).not.toContain('Meter changes')
    expect(read('features', 'music', 'MusicProperties.tsx')).toContain('<ClockChange />')
  })
})

describe('a scene-less asset tab', () => {
  it('is not marked unsaved by a change to the scene shown behind it', () => {
    const engine = read('features', 'EngineContext.tsx')
    expect(engine).toContain("new Set<TabKind>(['music', 'dialogue', 'surface', 'soundSample'])")
    expect(engine).toMatch(/if \(SCENELESS_ASSET_TABS\.has\(activeTabKindRef\.current\)\) \{[\s\S]{0,300}markTabDirty\(SCENE_TAB_ID, describeChange\(e\)\);/)
  })
})
