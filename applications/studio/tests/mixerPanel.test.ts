import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { DEFAULT_EDITOR_PREFS, parseEditorPrefs } from '../src/features/options/editorPrefs'
import { PANEL_TITLES, panelDocPage } from '../src/features/layout/panelTitles'

// The Mixer dock tab: in the bottom strip beside Logger and Assets, kept in Play only when its lock is on (where it
// keeps its place, or docks under the viewport). Source-text checks for DockLayout, which pulls in Monaco on import.

const dock = readFileSync(join(__dirname, '../src/features/layout/DockLayout.tsx'), 'utf-8').replace(/\r\n/g, '\n')

describe('the Mixer tab', () => {
  it('is a bottom-strip panel, documented on the audio page', () => {
    expect(dock).toContain("const BOTTOM_PANELS = ['logger', 'assets', 'sequencer', 'debugger', 'saves', 'mixer'] as const;")
    expect(dock).toContain("id: 'mixer', component: 'mixer', title: PANEL_TITLES['mixer'],")
    expect(dock).toMatch(/const LAYOUT_VERSION = (3\d|[4-9]\d);/)
    expect(PANEL_TITLES.mixer).toBe('Mixer')
    expect(panelDocPage('mixer', 'scene')).toBe('studio/audio')
  })

  it('stays in Play only while locked, shown under the viewport', () => {
    expect(dock).toContain('if (isPlayMode && !isSimulating && pinMixerInPlay) {')
    expect(dock).toContain("position: { referencePanel: 'viewport', direction: 'below' },")
    expect(DEFAULT_EDITOR_PREFS.pinMixerInPlay).toBe(false)
    expect(parseEditorPrefs({ pinMixerInPlay: true }).pinMixerInPlay).toBe(true)
    expect(parseEditorPrefs({ pinMixerInPlay: 1 }).pinMixerInPlay).toBe(false)
  })

  it('meters by default, until turned off', () => {
    expect(DEFAULT_EDITOR_PREFS.mixerMeters).toBe(true)
    expect(parseEditorPrefs({}).mixerMeters).toBe(true)
    expect(parseEditorPrefs({ mixerMeters: false }).mixerMeters).toBe(false)
  })
})
