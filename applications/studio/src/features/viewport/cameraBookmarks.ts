import { quat, vec3 } from 'gl-matrix'
import type { CameraNode } from 'cleo'
import { LS_KEYS, lsKey } from '../../utils/lsScope'

// Camera bookmarks: Ctrl+1..9 keeps the Studio camera's view under that digit, 1..9 takes the camera back to it. Kept
// per project (localStorage, project-scoped) and per scene or template, so each document has its own nine views.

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

function save(store: Store): void {
  try { localStorage.setItem(lsKey(LS_KEYS.cameraBookmarks), JSON.stringify(store)) } catch { /* no project open, or full */ }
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

/** How long the camera takes to glide back to a bookmark. */
export const GLIDE_SECONDS = 0.35

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)

/**
 * Take `camera` to `mark`: a short eased glide, or at once when `animate` is off (Studio's Animations switch). The
 * camera is the Studio's own, under the scene root, so its local transform is its world one. Returns a cancel.
 */
export function goToBookmark(camera: CameraNode, mark: CameraBookmark, animate: boolean): () => void {
  const fromP = vec3.clone(camera.position as vec3)
  const fromQ = quat.clone(camera.quaternion as quat)
  const toP = vec3.fromValues(...mark.position)
  const toQ = quat.normalize(quat.create(), quat.fromValues(...mark.quaternion))
  const cam = camera.camera
  const fromO = cam.type === 'orthographic' ? { top: cam.top, bottom: cam.bottom, left: cam.left, right: cam.right } : null
  const toO = mark.ortho && fromO ? mark.ortho : null
  const apply = (t: number) => {
    camera.setPosition(vec3.lerp(vec3.create(), fromP, toP, t))
    camera.setQuaternion(quat.slerp(quat.create(), fromQ, toQ, t))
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
