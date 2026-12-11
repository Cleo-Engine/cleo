import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { sectionRows } from '@cleo/app-kit/docs/parseDocs'
import { EVERYWHERE, MODE_SHORTCUTS, shortcutsFor } from '../src/features/docs/shortcutSections'
import { loadDocIndex } from './support/docCoverage'

// Help ▸ Keyboard Shortcuts shows the keys of what is open (the user's ask, 2026-12-10: the music tab's keys helper
// moved there, and the dialog follows the tab or mode in front). Its tables are docs sections, so each one named here
// must be a section of the docs with rows in it, or the dialog would silently leave it out.

const index = loadDocIndex()
const labels = (s: { page: string; anchor: string }) => sectionRows(index, s.page, s.anchor).map(r => r.label)

describe('Help ▸ Keyboard Shortcuts follows what is open', () => {
  it('names a docs table with rows for every section of every mode, and Everywhere', () => {
    const empty = [EVERYWHERE, ...Object.values(MODE_SHORTCUTS).flatMap(m => m.sections)]
      .filter(s => labels(s).length === 0)
      .map(s => `${s.title}: ${s.page}#${s.anchor}`)
    expect(empty).toEqual([])
  })

  it('shows the tab or mode in front first, then what works everywhere', () => {
    const music = shortcutsFor('music')
    expect(music.context).toBe('Music tab')
    expect(music.sections.map(s => s.title)).toEqual(['Music tab', 'Everywhere'])
    expect(labels(music.sections[0])).toContain('Space')
    expect(labels(music.sections[0])).toContain('N')
    // A key that is all punctuation is a row too, though the docs cannot look it up by name.
    expect(labels(music.sections[0])).toContain(', / .')
    expect(labels(music.sections[0])).toContain('← / →')
    // The music tab's keys are not the scene's: no gizmo keys in front of a piece of music.
    expect(music.sections.some(s => labels(s).includes('W / E / R'))).toBe(false)

    expect(shortcutsFor('sequence').sections.map(s => s.title)).toEqual(['Sequencer timeline', 'Scene and viewport', 'Everywhere'])
    expect(labels(shortcutsFor('sequence').sections[0])).toContain('J / K / L')
    expect(labels(shortcutsFor('tilemap').sections[0])).toContain('X / Y / Z')
    expect(labels(shortcutsFor('landscape').sections[0])).toContain('Q / W / E')
    expect(labels(shortcutsFor('scene').sections[0])).toContain('W / E / R')
    // A model tab's parts first: picking, hiding and isolating them.
    expect(shortcutsFor('model').sections.map(s => s.title)).toEqual(['Model parts', 'Scene and viewport', 'Everywhere'])
    expect(labels(shortcutsFor('model').sections[0])).toEqual(expect.arrayContaining(['Double-click', 'Shift+H', 'Delete']))
    // A material tab's Shader Graph keys first.
    expect(shortcutsFor('material').sections.map(s => s.title)).toEqual(['Shader Graph', 'Everywhere'])
    expect(labels(shortcutsFor('material').sections[0])).toEqual(expect.arrayContaining(['Shift+A', 'Ctrl+Enter', 'F']))
    // A tab with no keys of its own still lists the ones that work everywhere.
    expect(shortcutsFor('terrainMaterial').sections).toEqual([EVERYWHERE])
    expect(labels(EVERYWHERE)).toContain('Ctrl/Cmd + S')
  })

  it('is where the music tab lists its keys now: the tab has no keys helper of its own', () => {
    const tab = readFileSync(join(__dirname, '..', 'src', 'features', 'music', 'MusicTabView.tsx'), 'utf-8')
    expect(tab).not.toContain('KeyboardIcon')
    expect(tab).not.toContain('MUSIC_TAB_KEYS')
    const menu = readFileSync(join(__dirname, '..', 'src', 'features', 'MenuBar.tsx'), 'utf-8')
    expect(menu).toContain('<ShortcutsDialog {...shortcutsFor(editorMode)} onClose={() => setHelpDialog(null)} />')
  })
})
