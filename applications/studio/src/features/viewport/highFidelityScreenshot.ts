import { useEffect, useState } from 'react'
import { Logger, captureStill, type CleoEngine, type Scene } from 'cleo'
import { startTask } from '@cleo/app-kit/feedback/progressStore'
import { toast } from '@cleo/app-kit/feedback/toastStore'
import { coverCaptureBlocked, primaryPaneCamera } from '../options/coverCapture'
import { pickMovieFile } from '../sequencer/movie/movieFiles'
import { encodeRgba } from '../../utils/encodeImage'

// View ▸ High-Fidelity Screenshot: the editing view as one picture at the highest level the renderer has.
//
// It is the engine's `captureStill` with quality 'max' — the movie path, so nothing of Studio is in it (grid, gizmos,
// helpers, icons, the selection outline) — looking through the camera of the pane being edited, in that pane's
// aspect. 'max' puts every cost-only setting at the engine's ceiling (SSR and SSAO marches, the volumetric fog's
// grid, every shadow map, detail distances) and raises the scene nodes' own marches (the clouds at 192 steps and 12
// light steps, the god rays at 128 samples, the fluid volumes) for the capture only; the look, and which effects
// are on, stay the scene's. The frame is averaged over SAMPLES jittered renders after the light has settled, then
// saved as a PNG where the save dialog says.

/** The sizes offered, by height; the width follows the pane's aspect. */
export const SCREENSHOT_SIZES: readonly { label: string; height: number }[] = [
  { label: '1080p', height: 1080 },
  { label: '1440p', height: 1440 },
  { label: '4K', height: 2160 },
  { label: '8K', height: 4320 },
]
export const DEFAULT_SCREENSHOT_HEIGHT = 2160
/** Renders averaged into the picture: anti-aliasing, and the noise of every stochastic effect, averaged away. */
export const SCREENSHOT_SAMPLES = 64
/** Renders the light settles for before the samples: the volumetric fog's history needs about this many. */
export const SCREENSHOT_WARMUP = 48

const SIZE_KEY = 'cleo.studio.screenshotHeight'

/**
 * The picture's size for a pane of `aspect` (width / height) at `height`: even sides (video tools and some viewers
 * want them), scaled down as a whole to fit `maxTexture`. `fits` is false when that scaling was needed, so the size
 * is not offered as such.
 */
export function screenshotSize(aspect: number, height: number, maxTexture: number): { width: number; height: number; fits: boolean } {
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2)
  let w = height * a, h = height
  const fits = w <= maxTexture && h <= maxTexture
  if (!fits) { const k = maxTexture / Math.max(w, h); w *= k; h *= k }
  return { width: Math.min(even(w), maxTexture - (maxTexture % 2)), height: Math.min(even(h), maxTexture - (maxTexture % 2)), fits }
}

/** A file name for a screenshot of `name` taken at `when`: `Dungeon 2026-12-09 14-03-27.png`. */
export function screenshotFileName(name: string, when: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  const stem = (name || 'Screenshot').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Screenshot'
  return `${stem} ${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())} ${pad(when.getHours())}-${pad(when.getMinutes())}-${pad(when.getSeconds())}.png`
}

// --- The chosen size, a Studio preference -------------------------------------------------------------------------

const listeners = new Set<() => void>()

export function screenshotHeight(): number {
  try {
    const v = Number(localStorage.getItem(SIZE_KEY))
    if (SCREENSHOT_SIZES.some(s => s.height === v)) return v
  } catch { /* no storage: the default */ }
  return DEFAULT_SCREENSHOT_HEIGHT
}

export function setScreenshotHeight(height: number): void {
  if (!SCREENSHOT_SIZES.some(s => s.height === height)) return
  try { localStorage.setItem(SIZE_KEY, String(height)) } catch { /* kept for this session only */ }
  for (const l of listeners) l()
}

/** The chosen size, re-rendering when it changes. */
export function useScreenshotHeight(): number {
  const [height, setHeight] = useState(screenshotHeight)
  useEffect(() => {
    const update = () => setHeight(screenshotHeight())
    listeners.add(update)
    return () => { listeners.delete(update) }
  }, [])
  return height
}

// --- The capture --------------------------------------------------------------------------------------------------

let running = false
const runningListeners = new Set<() => void>()
const setRunning = (v: boolean) => { running = v; for (const l of runningListeners) l() }

/** Whether a screenshot is being taken, re-rendering when that changes. */
export function useScreenshotRunning(): boolean {
  const [busy, setBusy] = useState(running)
  useEffect(() => {
    const update = () => setBusy(running)
    runningListeners.add(update)
    return () => { runningListeners.delete(update) }
  }, [])
  return busy
}

/** Why a screenshot cannot be taken now, or null when it can. */
export function screenshotBlocked(opts: { engine: CleoEngine | null; scene: Scene | null; isPlayMode: boolean }): string | null {
  if (running) return 'A screenshot is being taken'
  return coverCaptureBlocked(opts)
}

/** The size a screenshot of the pane being edited would be, at `height`. */
export function screenshotSizeFor(engine: CleoEngine | null, scene: Scene | null, height: number): { width: number; height: number; fits: boolean } {
  const camera = scene ? primaryPaneCamera(scene) : null
  const max = engine?.renderer.maxMovieSize ?? 8192
  return screenshotSize(camera?.camera.ratio ?? 16 / 9, height, max)
}

export interface ScreenshotRequest {
  engine: CleoEngine
  scene: Scene
  /** What the file is named after: the open scene, or the tab. */
  name: string
  height: number
  isPlayMode: boolean
}

/**
 * Take a high-fidelity screenshot of the pane being edited and save it as a PNG. Asks where first, in the click
 * that asked for it (a browser only opens its save picker in the user's gesture, which a long render would outlast);
 * cancelling there does nothing. A progress task reports the render and can cancel it; a cancelled or failed one
 * leaves no file behind.
 */
export async function takeHighFidelityScreenshot(req: ScreenshotRequest): Promise<void> {
  const { engine, scene } = req
  const why = screenshotBlocked({ engine, scene, isPlayMode: req.isPlayMode })
  if (why) { toast.warning(why); return }
  const camera = primaryPaneCamera(scene)
  if (!camera) { toast.warning('The scene has no editor camera'); return }
  const size = screenshotSize(camera.camera.ratio, req.height, engine.renderer.maxMovieSize)

  setRunning(true)
  let file: Awaited<ReturnType<typeof pickMovieFile>> = null
  try {
    file = await pickMovieFile(screenshotFileName(req.name), 'png', 'screenshot')
  } catch (e: any) {
    setRunning(false)
    toast.error(`Could not save a screenshot: ${String(e?.message ?? e)}`)
    return
  }
  if (!file) { setRunning(false); return }

  const abort = new AbortController()
  const task = startTask({
    title: `High-fidelity screenshot (${size.width}×${size.height})`, steps: ['Rendering', 'Saving'],
    cancellable: true, onCancel: () => abort.abort(),
  })
  let saved = false
  let step = 0
  try {
    task.setStep(0, { status: 'running', detail: 'Converging lighting' })
    const rgba = await captureStill(engine, {
      width: size.width, height: size.height, camera, quality: 'max',
      samples: SCREENSHOT_SAMPLES, minRenders: SCREENSHOT_WARMUP, signal: abort.signal,
      onProgress: p => task.setStep(0, { status: 'running', detail: p.phase === 'warmup' ? 'Converging lighting' : `Sampling ${p.sample}/${p.samples}` }),
    })
    task.setStep(0, { status: 'done', detail: `${size.width}×${size.height}, ${SCREENSHOT_SAMPLES} samples` })
    step = 1
    task.setStep(1, { status: 'running', detail: file.name })
    const bytes = await encodeRgba(rgba, size.width, size.height, 'image/png')
    const writer = file.writable.getWriter()
    await writer.write({ type: 'write', data: bytes, position: 0 })
    await writer.close()
    saved = true
    task.setStep(1, { status: 'done', detail: file.name })
    toast.success(`Saved ${file.name}`)
    Logger.info(`Saved a high-fidelity screenshot (${size.width}×${size.height}) as ${file.name}`, 'Studio')
  } catch (e: any) {
    const message = abort.signal.aborted ? 'Cancelled' : String(e?.message ?? e)
    task.setStep(step, { status: 'failed', error: message })
    if (!abort.signal.aborted) Logger.error(`Could not take the screenshot: ${message}`, 'Studio')
  } finally {
    if (!saved) await file.discard().catch(() => undefined)
    task.finish()
    setRunning(false)
  }
}
