import { useEffect, useRef } from 'react'
import { Raycaster, isTextEntryEvent, type InstancedModelNode, type Node } from 'cleo'
import { mat4, vec3 } from 'gl-matrix'
import { viewRectOf } from '@cleo/app-kit/engine/viewRect'
import { useCleoEngine } from '../EngineContext'
import { useHistory } from '../HistoryContext'
import { surfaceHitAlong } from '../viewport/snapping'
import {
  STRIDE, discPoints, indicesWithin, placedRecord, recordMatrix, spacedOut, withAppended, withoutIndices, worldPivots,
} from './instancePlacement'
import { getInstanceTool, setInstanceToolKind, setInstanceToolSettings, subscribeInstanceTool } from './instanceStore'
import { InstanceOverlay, OVERLAY_COLOR } from './instanceOverlay'
import { recordInstanceEdit } from './instanceEdits'
import { isInstancedModel } from './instancedModelOps'

// The Instanced Model's placing tools in the viewport (features/instancedModels/instanceStore.ts says which is on):
//   Place  — a click puts one instance on the surface under the pointer (a mesh or a landscape), its box shown first;
//   Paint  — a drag scatters instances round the pointer, `density` per square metre, none closer than `spacing`;
//   Erase  — a drag takes away the instances whose pivot is inside the brush (Shift while painting erases too).
// Each click or drag is one undo step. While a tool is on the viewport's clicks are its own: the pointer is taken in
// the capture phase, and the drag is announced as a gizmo drag, so the camera and click-selection leave it alone.
// `[` and `]` (or Ctrl+wheel) size the brush; Esc puts the tool down.

interface Props {
  viewportRef: React.RefObject<HTMLDivElement>
  /** The Instanced Model being placed into (the selected node). */
  nodeId: string
}

/**
 * The first surface along a ray (a mesh, a landscape), or the ground plane (y = 0) where it meets nothing, as a drop
 * lands: a scene with no floor yet can still be dressed.
 */
function surfaceOrGround(scene: Parameters<typeof surfaceHitAlong>[0], origin: ArrayLike<number>, dir: ArrayLike<number>,
                         excluded: ReadonlySet<Node>): { point: vec3; normal: vec3 } | null {
  const hit = surfaceHitAlong(scene, origin, dir, excluded)
  if (hit) return hit
  if (!(dir[1] < -1e-6)) return null
  const t = -origin[1] / dir[1]
  if (!(t > 0)) return null
  return { point: vec3.fromValues(origin[0] + dir[0] * t, 0, origin[2] + dir[2] * t), normal: vec3.fromValues(0, 1, 0) }
}

/** How often a Paint or Erase drag may dab, at most: a dab re-buckets the whole set. */
const DAB_MS = 90
/** ... unless the pointer has moved this share of the brush since the last one. */
const DAB_TRAVEL = 0.35

export default function InstanceTool({ viewportRef, nodeId }: Props) {
  const { instance, editorScene, eventEmitter, withoutDirty } = useCleoEngine()
  const history = useHistory()
  // Through refs: these change identity as Studio re-renders (a gizmo drag re-renders it), and the effect below must
  // not be torn down mid-stroke for that, which would end the stroke early and let its release click select.
  const historyRef = useRef(history)
  historyRef.current = history
  const withoutDirtyRef = useRef(withoutDirty)
  withoutDirtyRef.current = withoutDirty
  const emitterRef = useRef(eventEmitter)
  emitterRef.current = eventEmitter

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport || !instance || !editorScene) return
    const scene = editorScene
    const quietly = (fn: () => void) => { withoutDirtyRef.current(() => historyRef.current.silently(fn)) }
    const eventEmitter = { emit: (event: string, ...args: any[]) => emitterRef.current.emit(event as any, ...args) }
    const overlay = new InstanceOverlay(scene, quietly)
    const host = { scene: () => scene, emitter: eventEmitter, history: { push: (e: any) => historyRef.current.push(e), rebaseline: (n: readonly Node[]) => historyRef.current.rebaseline(n) } }
    const nodeNow = (): InstancedModelNode | null => { const n = scene.getNodeById(nodeId); return isInstancedModel(n) ? n : null }
    const excluded = new Set<Node>()

    // The size and turn the next Place will roll, so the box shown is the instance put down.
    let rolls = [Math.random(), Math.random()]
    const rolled = () => { let i = 0; return () => rolls[i++ % rolls.length] }

    const inOverlay = (t: EventTarget | null) => !!(t as HTMLElement | null)?.closest?.('[data-cleo-overlay]')

    const hit = (clientX: number, clientY: number) => {
      const cam = instance.scene?.activeCamera?.camera
      const rect = viewRectOf(instance, viewport)
      if (!cam || !rect || clientX < rect.left || clientX >= rect.right || clientY < rect.top || clientY >= rect.bottom) return null
      const ray = Raycaster.screenToRay(clientX - rect.left, clientY - rect.top, rect.width, rect.height, cam)
      const node = nodeNow()
      excluded.clear()
      if (node) excluded.add(node)
      return surfaceOrGround(scene, ray.origin, ray.direction, excluded)
    }

    /** The box the next Place would put down at `h`, in the world. */
    const showGhost = (node: InstancedModelNode, h: { point: vec3; normal: vec3 }) => {
      const layer = node.foliageLayer
      if (!layer) { overlay.setBoxes('Ghost', [], OVERLAY_COLOR.place); return }
      const rec = placedRecord(node.worldTransform, h.point, h.normal, getInstanceTool().settings, rolled())
      const frame = mat4.multiply(mat4.create(), node.worldTransform, recordMatrix(rec, 0))
      const p = node.prototype?.pivot
      if (p) mat4.translate(frame, frame, [-p[0], -p[1], -p[2]])
      const b = layer.prototypeBounds()
      overlay.setBoxes('Ghost', [{ frame, min: b.min, max: b.max }], OVERLAY_COLOR.place)
    }

    const showCursor = (clientX: number, clientY: number) => {
      const state = getInstanceTool(), node = nodeNow()
      const h = node ? hit(clientX, clientY) : null
      if (!h || !node) { overlay.hide(); return }
      if (state.tool === 'place') { overlay.setRing(null, [0, 1, 0], 1, OVERLAY_COLOR.place); showGhost(node, h) }
      else {
        overlay.setBoxes('Ghost', [], OVERLAY_COLOR.place)
        const erasing = state.tool === 'erase' || shiftRef.shift
        overlay.setRing(h.point, h.normal, state.settings.radius, erasing ? OVERLAY_COLOR.erase : OVERLAY_COLOR.paint)
      }
    }

    // --- the stroke ------------------------------------------------------------------------------------------
    let stroke: { before: Float32Array; label: string } | null = null
    // A Place click, from press to release: announced as a gizmo drag too, so the click that follows the release
    // selects nothing (EngineViewport ignores the click right after one).
    let placing = false
    let last = { t: 0, x: NaN, y: NaN, z: NaN }
    const shiftRef = { shift: false }
    const pointer = { x: 0, y: 0 }

    const dab = (h: { point: vec3; normal: vec3 }, erase: boolean) => {
      const node = nodeNow()
      if (!node) return
      const s = getInstanceTool().settings
      const now = performance.now()
      const travel = Math.hypot(h.point[0] - last.x, h.point[1] - last.y, h.point[2] - last.z)
      if (Number.isFinite(last.x) && now - last.t < DAB_MS && travel < s.radius * DAB_TRAVEL) return
      last = { t: now, x: h.point[0], y: h.point[1], z: h.point[2] }
      const records = node.getRecords()
      const pivots = worldPivots(node.worldTransform, records)
      if (erase) {
        const gone = indicesWithin(pivots, h.point, s.radius)
        if (gone.length) node.setRecords(withoutIndices(records, gone))
        return
      }
      // Each point of the dab dropped onto the surface under it, along the surface's normal at the pointer.
      const down = vec3.negate(vec3.create(), h.normal)
      const landed: { point: vec3; normal: vec3 }[] = []
      for (const c of discPoints(h.point, h.normal, s.radius, s.density)) {
        const from = vec3.scaleAndAdd(vec3.create(), c, h.normal, s.radius)
        const at = surfaceOrGround(scene, from, down, excluded)
        if (at && vec3.distance(at.point, c) <= s.radius * 2) landed.push(at)
      }
      const kept = spacedOut(landed.map(l => l.point), pivots, s.spacing)
      if (!kept.length) return
      const byPoint = new Map(landed.map(l => [l.point, l.normal]))
      const more = new Float32Array(kept.length * STRIDE)
      kept.forEach((p, i) => more.set(placedRecord(node.worldTransform, p, byPoint.get(p) ?? h.normal, s), i * STRIDE))
      node.setRecords(withAppended(records, more))
    }

    const onDown = (e: MouseEvent) => {
      const state = getInstanceTool()
      if (state.tool === 'none' || e.button !== 0 || inOverlay(e.target)) return
      const node = nodeNow()
      const h = node ? hit(e.clientX, e.clientY) : null
      if (!node || !h) return
      e.preventDefault()
      e.stopPropagation()
      if (state.tool === 'place') {
        placing = true
        eventEmitter.emit('GIZMO_DRAG_START', { axis: 'instances', nodeId })
        const before = node.getRecords()
        node.setRecords(withAppended(before, placedRecord(node.worldTransform, h.point, h.normal, state.settings, rolled())))
        rolls = [Math.random(), Math.random()]
        recordInstanceEdit(host, node, before, 'Place instance')
        showCursor(e.clientX, e.clientY)
        return
      }
      const erase = state.tool === 'erase' || e.shiftKey
      stroke = { before: node.getRecords(), label: erase ? 'Erase instances' : 'Paint instances' }
      last = { t: 0, x: NaN, y: NaN, z: NaN }
      // The camera and click-selection stand down for the length of the stroke.
      eventEmitter.emit('GIZMO_DRAG_START', { axis: 'instances', nodeId })
      dab(h, erase)
    }

    const onMove = (e: MouseEvent) => {
      pointer.x = e.clientX; pointer.y = e.clientY; shiftRef.shift = e.shiftKey
      if (!stroke && inOverlay(e.target)) { overlay.hide(); return }
      showCursor(e.clientX, e.clientY)
      if (!stroke) return
      const h = hit(e.clientX, e.clientY)
      if (h) dab(h, getInstanceTool().tool === 'erase' || e.shiftKey)
    }

    const onUp = () => {
      if (placing) { placing = false; eventEmitter.emit('GIZMO_DRAG_END', { axis: null, nodeId: null }) }
      if (!stroke) return
      const s = stroke
      stroke = null
      eventEmitter.emit('GIZMO_DRAG_END', { axis: null, nodeId: null })
      const node = nodeNow()
      if (node) recordInstanceEdit(host, node, s.before, s.label)
    }

    const resize = (up: boolean) => {
      const r = getInstanceTool().settings.radius
      setInstanceToolSettings({ radius: Math.min(100, Math.max(0.25, +(r * (up ? 1.15 : 1 / 1.15)).toFixed(2))) })
      showCursor(pointer.x, pointer.y)
    }
    const onKey = (e: KeyboardEvent) => {
      if (isTextEntryEvent(e) || e.altKey || e.metaKey) return
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); setInstanceToolKind('none'); return }
      if (e.ctrlKey) return // Ctrl+Z and friends are Studio's
      if (e.key === '[' || e.key === ']') { e.preventDefault(); resize(e.key === ']') }
      if (e.key === 'Shift') { shiftRef.shift = true; showCursor(pointer.x, pointer.y) }
    }
    const onKeyUp = (e: KeyboardEvent) => { if (e.key === 'Shift') { shiftRef.shift = false; showCursor(pointer.x, pointer.y) } }
    // Ctrl+wheel sizes the brush; the camera's wheel zoom below never sees it.
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      e.stopPropagation()
      resize(e.deltaY < 0)
    }
    const offStore = subscribeInstanceTool(() => showCursor(pointer.x, pointer.y))

    viewport.addEventListener('mousedown', onDown, true)
    viewport.addEventListener('wheel', onWheel, { capture: true, passive: false })
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('keyup', onKeyUp, true)
    return () => {
      offStore()
      viewport.removeEventListener('mousedown', onDown, true)
      viewport.removeEventListener('wheel', onWheel, { capture: true } as EventListenerOptions)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('keyup', onKeyUp, true)
      // Taken down mid-stroke (the tool or the selection changed with the button held): the stroke still counts.
      onUp()
      overlay.dispose()
    }
  }, [instance, editorScene, viewportRef, nodeId])

  return null
}
