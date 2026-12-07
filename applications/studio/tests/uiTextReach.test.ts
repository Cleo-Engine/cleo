import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import path from 'path'
import { UIRootNode, UIPanelNode, UITextNode } from 'cleo'
import * as runtimeEngine from '../../../src/cleoCore'
import { stringsToCsv, mergeStringsCsv } from '../src/features/options/UIStringsOptions'
import { lintText, contrastRatio, backdropOf } from '../src/features/gameUi/uiLint'
import { parseProjectSettings, projectSettingsConfig, DEFAULT_PROJECT_SETTINGS } from '../src/features/options/projectSettings'
import { parseEditorPrefs } from '../src/features/options/editorPrefs'
import { writeLabel, type UIBinding } from '../src/features/gameUi/uiSync'

// Round 8 in Studio: the project's strings (Options ▸ Project ▸ Text) and their CSV, UI mode's preview language, the
// readability lint on a Text's card, and the UI layer's labels. And the published player's UI layer reaching only names
// the runtime engine has: a feature's own name imported there fails the player's build.

describe('the strings page', () => {
  const tables = {
    locales: ['en', 'fr'],
    entries: { hi: { en: 'Hello', fr: 'Bonjour' }, tricky: { en: 'a, "b"\nc' } },
  }

  it('exports a CSV a translator can fill, and reads one back over the tables', () => {
    const csv = stringsToCsv(tables)
    expect(csv.split('\n')[0]).toBe('key,en,fr')
    expect(csv).toContain('"a, ""b""\nc"')
    const back = mergeStringsCsv({}, csv)
    expect(back.locales).toEqual(['en', 'fr'])
    expect(back.entries).toEqual({ hi: { en: 'Hello', fr: 'Bonjour' }, tricky: { en: 'a, "b"\nc' } })
  })

  it('joins an imported language, fills its cells, and keeps what an empty cell would have cleared', () => {
    const merged = mergeStringsCsv(tables, 'key,fr,de\nhi,,Hallo\nnew,Nouveau,Neu\n')
    expect(merged.locales).toEqual(['en', 'fr', 'de'])
    expect(merged.entries!.hi).toEqual({ en: 'Hello', fr: 'Bonjour', de: 'Hallo' })
    expect(merged.entries!.new).toEqual({ fr: 'Nouveau', de: 'Neu' })
    // Not a strings CSV: nothing changes.
    expect(mergeStringsCsv(tables, 'name,value\na,b')).toBe(tables)
  })

  it('keeps the tables in the project, and publishes them only with a language', () => {
    const s = parseProjectSettings({ ...DEFAULT_PROJECT_SETTINGS, strings: tables })
    expect(s.strings).toEqual(tables)
    expect(projectSettingsConfig(s).strings).toEqual(tables)
    expect(projectSettingsConfig({ ...s, strings: { entries: {} } }).strings).toBeUndefined()
    expect(parseProjectSettings(DEFAULT_PROJECT_SETTINGS).strings).toBeUndefined()
  })

  it('remembers UI mode\'s preview language, and refuses one that is not a tag', () => {
    expect(parseEditorPrefs({ uiLocale: 'pt-BR' }).uiLocale).toBe('pt-BR')
    expect(parseEditorPrefs({ uiLocale: '<b>' }).uiLocale).toBe('')
    expect(parseEditorPrefs({}).uiLocale).toBe('')
  })
})

describe('the readability lint', () => {
  function textOn(panelTint: [number, number, number, number], textTint: [number, number, number, number], size = 16) {
    const root = new UIRootNode('Canvas')
    const panel = new UIPanelNode('p')
    panel.tint = [...panelTint]
    root.addChild(panel)
    const text = new UITextNode('t')
    text.tint = [...textTint]
    text.fontSize = size
    panel.addChild(text)
    return text
  }

  it('measures contrast the WCAG way', () => {
    expect(contrastRatio([0, 0, 0, 1], [1, 1, 1, 1])).toBeCloseTo(21)
    expect(contrastRatio([0.5, 0.5, 0.5, 1], [0.5, 0.5, 0.5, 1])).toBeCloseTo(1)
  })

  it('warns of grey on grey, and of text too small on the screen it is laid out for', () => {
    const grey = textOn([0.4, 0.4, 0.4, 1], [0.5, 0.5, 0.5, 1])
    expect(lintText(grey, 1).lowContrast).toBeLessThan(4.5)
    expect(lintText(grey, 0.5).smallPx).toBe(8)
    const clear = textOn([0, 0, 0, 1], [1, 1, 1, 1], 20)
    expect(lintText(clear, 1)).toEqual({})
  })

  it('says nothing of contrast over the game\'s own picture', () => {
    const over = textOn([0, 0, 0, 0.4], [0.2, 0.2, 0.2, 1])
    expect(backdropOf(over)).toBeNull()
    expect(lintText(over, 1).lowContrast).toBeUndefined()
  })
})

describe('the UI layer\'s labels', () => {
  it('writes a label only when its text changed', () => {
    let writes = 0
    let content = ''
    const label = { get textContent() { return content }, set textContent(v: string) { writes++; content = v } }
    const binding = { label } as unknown as UIBinding
    writeLabel(binding, 'One', false)
    writeLabel(binding, 'One', false)
    writeLabel(binding, 'Two', false)
    expect(content).toBe('Two')
    expect(writes).toBe(2)
  })
})

describe('the published player\'s UI layer', () => {
  // Every module the player's UI host part reaches in Studio's source (vite.player.config.ts `ui-host`).
  const FILES = [
    'src/features/gameUi/UILayer.tsx', 'src/features/gameUi/uiSync.ts', 'src/features/gameUi/uiTypes.ts',
    'src/features/gameUi/uiChanges.ts', 'src/features/gameUi/uiRuntime.ts', 'src/features/gameUi/uiComposite.ts',
    'src/features/gameUi/uiElementCapture.ts', 'src/player/uiHost.tsx',
  ]

  it('imports only names the runtime engine exports', () => {
    const missing: string[] = []
    for (const file of FILES) {
      const source = readFileSync(path.resolve(__dirname, '..', file), 'utf8')
      for (const m of source.matchAll(/import\s+(type\s+)?\{([^}]*)\}\s+from\s+['"]cleo['"]/g)) {
        if (m[1]) continue
        for (const spec of m[2].split(',').map(s => s.trim()).filter(Boolean)) {
          if (spec.startsWith('type ')) continue
          const name = spec.split(/\s+as\s+/)[0].trim()
          if (!(name in runtimeEngine)) missing.push(`${file}: ${name}`)
        }
      }
    }
    expect(missing).toEqual([])
  })
})
