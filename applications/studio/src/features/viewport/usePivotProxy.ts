import { useEffect, useRef, useState } from 'react'
import { quat, vec3 } from 'gl-matrix'
import { Node, markEditorOwned, type Scene } from 'cleo'
import { actionTargets, subscribePanelSelection } from '../sceneInspector/panelSelection'
import { selectionBounds } from './frameNode'

// The gizmo's pivot at the middle of the selection (the pivot switch beside the gizmo modes): a node of Studio's own,
// kept at the centre of the selected nodes' bounds and turned like the node clicked last, which the gizmo hangs on
// instead of that node. Dragging it carries the whole selection (useGroupTransform), so a rotation turns everything
// about the middle and a scale grows it from there. Never saved, never an undo step: an editor-owned node.

export const PIVOT_PROXY_NAME = '__editor__SelectionPivot'

/** Whether `node` is the selection-pivot node. */
export const isPivotProxy = (node: Node | null | undefined): boolean => !!node && node.name === PIVOT_PROXY_NAME

interface Options {
  scene: Scene | null
  /** Pivot at the middle, in a scene or template tab, outside Play. Whether several nodes are selected is read here. */
  wanted: boolean
  selectedNode: string | null
  emitter: { on(e: string, fn: (...a: any[]) => void): unknown; off(e: string, fn: (...a: any[]) => void): unknown }
  /** Runs Studio-view edits so they never mark the tab unsaved. */
  quietly: (fn: () => void) => void
}

/** The pivot node's id while the gizmo should hang on it (pivot at the middle, two nodes or more), else null. */
export function usePivotProxy({ scene, wanted, selectedNode, emitter, quietly }: Options): string | null {
  const [count, setCount] = useState(() => actionTargets(selectedNode).length)
  useEffect(() => subscribePanelSelection(() => setCount(actionTargets(selectedNode).length)), [selectedNode])
  useEffect(() => { setCount(actionTargets(selectedNode).length) }, [selectedNode])

  const active = wanted && !!scene && count >= 2
  const [proxyId, setProxyId] = useState<string | null>(null)
  // Through a ref: the caller's `quietly` changes with every undo step, which must not rebuild the pivot.
  const quietRef = useRef(quietly)
  quietRef.current = quietly
  // Read by the placing loop: a new primary re-turns the pivot without rebuilding it (a drag may be holding it).
  const selectedRef = useRef(selectedNode)
  selectedRef.current = selectedNode

  useEffect(() => {
    if (!active || !scene) { setProxyId(null); return }
    const quietly = (fn: () => void) => quietRef.current(fn)
    const proxy = new Node(PIVOT_PROXY_NAME)
    markEditorOwned(proxy)
    quietly(() => scene.root.addChild(proxy))
    let dragging = false
    const onStart = () => { dragging = true }
    const onEnd = () => { dragging = false }
    emitter.on('GIZMO_DRAG_START', onStart)
    emitter.on('GIZMO_DRAG_END', onEnd)

    // Re-placed every frame it is not being dragged: the selection moves, grows, turns.
    let raf = 0
    const place = () => {
      raf = requestAnimationFrame(place)
      if (dragging || !proxy.parent) return
      const selectedNode = selectedRef.current
      const ids = actionTargets(selectedNode)
      const nodes = ids.map(id => scene.getNodeById(id)).filter((n): n is Node => !!n)
      const b = selectionBounds(nodes)
      if (!b) return
      const primary = selectedNode ? scene.getNodeById(selectedNode) : null
      const q = primary ? quat.clone(primary.worldQuaternion as quat) : quat.create()
      const same = (a: ArrayLike<number>, c: ArrayLike<number>) => Array.from(a).every((v, i) => Math.abs(v - c[i]) < 1e-6)
      quietly(() => {
        if (!same(proxy.position, b.center)) proxy.setPosition(vec3.fromValues(b.center[0], b.center[1], b.center[2]))
        if (!same(proxy.quaternion, q)) proxy.setQuaternion(q)
        if (!same(proxy.scale, [1, 1, 1])) proxy.setScale(vec3.fromValues(1, 1, 1))
        proxy.updateTransforms(null)
      })
    }
    place()
    setProxyId(proxy.id)
    return () => {
      cancelAnimationFrame(raf)
      emitter.off('GIZMO_DRAG_START', onStart)
      emitter.off('GIZMO_DRAG_END', onEnd)
      quietly(() => { if (proxy.parent) proxy.parent.removeChild(proxy) })
      setProxyId(null)
    }
  }, [active, scene, emitter])

  return active ? proxyId : null
}
