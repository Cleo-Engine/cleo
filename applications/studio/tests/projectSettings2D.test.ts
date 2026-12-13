import { describe, it, expect } from 'vitest'
import {
  DEFAULT_TWO_D_SETTINGS, isDefaultProjectSettings, parseProjectSettings, parseTwoDSettings, twoDOf,
} from '../src/features/options/projectSettings'

// Project ▸ General ▸ 2D: the art pixel, pixel art and the sprite order, absent from a project until set.

describe('project 2D settings', () => {
  it('stay absent from a project that never set them, read as Cleo\'s defaults', () => {
    const s = parseProjectSettings(null)
    expect('twoD' in s).toBe(false)
    expect(twoDOf(s)).toEqual(DEFAULT_TWO_D_SETTINGS)
    expect(isDefaultProjectSettings(s)).toBe(true)
  })

  it('round-trip through the stored settings', () => {
    const twoD = { pixelsPerUnit: 32, pixelArt: false, spriteOrder: 'topDown' as const }
    const s = parseProjectSettings(JSON.parse(JSON.stringify({ ...parseProjectSettings(null), twoD })))
    expect(s.twoD).toEqual(twoD)
    expect(isDefaultProjectSettings(s)).toBe(false)
  })

  it('read malformed values as the defaults, and clamp the art pixel to a whole 1..4096', () => {
    expect(parseTwoDSettings('nonsense')).toEqual(DEFAULT_TWO_D_SETTINGS)
    expect(parseTwoDSettings({ pixelsPerUnit: 0 }).pixelsPerUnit).toBe(1)
    expect(parseTwoDSettings({ pixelsPerUnit: 1e9 }).pixelsPerUnit).toBe(4096)
    expect(parseTwoDSettings({ pixelsPerUnit: 15.6 }).pixelsPerUnit).toBe(16)
    expect(parseTwoDSettings({ pixelsPerUnit: NaN }).pixelsPerUnit).toBe(16)
    expect(parseTwoDSettings({ pixelArt: 'yes', spriteOrder: 'diagonal' })).toEqual(DEFAULT_TWO_D_SETTINGS)
  })
})
