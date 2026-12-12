import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  DEFAULT_SCREENSHOT_HEIGHT, SCREENSHOT_SIZES, screenshotFileName, screenshotSize,
} from '../src/features/viewport/highFidelityScreenshot'
import { saveFileType } from '../src/features/sequencer/movie/movieFiles'

// View ▸ High-Fidelity Screenshot (features/viewport/highFidelityScreenshot.ts): the pane being edited, at a size
// picked by height in the pane's own shape, saved as a PNG.
describe('a high-fidelity screenshot\'s size', () => {
  it('follows the pane\'s shape at the height picked, in even sides', () => {
    expect(screenshotSize(16 / 9, 2160, 16384)).toEqual({ width: 3840, height: 2160, fits: true })
    expect(screenshotSize(4 / 3, 1080, 16384)).toEqual({ width: 1440, height: 1080, fits: true })
    const odd = screenshotSize(1.2345, 1440, 16384)
    expect(odd.width % 2).toBe(0)
    expect(odd.height).toBe(1440)
  })

  it('says a size larger than the GPU renders does not fit, and scales it down whole', () => {
    const big = screenshotSize(21 / 9, 4320, 8192)
    expect(big.fits).toBe(false)
    expect(Math.max(big.width, big.height)).toBeLessThanOrEqual(8192)
    expect(big.width / big.height).toBeCloseTo(21 / 9, 2)
    expect(screenshotSize(16 / 9, 4320, 8192).fits).toBe(true)
  })

  it('takes a 16:9 shape when the pane has none yet', () => {
    expect(screenshotSize(NaN, 1080, 8192)).toEqual({ width: 1920, height: 1080, fits: true })
  })

  it('offers 1080p to 8K, 4K by default', () => {
    expect(SCREENSHOT_SIZES.map(s => s.height)).toEqual([1080, 1440, 2160, 4320])
    expect(DEFAULT_SCREENSHOT_HEIGHT).toBe(2160)
  })
})

describe('a high-fidelity screenshot\'s file', () => {
  it('is named after the scene and the moment, with nothing a file system refuses', () => {
    const when = new Date(2026, 11, 9, 14, 3, 7)
    expect(screenshotFileName('Dungeon', when)).toBe('Dungeon 2026-12-09 14-03-07.png')
    expect(screenshotFileName('A/B: "C"', when)).toBe('A B C 2026-12-09 14-03-07.png')
    expect(screenshotFileName('', when)).toBe('Screenshot 2026-12-09 14-03-07.png')
  })

  it('is offered to the browser\'s save picker as a PNG, not as a movie', () => {
    expect(saveFileType('png')).toEqual({ description: 'PNG', accept: { 'image/png': ['.png'] } })
    expect(saveFileType('mp4').accept).toEqual({ 'video/mp4': ['.mp4'] })
    expect(saveFileType('wav').accept).toEqual({ 'audio/wav': ['.wav'] })
  })

  it('asks where to save before it renders (a browser opens its picker only in the click)', () => {
    const src = readFileSync(new URL('../src/features/viewport/highFidelityScreenshot.ts', import.meta.url), 'utf8')
    const body = src.slice(src.indexOf('export async function takeHighFidelityScreenshot('))
    expect(body.indexOf('pickMovieFile(')).toBeGreaterThan(0)
    expect(body.indexOf('pickMovieFile(')).toBeLessThan(body.indexOf('captureStill('))
    expect(body).toMatch(/quality: 'max'/)
  })
})

describe('View ▸ High-Fidelity Screenshot', () => {
  it('is offered in Scene mode only (the scene tab\'s, or a template tab\'s), its size with it', () => {
    const menu = readFileSync(new URL('../src/features/MenuBar.tsx', import.meta.url), 'utf8')
    expect(menu).toContain("const screenshotMode = editorMode === 'scene' || editorMode === 'template';")
    expect(menu).toMatch(/const screenshotWhy = !screenshotMode \? 'Only in Scene mode'/)
    expect(menu).toMatch(/if \(!instance \|\| !screenshotMode\) return;/)
    expect(menu).toMatch(/label: 'Screenshot Size', icon: <ScreenshotIcon \/>, disabled: !screenshotMode,/)
  })
})
