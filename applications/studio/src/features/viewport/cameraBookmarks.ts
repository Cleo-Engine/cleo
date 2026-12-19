import { quat, vec3 } from 'gl-matrix'
import { CameraNode, Logger, aimFromDirection, type CleoEngine } from 'cleo'
import { toast } from '@cleo/app-kit/feedback/toastStore'
import { cancelCursorZoom } from '@cleo/app-kit/engine/cursorZoom'
import { LS_KEYS, lsKey } from '../../utils/lsScope'

// Camera bookmarks: Ctrl+1..9 keeps the Studio camera's view under that digit, 1..9 takes the camera back to it, and
// View ▸ Saved Views does both from the menu. Kept per project (localStorage, project-scoped) and per scene or
// template, so each document has its own nine views.

/** One stored view: where the camera stood and how it was turned, and an orthographic camera's extents. */
export interface CameraBookmark {
  position: [number, number, number]
  quaternion: [number, number, number, number]
  ortho?: { top: number; bottom: number; left: number; right: number }
}

type Store = Record<string, Record<string, CameraBookmark>>

const finite = (v: unknown, n: number): v is number[] =>
  Array.isArray(v) && v.length === n && v.every(x => typeof x === 'number' && Number.isFinite(x))

/** A stored blob read tolerantly: anything malformed is dropped, never thrown. */
export function parseBookmarks(raw: unknown): Store {
  const out: Store = {}
  if (!raw || typeof raw !== 'object') return out
  for (const [scope, slots] of Object.entries(raw as Record<string, unknown>)) {
    if (!slots || typeof slots !== 'object') continue
    for (const [slot, b] of Object.entries(slots as Record<string, any>)) {
      if (!/^[1-9]$/.test(slot) || !b || !finite(b.position, 3) || !finite(b.quaternion, 4)) continue
      const mark: CameraBookmark = { position: [...b.position] as any, quaternion: [...b.quaternion] as any }
      const o = b.ortho
      if (o && [o.top, o.bottom, o.left, o.right].every((x: unknown) => typeof x === 'number' && Number.isFinite(x))) {
        mark.ortho = { top: o.top, bottom: o.bottom, left: o.left, right: o.right }
      }
      ;(out[scope] ??= {})[slot] = mark
    }
  }
  return out
}

function load(): Store {
  try { return parseBookmarks(JSON.parse(localStorage.getItem(lsKey(LS_KEYS.cameraBookmarks)) ?? 'null')) }
  catch { return {} }
}

const listeners = new Set<() => void>()

function save(store: Store): void {
  try { localStorage.setItem(lsKey(LS_KEYS.cameraBookmarks), JSON.stringify(store)) } catch { /* no project open, or full */ }
  for (const listener of listeners) listener()
}

/** Hear every keep and clear (the View menu lists the kept views). */
export function subscribeBookmarks(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/**
 * The bookmarks' scope for a document: a template's tab (in either of its modes), or the open scene. Null when there
 * is neither (no project open yet), and then nothing is kept.
 */
export function viewScopeKey(editingTemplate: boolean, activeTabId: string, openSceneId: string | null | undefined): string | null {
  return editingTemplate ? `tab:${activeTabId}` : openSceneId ? `scene:${openSceneId}` : null
}

/** The view `camera` shows now, as a bookmark. */
export function bookmarkOf(camera: CameraNode): CameraBookmark {
  const p = camera.worldPosition, q = camera.worldQuaternion
  const mark: CameraBookmark = { position: [p[0], p[1], p[2]], quaternion: [q[0], q[1], q[2], q[3]] }
  const cam = camera.camera
  if (cam.type === 'orthographic') mark.ortho = { top: cam.top, bottom: cam.bottom, left: cam.left, right: cam.right }
  return mark
}

/** Keep `camera`'s view under `slot` (1..9) of `scope` (the open scene or template). */
export function storeBookmark(scope: string, slot: number, camera: CameraNode): void {
  const store = load()
  ;(store[scope] ??= {})[String(slot)] = bookmarkOf(camera)
  save(store)
}

/** The view kept under `slot` of `scope`, if any. */
export function bookmarkAt(scope: string, slot: number): CameraBookmark | null {
  return load()[scope]?.[String(slot)] ?? null
}

/** The slots (1..9) of `scope` holding a view, in order. */
export function listBookmarks(scope: string): number[] {
  return Object.keys(load()[scope] ?? {}).map(Number).sort((a, b) => a - b)
}

/** Forget every view kept for `scope`. */
export function clearBookmarks(scope: string): void {
  const store = load()
  if (!store[scope]) return
  delete store[scope]
  save(store)
}

/** How long the camera takes to glide back to a bookmark. */
export const GLIDE_SECONDS = 0.35

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)

/** Keeps a perspective camera's pitch short of straight up or down, where its look-at has no "up". */
const MAX_PITCH = 89.9

/**
 * Turn `camera` to `q` the way its mouse-look expects. A perspective Studio camera holds its turn as Euler angles that
 * its controller adds to (yaw about the world's up, pitch about its own side), so it is set from the direction it
 * faces, as yaw and pitch with no roll. `setQuaternion` would decompose `q` again, and a heading past +/-90 degrees
 * comes out folded into a pitch and roll of 180, which turns every later mouse-look the wrong way. The view is the
 * same: a camera's roll is never drawn (it looks at its forward with the world's up). An orthographic preset pane
 * does not mouse-look and carries its own up, so it takes `q` as it is.
 */
export function turnCamera(camera: CameraNode, q: quat): void {
  if (camera.camera.type === 'orthographic') { camera.setQuaternion(q); return }
  const forward = vec3.transformQuat(vec3.create(), vec3.fromValues(0, 0, 1), q)
  const { yaw, pitch } = aimFromDirection(forward)
  // Straight up or down has no heading of its own: keep the one the camera had.
  const level = Math.hypot(forward[0], forward[2]) > 1e-6
  camera.setRotation([Math.max(-MAX_PITCH, Math.min(MAX_PITCH, pitch)), level ? yaw : camera.rotation[1], 0])
}

/** Where a glide takes the camera: a position, a rotation, and an orthographic camera's extents. */
export interface CameraPose {
  position: ArrayLike<number>
  quaternion: ArrayLike<number>
  ortho?: CameraBookmark['ortho']
}

/**
 * Glide `camera` to `to`: a short eased move, or at once when `animate` is off (Studio's Animations switch). The
 * camera is the Studio's own, under the scene root, so its local transform is its world one. Returns a cancel.
 */
export function glideCamera(camera: CameraNode, to: CameraPose, animate: boolean): () => void {
  // A wheel zoom still easing in would pull against the glide.
  cancelCursorZoom(camera)
  const fromP = vec3.clone(camera.position as vec3)
  const fromQ = quat.clone(camera.quaternion as quat)
  const toP = vec3.fromValues(to.position[0], to.position[1], to.position[2])
  const toQ = quat.normalize(quat.create(), quat.fromValues(to.quaternion[0], to.quaternion[1], to.quaternion[2], to.quaternion[3]))
  const cam = camera.camera
  const fromO = cam.type === 'orthographic' ? { top: cam.top, bottom: cam.bottom, left: cam.left, right: cam.right } : null
  const toO = to.ortho && fromO ? to.ortho : null
  const apply = (t: number) => {
    camera.setPosition(vec3.lerp(vec3.create(), fromP, toP, t))
    turnCamera(camera, quat.slerp(quat.create(), fromQ, toQ, t))
    if (toO && fromO) {
      cam.top = fromO.top + (toO.top - fromO.top) * t
      cam.bottom = fromO.bottom + (toO.bottom - fromO.bottom) * t
      cam.left = fromO.left + (toO.left - fromO.left) * t
      cam.right = fromO.right + (toO.right - fromO.right) * t
    }
  }
  if (!animate) { apply(1); return () => {} }
  let raf = 0
  const start = performance.now()
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / (GLIDE_SECONDS * 1000))
    apply(ease(t))
    if (t < 1) raf = requestAnimationFrame(step)
  }
  raf = requestAnimationFrame(step)
  return () => cancelAnimationFrame(raf)
}

/** Take `camera` to `mark` (see {@link glideCamera}). Returns a cancel. */
export function goToBookmark(camera: CameraNode, mark: CameraBookmark, animate: boolean): () => void {
  return glideCamera(camera, mark, animate)
}

// ---- Saving and recalling, as the keys and the View menu do ---------------------------------------------------

/** The glide under way, which a new one (or a click in the view) cuts short. */
let cancelGlide: (() => void) | null = null

/** Stop a glide under way, if any: the camera stays where it got to. */
export function cancelViewGlide(): void {
  cancelGlide?.()
  cancelGlide = null
}

/** Studio's own camera of the view being edited (the focused pane's), or null (Play, or a scene camera in charge). */
export function editorCameraOf(instance: CleoEngine | null | undefined): CameraNode | null {
  const camera = instance?.scene?.activeCamera
  return camera instanceof CameraNode && camera.isEditorOwned ? camera : null
}

/**
 * Put `camera` where `view` stands, turned the same way, whatever `camera`'s parent is (the Transform card's Move to
 * View). Only the pose: the camera keeps its own lens.
 */
export function placeAtView(camera: CameraNode, view: CameraNode): void {
  camera.setWorldPosition(view.worldPosition)
  camera.setWorldQuaternion(view.worldQuaternion)
}

const motionOn = () => typeof document === 'undefined' || document.documentElement.dataset.cleoMotion !== 'off'

/** Keep the editing camera's view under `slot` of `scope`. False when there is no Studio camera to keep. */
export function saveView(instance: CleoEngine | null | undefined, scope: string | null, slot: number): boolean {
  const camera = editorCameraOf(instance)
  if (!scope || !camera) return false
  storeBookmark(scope, slot, camera)
  toast.info(`View ${slot} kept: press ${slot} to come back to it`)
  return true
}

/** Glide the editing camera to the view kept under `slot` of `scope`. False when there is none. */
export function recallView(instance: CleoEngine | null | undefined, scope: string | null, slot: number): boolean {
  const camera = editorCameraOf(instance)
  if (!scope || !camera) return false
  const mark = bookmarkAt(scope, slot)
  if (!mark) { Logger.info(`No view kept under ${slot}: Ctrl+${slot} keeps one`, 'Studio'); return false }
  cancelViewGlide()
  cancelGlide = goToBookmark(camera, mark, motionOn())
  return true
}

/** Glide the editing camera to `pose` (the axes gizmo's views), cutting short any glide under way. */
export function glideEditorCamera(camera: CameraNode, pose: CameraPose): void {
  cancelViewGlide()
  cancelGlide = glideCamera(camera, pose, motionOn())
}
