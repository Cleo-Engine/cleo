import { vec3 } from 'gl-matrix'
import { aimFromDirection, type CameraNode, type Node, type Renderer } from 'cleo'
import { paneView } from '../viewportPanes/paneView'
import { loadPaneState } from '../viewportPanes/paneState'
import { isWindowPlayActive, windowPlay } from '../playWindow/windowPlay'
import { ready, refIn, throwIfAborted, type CommandResult, type GetHost } from './bridgeHost'
import { composite, encode, fitSize, grabFrame, type Capture, type CropRect } from './capture'
import { frameNode } from '../viewport/frameNode'
import { nodePath, walkUserNodes } from './nodeRefs'
import { gameCamera } from './effects/sceneEffects'
import { UI_LAYER_SELECTOR, drawUILayerOver, elementCaptureSupported } from '../gameUi/uiElementCapture'

/**
 * The UI drawn over a capture of the editing pane, as the page shows it (gameUi/uiElementCapture.ts), when the
 * UI is on screen (Play, UI mode, or the eye menu's UI). A phrase for the answer: what was done, or why not.
 */
async function withGameUI(frame: HTMLCanvasElement): Promise<string> {
  const layer = document.querySelector(UI_LAYER_SELECTOR)
  const box = layer?.closest('[data-ui-editor-layer]')?.getBoundingClientRect()
  if (!layer || !box) return ''
  const ctx = frame.getContext('2d')
  if (!ctx) return ''
  if (!elementCaptureSupported()) return ', without the UI (this browser cannot draw page elements into a canvas)'
  return await drawUILayerOver(ctx, layer, box.width, box.height) ? ', UI included' : ''
}

// The agent's screenshots: one view, or up to four angles around a node composited into one image (about
// the cost of a single large shot), of the viewport's EDITING pane when it is split. Also: through the camera the
// application starts with (`camera: "game"`), before and after a change side by side (`compare`), every pane of a split
// viewport as its own image (`pane: "each"`), and an application playing in its own window (`window`).

/** What the `capture` option of a tool and view_capture take. */
export interface CaptureSpec {
  focus?: string
  yaw?: number
  pitch?: number
  views?: 'quad' | { yaw: number; pitch?: number }[]
  pane?: 'editing' | 'all' | 'each'
  maxSize?: number
  format?: 'jpeg' | 'png'
  camera?: 'editor' | 'game'
  compare?: boolean
  window?: boolean
}

/** The viewport's split as a phrase, and the editing pane's preset ("top", "perspective"...). */
export function describePanes(): { split: boolean; text: string; preset: string } {
  const view = paneView()
  if (!view.active) return { split: false, text: 'single view', preset: 'perspective' }
  let preset = 'perspective'
  try { preset = loadPaneState().panes[view.focused]?.preset ?? preset } catch { /* storage unavailable */ }
  return { split: true, text: `split ${view.layout} (${view.boxes.length} panes), editing pane ${view.focused + 1}: ${preset}`, preset }
}

/** The four sides of a node at the call's pitch, starting from its yaw. */
function angles(spec: CaptureSpec): { yaw: number; pitch: number }[] {
  const yaw = spec.yaw ?? 35, pitch = spec.pitch ?? 25
  if (!spec.views) return [{ yaw, pitch }]
  if (spec.views === 'quad') return [0, 90, 180, 270].map(d => ({ yaw: yaw + d, pitch }))
  return spec.views.slice(0, 4).map(v => ({ yaw: v.yaw, pitch: v.pitch ?? pitch }))
}

/** A capture's answer: its text, and its images (more than one only for `pane: "each"`). */
export interface Shot { text: string; images: Capture[] }

/**
 * A viewport capture. `settle` frames are rendered first when nothing else asks for more: after an edit,
 * temporal AA would otherwise blend a new object in half-faded. Framing a node waits longer (12 frames),
 * since the whole view jumped; a split viewport waits a little more, so its previews (which take turns
 * redrawing) catch up.
 */
export async function takeCapture(getHost: GetHost, spec: CaptureSpec, opts: { aliases?: ReadonlyMap<string, Node>; defaultMax: number; settle?: number; signal?: AbortSignal }): Promise<Shot> {
  if (spec.window) return windowShot(spec, opts.defaultMax)
  const h = ready(getHost)
  const engine = h.engine.instance!
  const renderer = engine.renderer
  const panes = describePanes()
  const crop: CropRect | null = spec.pane === 'all' || spec.pane === 'each' ? null : renderer.editingPaneRect
  const maxSize = spec.maxSize ?? opts.defaultMax
  const settle = (opts.settle ?? 0) + (panes.split && spec.pane !== 'editing' && spec.pane !== undefined ? 3 : 0)
  const format = spec.format ?? 'jpeg'
  const windowNote = isWindowPlayActive() ? ' (An application is running in its own window: window:true captures it.)' : ''
  let note = ''

  if (spec.views && !spec.focus) throw new Error('views need focus: the node to look at from those angles.')
  if (spec.pane === 'each') {
    if (spec.focus || spec.camera === 'game') throw new Error('pane:"each" takes every pane as it looks: leave focus and camera out.')
    return eachPane(getHost, renderer, maxSize, settle, format)
  }
  if (spec.camera === 'game') {
    if (spec.focus || spec.views) throw new Error('camera:"game" looks from where the application\'s camera stands: leave focus and views out.')
    if (h.engine.isPlayMode && !h.engine.isSimulating) spec = { ...spec, camera: 'editor' }
    else {
      const look = lookThroughGameCamera(getHost)
      let frame: HTMLCanvasElement
      try { frame = await grabFrame(renderer, { maxSize, skipFrames: 12 + settle, crop }) } finally { look.restore() }
      const ui = await withGameUI(frame)
      const shot = encode(frame, format)
      return { text: `Capture through the application camera (${look.path}), as the application starts, ${shot.width}x${shot.height}${ui}; Studio's icons and grid hidden.`, images: [shot] }
    }
  }
  if (!spec.focus) {
    const frame = await grabFrame(renderer, { maxSize, skipFrames: settle, crop })
    // The UI lays out over the editing pane: over every pane of a split view it would sit in the wrong place.
    const ui = panes.split && !crop ? '' : await withGameUI(frame)
    const shot = encode(frame, format)
    const playNote = spec.camera === 'game' ? ' Play already looks through the application\'s camera.' : ''
    return { text: `Capture of ${what(getHost)}, ${shot.width}x${shot.height}${ui}${panes.split ? ` (${panes.text}${crop ? '' : ', every pane'})` : ''}.${playNote}${windowNote}`, images: [shot] }
  }

  // The Studio camera is in use while editing and in Simulate; Play looks through the application's camera.
  if (h.engine.isPlayMode && !h.engine.isSimulating)
    throw new Error('focus moves the Studio camera, which Play does not look through. Capture without focus, or use simulate.')
  const scene = h.engine.isPlayMode ? engine.scene : h.engine.editorScene
  const node = refIn(h, scene, spec.focus, opts.aliases)
  const camera = engine.scene.activeCamera
  if (!camera || !camera.isEditorOwned) throw new Error('The Studio camera is not available in this tab.')
  const ortho = camera.camera.type === 'orthographic'
  const list = angles(spec)
  if (ortho && list.length > 1)
    throw new Error(`The editing view is orthographic (${panes.preset}), which looks along one axis: views need a perspective pane.`)
  // World matrices and bounds catch up with setPosition only in the next frame's update: a node created or
  // moved in this same call would be framed where it was. Bring them up to date first.
  scene.root.updateTransforms(null)

  const before = { position: Array.from(camera.position), rotation: Array.from(camera.rotation) }
  const frames: HTMLCanvasElement[] = []
  // Each view of a sheet is half the size, so the sheet costs what one shot does.
  const cell = list.length > 1 ? Math.round(maxSize / 2) : maxSize
  try {
    for (const a of list) {
      throwIfAborted(opts.signal)
      frameNode(camera, node, a.yaw, a.pitch)
      frames.push(await grabFrame(renderer, { maxSize: cell, skipFrames: 12 + settle, crop }))
    }
  } finally {
    // A sheet puts the camera back where the user had it; a single framing leaves it there, as View ▸ Frame does.
    if (list.length > 1) { camera.setPosition(before.position as any); camera.setRotation(before.rotation as any) }
  }
  const shot = encode(frames.length > 1 ? composite(frames) : frames[0], format)
  const path = nodePath(node, scene.root)
  const angle = (x: { yaw: number; pitch: number }) => `yaw ${Math.round(x.yaw)} pitch ${Math.round(x.pitch)}`
  if (list.length > 1) note = ` ${list.length} views of ${path}, left to right, top to bottom: ${list.map(angle).join('; ')} (the Studio camera was put back).`
  else if (ortho) note = ` Framed ${path} (the orthographic ${panes.preset} view kept its direction and zoomed to fit${spec.yaw !== undefined || spec.pitch !== undefined ? '; yaw and pitch apply only to a perspective view' : ''}).`
  else note = ` Framed ${path} (the Studio camera moved).`
  return { text: `Capture of ${what(getHost)}, ${shot.width}x${shot.height}${panes.split ? ` (${panes.text})` : ''}.${note}`, images: [shot] }
}

/** An application playing in its own window, as its page draws it (playWindow/protocol.ts `capture`). */
async function windowShot(spec: CaptureSpec, defaultMax: number): Promise<Shot> {
  if (!isWindowPlayActive()) throw new Error('No application is running in its own window (Play in window): capture without window.')
  const shot = await windowPlay().capture(spec.maxSize ?? defaultMax, spec.format ?? 'jpeg')
  return { text: `Capture of the application in its own window, ${shot.width}x${shot.height}, its UI included.`, images: [shot] }
}

/** Every pane of a split viewport, each its own image, cut from one frame. */
async function eachPane(getHost: GetHost, renderer: Renderer, maxSize: number, settle: number, format: 'jpeg' | 'png'): Promise<Shot> {
  const view = paneView()
  if (!view.active || view.boxes.length < 2) {
    const frame = await grabFrame(renderer, { maxSize, skipFrames: settle, crop: renderer.editingPaneRect })
    const shot = encode(frame, format)
    return { text: `Capture of ${what(getHost)}, ${shot.width}x${shot.height}: the viewport is not split, so one view.`, images: [shot] }
  }
  // The whole canvas at full size, cut into its panes afterwards: one frame, so the panes agree in time.
  const full = await grabFrame(renderer, { maxSize: Math.max(renderer.canvas.width, renderer.canvas.height), skipFrames: settle, crop: null })
  const scale = full.width / Math.max(1, renderer.canvas.width)
  let presets: (string | undefined)[] = []
  try { presets = loadPaneState().panes.map(p => p?.preset) } catch { /* storage unavailable */ }
  const images: Capture[] = []
  const names: string[] = []
  for (let i = 0; i < view.boxes.length; i++) {
    const r = renderer.paneRect(i)
    if (!r) continue
    images.push(encode(cutOut(full, { x: r.x * scale, y: r.y * scale, w: r.w * scale, h: r.h * scale }, maxSize), format))
    names.push(`image ${images.length}: pane ${i + 1}, ${presets[i] ?? 'perspective'}${i === view.focused ? ' (the editing pane)' : ''}`)
  }
  return { text: `Capture of ${what(getHost)}, one image per pane of the split ${view.layout}: ${names.join('; ')}.`, images }
}

/** `rect` of `src` as a canvas of its own, scaled to fit `maxSize`. */
function cutOut(src: HTMLCanvasElement, rect: CropRect, maxSize: number): HTMLCanvasElement {
  const size = fitSize(rect.w, rect.h, maxSize)
  const out = document.createElement('canvas')
  out.width = size.width
  out.height = size.height
  out.getContext('2d')?.drawImage(src, rect.x, rect.y, rect.w, rect.h, 0, 0, size.width, size.height)
  return out
}

/**
 * The Studio camera looking through the camera the application starts with, for one shot: its pose and field of view,
 * with Studio's icons, gizmos and grid hidden, as the Sequencer's Pilot does (sequencer/useSequencePreview.ts).
 * `restore` puts it all back.
 */
function lookThroughGameCamera(getHost: GetHost): { path: string; restore(): void } {
  const h = getHost()
  const engine = h.engine.instance!
  const scene = h.engine.editorScene
  const cam = engine.scene.activeCamera
  if (!cam || !cam.isEditorOwned) throw new Error('The Studio camera is not available in this tab.')
  if (h.engine.sceneDimension === '2D') {
    throw new Error('A 2D camera follows its target as the application runs: play_control {"action":"play","runSeconds":0.5,"capture":true,"stopAfter":true} shows its view.')
  }
  const game = gameCamera(scene, '3D') as CameraNode | null
  if (!game) {
    let spawn = false
    walkUserNodes(scene.root, n => { if (n.nodeType === 'startPoint') spawn = true })
    throw new Error(spawn
      ? 'The application\'s camera comes with the Start Point\'s template, made when the application starts: play_control {"action":"play","runSeconds":0.5,"capture":true,"stopAfter":true} shows its view.'
      : 'The scene has no camera for the application to look through.')
  }
  scene.root.updateTransforms(null)
  const save = { pos: Array.from(cam.position), euler: Array.from(cam.rotation), fov: cam.camera.fov, up: Array.from(cam.camera.up) }
  cam.setPosition(vec3.clone(game.worldPosition))
  const aim = aimFromDirection(game.worldForward)
  cam.setRotation(vec3.fromValues(aim.pitch, aim.yaw, 0))
  cam.camera.fov = game.camera.fov
  cam.camera.up = vec3.clone(game.camera.up)
  // Studio's own drawing: the grid, and the editor's nodes (icons, gizmos, collider outlines) but its camera.
  const renderer = engine.renderer
  const grid = renderer.gridVisible
  renderer.setGridVisible(false)
  const hidden: Node[] = []
  const visit = (n: Node) => {
    for (const c of n.children) {
      if (c === cam || isUnder(cam, c)) { visit(c); continue }
      const studio = c.isEditorOwned || c.name.startsWith('__debug__') || c.name.startsWith('__editor__')
      if (studio && c.visible) { c.visible = false; hidden.push(c); continue }
      visit(c)
    }
  }
  visit(engine.scene.root)
  return {
    path: nodePath(game, scene.root),
    restore() {
      cam.setPosition(vec3.fromValues(save.pos[0], save.pos[1], save.pos[2]))
      cam.setRotation(vec3.fromValues(save.euler[0], save.euler[1], save.euler[2]))
      cam.camera.fov = save.fov
      cam.camera.up = vec3.fromValues(save.up[0], save.up[1], save.up[2])
      renderer.setGridVisible(grid)
      for (const n of hidden) n.visible = true
    },
  }
}

function isUnder(n: Node, ancestor: Node): boolean {
  for (let p = n.parent; p; p = p.parent) if (p === ancestor) return true
  return false
}

// --- before and after ----------------------------------------------------------------------------------------

/** The view before a change, taken by the tool before it changes anything (`capture: {compare: true}`). */
export type BeforeShot = { frame: HTMLCanvasElement; spec: CaptureSpec; note: string } | { error: string }

/**
 * The "before" half of a compare: the view fixed first (a `focus` that exists already is framed now, and both halves
 * keep that view; the application camera's view when `camera: "game"`), then grabbed. Null when the call asked for no
 * compare.
 */
export async function captureBefore(getHost: GetHost, capture: unknown, aliases?: ReadonlyMap<string, Node>): Promise<BeforeShot | null> {
  if (!capture || capture === true || !(capture as CaptureSpec).compare) return null
  const spec = capture as CaptureSpec
  try {
    if (spec.views || spec.pane === 'each' || spec.window) throw new Error('compare takes one view: leave views, pane "each" and window out.')
    const h = ready(getHost)
    const engine = h.engine.instance!
    const renderer = engine.renderer
    const maxSize = Math.round((spec.maxSize ?? 768) * 0.75)
    const crop = spec.pane === 'all' ? null : renderer.editingPaneRect
    let note = ''
    let skip = 2
    if (spec.focus && spec.camera !== 'game') {
      let node: Node | null = null
      try { node = refIn(h, h.engine.editorScene, spec.focus, aliases) } catch { node = null }
      const cam = engine.scene.activeCamera
      if (node && cam?.isEditorOwned) { frameNode(cam, node, spec.yaw ?? 35, spec.pitch ?? 25); skip = 12; note = ` Framed ${nodePath(node, h.engine.editorScene.root)} first.` }
      else note = ` (${spec.focus} did not exist before the change: both halves show the view as it was.)`
    }
    let frame: HTMLCanvasElement
    if (spec.camera === 'game' && !(h.engine.isPlayMode && !h.engine.isSimulating)) {
      const look = lookThroughGameCamera(getHost)
      try { frame = await grabFrame(renderer, { maxSize, skipFrames: 12, crop }) } finally { look.restore() }
      note += ` Through the application camera (${look.path}).`
    } else {
      frame = await grabFrame(renderer, { maxSize, skipFrames: skip, crop })
    }
    return { frame, spec: { ...spec, focus: undefined, views: undefined }, note }
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
}

/** The "after" half, from the same view, joined to the "before" one side by side, each labelled. */
async function compareShot(getHost: GetHost, before: Extract<BeforeShot, { frame: HTMLCanvasElement }>): Promise<Shot> {
  const h = ready(getHost)
  const renderer = h.engine.instance!.renderer
  const spec = before.spec
  const crop = spec.pane === 'all' ? null : renderer.editingPaneRect
  const maxSize = before.frame.width >= before.frame.height ? before.frame.width : Math.round(before.frame.width * (before.frame.height / Math.max(1, before.frame.width)))
  let after: HTMLCanvasElement
  if (spec.camera === 'game' && !(h.engine.isPlayMode && !h.engine.isSimulating)) {
    const look = lookThroughGameCamera(getHost)
    try { after = await grabFrame(renderer, { maxSize, skipFrames: 12, crop }) } finally { look.restore() }
  } else {
    after = await grabFrame(renderer, { maxSize, skipFrames: 4, crop })
  }
  label(before.frame, 'before')
  label(after, 'after')
  const shot = encode(composite([before.frame, after]), spec.format ?? 'jpeg')
  return { text: `Before (left) and after (right), ${shot.width}x${shot.height}.${before.note}`, images: [shot] }
}

/** A word in the frame's top left corner, on a dark plate. */
function label(frame: HTMLCanvasElement, text: string): void {
  const ctx = frame.getContext('2d')
  if (!ctx) return
  const size = Math.max(14, Math.round(frame.width / 28))
  ctx.font = `600 ${size}px sans-serif`
  const w = ctx.measureText(text).width
  ctx.fillStyle = 'rgba(0, 0, 0, 0.6)'
  ctx.fillRect(0, 0, w + size, size * 1.6)
  ctx.fillStyle = '#fff'
  ctx.fillText(text, size / 2, size * 1.2)
}

function what(getHost: GetHost): string {
  const e = getHost().engine
  return e.isPlayMode ? (e.isSimulating ? 'the simulation' : 'the running application') : `the ${e.activeTab?.title ?? 'scene'} viewport`
}

/**
 * Attach a capture to a result when the call asked for one. A failed capture is a note, never a failed call. `before`
 * is the view the tool grabbed before changing anything (captureBefore), for a compare.
 */
export async function withCapture(result: CommandResult, capture: unknown, getHost: GetHost, aliases?: ReadonlyMap<string, Node>, signal?: AbortSignal, before?: BeforeShot | null): Promise<CommandResult> {
  if (!capture) return result
  const spec: CaptureSpec = capture === true ? {} : (capture as CaptureSpec)
  try {
    if (before && 'error' in before) throw new Error(before.error)
    const shot = before ? await compareShot(getHost, before) : await takeCapture(getHost, spec, { aliases, defaultMax: 768, settle: 4, signal })
    return { ...result, text: `${result.text ?? ''}\n${shot.text}`, images: [...(result.images ?? []), ...shot.images] }
  } catch (err) {
    return { ...result, text: `${result.text ?? ''}\n(No capture: ${err instanceof Error ? err.message : String(err)})` }
  }
}
