import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { drawUILayerOver, elementCaptureSupported } from '../src/features/gameUi/uiElementCapture'

// Captures draw the game UI with the page's own drawElementImage (HTML-in-Canvas). Probed live in Electron 45
// (2026-12-07): a copy of the layer as the canvas's direct child, clipped not hidden, drawn a frame after it goes in,
// scaled from its CSS size to the frame's pixels. Here: what runs without the API, and the switch that provides it.

describe('the game UI in a capture', () => {
  it('draws nothing, and says so, where the page cannot draw its elements', async () => {
    expect(elementCaptureSupported()).toBe(false)
    const ctx = { canvas: { width: 10, height: 10 }, drawImage() {} } as unknown as CanvasRenderingContext2D
    expect(await drawUILayerOver(ctx, null, 10, 10)).toBe(false)
  })

  it('is turned on in the desktop app, before any window opens', () => {
    const main = readFileSync(resolve(__dirname, '../../app-kit/desktop/main.js'), 'utf8')
    const at = main.indexOf("appendSwitch('enable-blink-features', 'CanvasDrawElement')")
    expect(at).toBeGreaterThan(0)
    expect(at).toBeLessThan(main.indexOf('new BrowserWindow'))
  })
})
