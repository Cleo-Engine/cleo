import { useEffect, useRef, useState } from 'react'
import { Node, isTextEntryEvent, markEditorOwned, type InstancedModelNode, type Scene } from 'cleo'
import { mat4 } from 'gl-matrix'
import type { TransformPatch } from '@cleo/app-kit/gizmo/gizmoDrag'
import {
  STRIDE, movedRecords, recordsOf, selectionFrame, uniformFromScales, withAppended, withoutIndices,
} from './instancePlacement'
import { getInstanceTool, setInstanceSelection, subscribeInstanceTool, selectedInstancesOf } from './instanceStore'
import { InstanceOverlay, OVERLAY_COLOR, type OverlayBox } from './instanceOverlay'
import { recordInstanceEdit, type InstanceEditHost } from './instanceEdits'
import { isInstancedModel } from './instancedModelOps'

// The selected instances of an Instanced Model, as the scene's own selection is: a wire box round each, the transform
// gizmo on them (a proxy node of Studio's own the gizmo hangs on, its drags carried onto the instances), and their
// keys — Delete takes them away, Ctrl+D duplicates them, Esc goes back to the whole node. Ctrl as a Move drag begins
// drags copies, as it does for nodes. Each gesture is one undo step. With the node selected and no instance, a box
// round the whole set says what is selected (an Instanced Model has no outline of its own).

/** The proxy's name: `__editor__`, so nothing it does is saved or dirties the tab; no "gizmo" in it, so no ray picks it. */
export const INSTANCE_PROXY_NAME = '__editor__InstanceSelection'

interface Options {
  scene: Scene | null
  /** The node selected in the scene. */
  selectedNode: string | null
  /** Scene or template tab, outside Play. */
  enabled: boolean
  emitter: { on(e: string, fn: (...a: any[]) => void): unknown; off(e: string, fn: (...a: any[]) => void): unknown; emit(e: string, ...a: any[]): unknown }
  /** Runs Studio-view edits so they never mark the tab unsaved nor become undo steps. */
  quietly: (fn: () => void) => void
  history: InstanceEditHost['history']
}

export interface InstanceGizmo {
  /** The proxy's id while the gizmo should hang on the selected instances, else null. */
  proxyId: string | null
  /** Take a gizmo patch aimed at the proxy (true), or leave it to the node gizmo (false). */
  applyPatch(nodeId: string, patch: TransformPatch): boolean
  /** Delete the selected instances (true when there were some). */
  deleteSelected(): boolean
}

export function useInstanceGizmo({ scene, selectedNode, enabled, emitter, quietly, history }: Options): InstanceGizmo {
  const [selection, setSelection] = useState(() => getInstanceTool().selection)
  useEffect(() => subscribeInstanceTool(() => setSelection(getInstanceTool().selection)), [])
  const quietRef = useRef(quietly)
  quietRef.current = quietly
  const historyRef = useRef(history)
  historyRef.current = history

  // Another node selected (or none): the instances selected in the last one are not.
  useEffect(() => {
    const sel = getInstanceTool().selection
    if (sel.nodeId && sel.nodeId !== selectedNode) setInstanceSelection(null, [])
  }, [selectedNode])

  const node = enabled && scene && selectedNode ? scene.getNodeById(selectedNode) : null
  const instanced = isInstancedModel(node) ? node : null
  const active = !!instanced && selection.nodeId === instanced.id && selection.indices.length > 0
  const [proxyId, setProxyId] = useState<string | null>(null)
  const proxyRef = useRef<Node | null>(null)
  /** The gesture in progress: the list before it, the list it moves from, the proxy's frame then. */
  const dragRef = useRef<{ before: Float32Array; base: Float32Array; indices: number[]; frame: mat4; label: string } | null>(null)

  const host = (): InstanceEditHost => ({ scene: () => scene, emitter, history: historyRef.current })
  const nodeNow = (): InstancedModelNode | null => {
    const n = scene && selectedNode ? scene.getNodeById(selectedNode) : null
    return isInstancedModel(n) ? n : null
  }

  // The proxy, while instances are selected.
  useEffect(() => {
    if (!active || !scene) { setProxyId(null); return }
    const proxy = markEditorOwned(new Node(INSTANCE_PROXY_NAME))
    quietRef.current(() => scene.addNode(proxy))
    proxyRef.current = proxy
    setProxyId(proxy.id)
    return () => {
      proxyRef.current = null
      setProxyId(null)
      quietRef.current(() => { try { scene.removeNode(proxy) } catch { /* gone with the scene */ } })
    }
  }, [active, scene])

  // The overlay: boxes round the selected instances, or round the whole set; and the proxy kept on the selection.
  useEffect(() => {
    if (!scene || !enabled) return
    const overlay = new InstanceOverlay(scene, fn => quietRef.current(fn))
    let raf = 0
    let shown = ''
    const frame = mat4.create()
    const tick = () => {
      raf = requestAnimationFrame(tick)
      const n = nodeNow()
      const layer = n?.foliageLayer
      if (!n || !layer || getInstanceTool().tool !== 'none') { if (shown) { overlay.hide(); shown = '' } return }
      const indices = selectedInstancesOf(n.id)
      // Redrawn only when what it shows changed: each box is a node, and moving one is a scene change.
      const key = `${n.id}:${n.instancesVersion}:${n.transformVersion}:${layer.version}:${indices.join(',')}`
        + `:${proxyRef.current?.id ?? ''}:${dragRef.current ? 'drag' : ''}`
      if (key !== shown) shown = key
      else return
      const b = layer.prototypeBounds()
      if (indices.length) {
        const boxes: OverlayBox[] = []
        for (const i of indices.slice(0, 256)) {
          if (!n.instanceWorldMatrix(i, frame)) continue
          boxes.push({ frame: mat4.clone(frame), min: b.min, max: b.max })
        }
        overlay.setBoxes('Selected', boxes, OVERLAY_COLOR.selected)
        overlay.setBoxes('Set', [], OVERLAY_COLOR.set)
      } else {
        overlay.setBoxes('Selected', [], OVERLAY_COLOR.selected)
        const box = n.instanceCount ? n.getBoundingBox() : null
        overlay.setBoxes('Set', box ? [{ frame: mat4.create(), min: box.min, max: box.max }] : [], OVERLAY_COLOR.set)
      }
      // Park the proxy on the selection, except while the gizmo is dragging it (the key above changes with it).
      const proxy = proxyRef.current
      if (proxy && !dragRef.current && indices.length) {
        const f = selectionFrame(n.worldTransform, n.getRecords(), indices)
        quietRef.current(() => {
          proxy.setPosition([f.position[0], f.position[1], f.position[2]])
          proxy.setQuaternion(f.rotation)
          proxy.setScale([1, 1, 1])
          proxy.updateTransforms(null)
        })
      }
    }
    raf = requestAnimationFrame(tick)
    return () => { cancelAnimationFrame(raf); overlay.dispose() }
  }, [scene, enabled, selectedNode])

  // A gizmo drag on the proxy: the list before it, for the undo step; Ctrl as a Move begins drags copies.
  useEffect(() => {
    const onStart = (payload?: { nodeId?: string; duplicate?: boolean; mode?: string }) => {
      const proxy = proxyRef.current, n = nodeNow()
      if (!proxy || !n || payload?.nodeId !== proxy.id) return
      const before = n.getRecords()
      let indices = [...selectedInstancesOf(n.id)]
      let base = before
      if (payload.duplicate) {
        // The copies are what moves; the originals stay where they were.
        base = withAppended(before, recordsOf(before, indices))
        const count = before.length / STRIDE
        indices = indices.map((_, k) => count + k)
        n.setRecords(base)
        setInstanceSelection(n.id, indices)
      }
      proxy.updateTransforms(null)
      dragRef.current = {
        before, base, indices, frame: mat4.clone(proxy.worldTransform),
        label: payload.duplicate ? 'Duplicate instances' : payload.mode === 'rotation' ? 'Rotate instances' : payload.mode === 'scale' ? 'Scale instances' : 'Move instances',
      }
    }
    const onEnd = () => {
      const drag = dragRef.current
      dragRef.current = null
      const n = nodeNow()
      if (drag && n) recordInstanceEdit(host(), n, drag.before, drag.label)
    }
    emitter.on('GIZMO_DRAG_START', onStart)
    emitter.on('GIZMO_DRAG_END', onEnd)
    return () => { emitter.off('GIZMO_DRAG_START', onStart); emitter.off('GIZMO_DRAG_END', onEnd) }
  })

  const applyPatch = (nodeId: string, patch: TransformPatch): boolean => {
    const proxy = proxyRef.current
    if (!proxy || nodeId !== proxy.id) return false
    const n = nodeNow(), drag = dragRef.current
    if (!n || !drag) return true
    // The proxy sits under the scene root, so the patch's parent-local values are world values.
    quietRef.current(() => {
      if (patch.kind === 'position') proxy.setPosition(patch.local)
      else if (patch.kind === 'rotation') proxy.setQuaternion(patch.localQuat)
      else {
        // Instances scale evenly: the handle that moved most says by how much.
        const k = uniformFromScales([1, 1, 1], patch.local)
        proxy.setScale([k, k, k])
      }
      proxy.updateTransforms(null)
    })
    const inv = mat4.invert(mat4.create(), drag.frame)
    if (!inv) return true
    const delta = mat4.multiply(mat4.create(), proxy.worldTransform, inv)
    n.setRecords(movedRecords(drag.base, drag.indices, n.worldTransform, delta))
    return true
  }

  const deleteSelected = (): boolean => {
    const n = nodeNow()
    const indices = n ? selectedInstancesOf(n.id) : []
    if (!n || !indices.length) return false
    const before = n.getRecords()
    n.setRecords(withoutIndices(before, indices))
    setInstanceSelection(null, [])
    recordInstanceEdit(host(), n, before, indices.length === 1 ? 'Delete instance' : 'Delete instances')
    return true
  }

  const duplicateSelected = (): boolean => {
    const n = nodeNow()
    const indices = n ? selectedInstancesOf(n.id) : []
    if (!n || !indices.length) return false
    const before = n.getRecords()
    // In place, as a node's Duplicate is: the copies are selected, ready to be moved off the originals.
    n.setRecords(withAppended(before, recordsOf(before, indices)))
    const count = before.length / STRIDE
    setInstanceSelection(n.id, indices.map((_, k) => count + k))
    recordInstanceEdit(host(), n, before, 'Duplicate instances')
    return true
  }

  // The keys, ahead of the viewport's and the menu bar's while instances are selected.
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      if (isTextEntryEvent(e) || e.altKey || e.metaKey) return
      let done = false
      if ((e.key === 'Delete' || e.key === 'Backspace') && !e.ctrlKey) done = deleteSelected()
      else if (e.key === 'Escape' && !e.ctrlKey) { setInstanceSelection(null, []); done = true }
      else if (e.ctrlKey && (e.key === 'd' || e.key === 'D')) done = duplicateSelected()
      if (done) { e.preventDefault(); e.stopImmediatePropagation() }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  return { proxyId: active ? proxyId : null, applyPatch, deleteSelected }
}
