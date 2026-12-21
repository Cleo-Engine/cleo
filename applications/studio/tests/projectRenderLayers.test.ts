import { describe, it, expect } from 'vitest'
import { normalizeRenderLayerNames } from 'cleo'
import {
  RENDER_LAYER_COUNT, isDefaultProjectSettings, parseProjectSettings, parseRenderLayers, projectSettingsConfig,
  renderLayersOf, renderLayersUnnamed,
} from '../src/features/options/projectSettings'

// Options ▸ Project ▸ Layers ▸ Render layers: the names of the 32 render layers (the engine's renderLayers.ts), absent
// from a project until one is named, and published for the scripts that find layers by name.

describe('project render layers', () => {
  it('stay absent from a project that never named one, read as Default and 31 unnamed', () => {
    const s = parseProjectSettings(null)
    expect('renderLayers' in s).toBe(false)
    expect(renderLayersOf(s)).toHaveLength(RENDER_LAYER_COUNT)
    expect(renderLayersOf(s)[0]).toBe('Default')
    expect(renderLayersUnnamed(renderLayersOf(s))).toBe(true)
    expect(isDefaultProjectSettings(s)).toBe(true)
    expect(projectSettingsConfig(s)).not.toHaveProperty('renderLayers')
  })

  it('round-trip through the stored settings and reach the published config', () => {
    const named = parseRenderLayers([, 'IR', ' Night  vision '])
    const s = parseProjectSettings(JSON.parse(JSON.stringify({ ...parseProjectSettings(null), renderLayers: named })))
    expect(renderLayersOf(s).slice(0, 3)).toEqual(['Default', 'IR', 'Night vision'])
    expect(isDefaultProjectSettings(s)).toBe(false)
    expect(projectSettingsConfig(s).renderLayers.slice(0, 3)).toEqual(['Default', 'IR', 'Night vision'])
  })

  it('read as the engine reads them: Default fixed, names trimmed, anything else unnamed', () => {
    const raw = ['Mine', 'IR', 7, 'x'.repeat(40), null]
    expect(parseRenderLayers(raw)).toEqual(normalizeRenderLayerNames(raw))
    expect(parseRenderLayers('nonsense')).toEqual(normalizeRenderLayerNames(null))
  })
})
