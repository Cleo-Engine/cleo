import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { GAME_UI_FONT } from '../src/features/gameUi/uiTypes'

// UI text with no family of its own used to inherit whatever page it was mounted in: monospace in Studio, the
// browser's default (often serif) in a published game, and the first `[data-cleo-overlay]` element's font in a
// movie, which was rarely the UI layer. One font now, set on the UI layer's own root and read by the movie painter.

const src = (path: string) => readFileSync(resolve(__dirname, '..', path), 'utf8')

describe('game UI default font', () => {
  it('is a system sans-serif stack at the size a published page gave it', () => {
    expect(GAME_UI_FONT.family).toMatch(/sans-serif$/)
    expect(GAME_UI_FONT.family).not.toMatch(/mono/i)
    expect(GAME_UI_FONT.size).toBe(16)
  })

  it('is set on the UI layer root, which Studio, Play in window and the player all mount', () => {
    const layer = src('src/features/gameUi/UILayer.tsx')
    expect(layer).toContain('fontFamily: GAME_UI_FONT.family')
    expect(layer).toContain('fontSize: `${GAME_UI_FONT.size}px`')
  })

  it('is what a movie paints a family-less label in, not a looked-up overlay font', () => {
    const movie = src('src/features/sequencer/movie/runMovie.ts')
    expect(movie).toContain('GAME_UI_FONT.family')
    expect(movie).not.toContain("querySelector('[data-cleo-overlay]')")
  })
})
