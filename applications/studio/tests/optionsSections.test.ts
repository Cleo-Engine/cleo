import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'

// The Options panels' sections are docked inside each panel (app-kit layout/OptionsDock.tsx) instead of a switcher
// row the panel's width cut off. Source-text checks, for the reason performancePlayPin.test.ts gives: the panels pull
// in the engine, dockview and a GL context.

const read = (...p: string[]) => readFileSync(join(__dirname, '..', 'src', ...p), 'utf-8').replace(/\r\n/g, '\n')

/** The `{ value, label, doc }` of each section an Options panel docks, in order. */
function sectionsOf(file: string): { value: string; label: string; doc: string }[] {
  const src = read('features', 'options', file)
  const out: { value: string; label: string; doc: string }[] = []
  const re = /\{ value: '([^']+)', label: '([^']+)', doc: '([^']+)', render: \(\) => </g
  for (let m = re.exec(src); m; m = re.exec(src)) out.push({ value: m[1], label: m[2], doc: m[3] })
  return out
}

describe('Options sections', () => {
  it('dock every page each panel had, with its name and its docs entry', () => {
    expect(sectionsOf('EngineOptionsPanel.tsx').map(s => s.value)).toEqual(['renderer', 'performance', 'runtime'])
    expect(sectionsOf('EditorOptionsPanel.tsx').map(s => s.value)).toEqual(['scripts', 'viewport', 'keyboard', 'interface'])
    expect(sectionsOf('ProjectOptionsPanel.tsx').map(s => s.value))
      .toEqual(['general', 'publish', 'credits', 'netsync', 'data', 'input', 'layers', 'audio', 'uiTheme', 'text'])
    // Each docs entry is a heading of docs/studio/options.md, so What's This? lands on it.
    const docs = readFileSync(join(__dirname, '..', '..', '..', 'docs', 'studio', 'options.md'), 'utf-8')
    const anchors = new Set([...docs.matchAll(/^###? (.+)$/gm)].map(m => m[1].trim().toLowerCase().replace(/\s+/g, '-')))
    for (const file of ['EngineOptionsPanel.tsx', 'EditorOptionsPanel.tsx', 'ProjectOptionsPanel.tsx'])
      for (const s of sectionsOf(file)) {
        expect(s.doc).toMatch(/^studio\/options#[a-z-]+$/)
        expect(anchors, s.doc).toContain(s.doc.slice('studio/options#'.length))
      }
  })

  it('show Embedding as a part of Publishing, which the publish window shows for a web publish only', () => {
    expect(sectionsOf('ProjectOptionsPanel.tsx').find(s => s.value === 'publish'))
      .toEqual({ value: 'publish', label: 'Publishing', doc: 'studio/options#publishing' })
    expect(read('features', 'options', 'PublishingOptions.tsx')).toMatch(/<SplashOptions projectName=\{name\} \/>\s+\{\(!target \|\| target === 'web'\) && <EmbedOptions \/>\}/)
    expect(read('features', 'options', 'EmbedOptions.tsx')).not.toContain('OptionsPageBody')
    expect(read('features', 'options', 'ProjectOptionsPanel.tsx')).toContain('render: () => <PublishingOptions />')
    expect(read('features', 'publish', 'PublishSettingsModal.tsx')).toMatch(/<DocScope page='studio\/options' section='publishing'>\s+<PublishingOptions target=\{target\} \/>/)
  })

  it('keep each panel\'s page-store key, so setOptionsPage still brings a section up', () => {
    expect(read('features', 'options', 'EngineOptionsPanel.tsx')).toContain("<OptionsDock panel='engine' visible={active} sections={[")
    expect(read('features', 'options', 'EditorOptionsPanel.tsx')).toContain("<OptionsDock panel='editor' visible={active} sections={[")
    expect(read('features', 'options', 'ProjectOptionsPanel.tsx')).toContain("<OptionsDock panel='project' visible={active} sections={[")
    // The command palette's Keyboard command and Play's Performance pin go through the same store.
    expect(read('features', 'MenuBar.tsx')).toContain("setOptionsPage('editor', 'keyboard')")
  })

  it('tell their sections whether the panel is on screen', () => {
    const panels = read('features', 'layout', 'panels.tsx')
    for (const name of ['Engine', 'Editor', 'Project'])
      expect(panels).toMatch(new RegExp(`function ${name}OptionsDockPanel\\(props: IDockviewPanelProps\\) \\{\\s+const active = useIsSelectedTab\\(props\\.api\\);\\s+return <OptionsDockFrame><${name}OptionsPanel active=\\{active\\} /></OptionsDockFrame>;`))
  })

  it('preview the touch controls only while the Input section is on screen', () => {
    const project = read('features', 'options', 'ProjectOptionsPanel.tsx')
    expect(project).toMatch(/function InputPage\(\) \{\s+useMarkOptionPageShown\(INPUT_PAGE_ID\)/)
  })

  it('go back to their default tabs on Reset Layout, in Options mode only', () => {
    const dock = read('features', 'layout', 'DockLayout.tsx')
    expect(dock).toMatch(/clearLayoutFor\(editorMode\);\s+if \(editorMode === 'options'\) resetOptionsDocks\(\);/)
  })
})
