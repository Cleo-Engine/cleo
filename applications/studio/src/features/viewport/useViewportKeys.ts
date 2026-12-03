import { useEffect, useRef } from 'react'
import { vec3 } from 'gl-matrix'
import { CameraNode, Logger, isTextEntryEvent, type CleoEngine, type Node, type Scene } from 'cleo'
import { toast } from '@cleo/app-kit/feedback/toastStore'
import { useHistory } from '../HistoryContext'
import { actionTargets, selectSet } from '../sceneInspector/panelSelection'
import { COLLISION_SHAPE_DELETE, selectedCollisionShape } from '../gizmo/collisionSelection'
import { localTrsOf, pushTransformStep, setWorldPose, worldPoseOf } from '../../utils/multiTransform'
import { planDrop } from './dropToGround'
import { bookmarkAt, goToBookmark, storeBookmark } from './cameraBookmarks'
import { endIsolation, isIsolated, isolate } from './isolation'
import { matchesKey } from '../keymap/studioKeymap'

// The viewport's own keys, for the scene and template tabs outside Play. They act "in the viewport": while the pointer
// is over it or the last click was in it, and nothing else has the keyboard (a field, the code editor, the Scene
// panel's tree, a menu):
//
// | Delete            | Delete the selection (or, while a collision shape is picked, that shape) |
// | Esc               | Deselect everything |
// | H / Alt+H         | Hide the selection (show it when it is all hidden) / show again what H hid since the scene opened |
// | Shift+H           | Isolate the selection (only it is drawn), or end isolation |
// | End               | Drop the selection onto what is below it |
// | Ctrl+1..9 / 1..9  | Keep the camera's view under that digit / take the camera back to it |
//
// All but the digits are Options ▸ Studio ▸ Keyboard's (keymap/studioKeymap.ts): these are their defaults.
//
// Ctrl+A (select all) and the Ctrl+D / C / X / V / G edits are the node actions' own (useSceneNodeActions), which the
// menu bar listens for; F (frame the selection) is useFrameSelected's.

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

/** What H hid, per scene or template, so Alt+H shows exactly that again (never a node hidden on purpose before). */
const hiddenByKey = new Map<string, Set<string>>()

interface Actions {
  remove: (nodes: Node[]) => void
  setVisible: (nodes: readonly Node[], visible: boolean) => void
  movable: (node: Node) => boolean
}

interface Options {
  instance: CleoEngine | null
  /** Runs Studio-view edits that must neither mark the tab unsaved nor be undone (isolation's hiding). */
  quietly: (fn: () => void) => void
  scene: Scene | null
  emitter: { on(e: string, fn: (...a: any[]) => void): unknown; off(e: string, fn: (...a: any[]) => void): unknown; emit(e: string, ...a: any[]): unknown }
  enabled: boolean
  viewportRef: React.RefObject<HTMLDivElement>
  selectedNode: string | null
  /** The open document (scene or template), for the camera bookmarks and H's memory. */
  scopeKey: string | null
  actions: Actions
}

export function useViewportKeys(opts: Options): void {
  const history = useHistory()
  const live = useRef({ ...opts, history })
  live.current = { ...opts, history }

  useEffect(() => {
    let over = false
    let lastDownInViewport = false
    let buttons = 0
    let dragging = false
    let cancelGlide: (() => void) | null = null

    const viewport = () => live.current.viewportRef.current
    const onEnter = () => { over = true }
    const onLeave = () => { over = false }
    const onDown = (e: MouseEvent) => {
      buttons = e.buttons
      const v = viewport()
      lastDownInViewport = !!v && v.contains(e.target as globalThis.Node)
      // A press in the view stops a glide toward a bookmark: the user has taken the camera.
      if (lastDownInViewport && cancelGlide) { cancelGlide(); cancelGlide = null }
    }
    const onUp = (e: MouseEvent) => { buttons = e.buttons }
    const onBlur = () => { buttons = 0 }
    const onDragStart = () => { dragging = true }
    const onDragEnd = () => { dragging = false }

    const nodesOfSelection = (): Node[] => {
      const { scene, selectedNode } = live.current
      return actionTargets(selectedNode).map(id => scene?.getNodeById(id)).filter((n): n is Node => !!n && n !== scene?.root)
    }

    const deleteSelection = () => {
      const { selectedNode, emitter, actions } = live.current
      const shape = selectedCollisionShape()
      if (shape && shape.nodeId === selectedNode) { emitter.emit(COLLISION_SHAPE_DELETE, shape); return }
      const nodes = nodesOfSelection()
      if (!nodes.length) return
      actions.remove(nodes)
      emitter.emit('SELECT_NODE', null)
    }

    const toggleHidden = () => {
      const { actions, scopeKey } = live.current
      const nodes = nodesOfSelection()
      if (!nodes.length) return
      const show = nodes.every(n => !n.authoredVisible)
      actions.setVisible(nodes, show)
      if (!scopeKey) return
      const hidden = hiddenByKey.get(scopeKey) ?? new Set<string>()
      for (const n of nodes) { if (show) hidden.delete(n.id); else hidden.add(n.id) }
      hiddenByKey.set(scopeKey, hidden)
    }

    const showHidden = () => {
      const { actions, scopeKey, scene } = live.current
      const hidden = scopeKey ? hiddenByKey.get(scopeKey) : null
      if (!hidden?.size || !scene) return
      const nodes = [...hidden].map(id => scene.getNodeById(id)).filter((n): n is Node => !!n && !n.authoredVisible)
      hidden.clear()
      if (nodes.length) actions.setVisible(nodes, true)
    }

    const toggleIsolation = () => {
      const { scene, quietly, history } = live.current
      if (!scene) return
      const silent = (fn: () => void) => quietly(() => history.silently(fn))
      if (isIsolated(scene)) { endIsolation(silent); return }
      const nodes = nodesOfSelection()
      if (nodes.length) isolate(scene, nodes, silent)
    }

    const dropSelection = () => {
      const { scene, actions, history } = live.current
      if (!scene) return
      const nodes = nodesOfSelection().filter(actions.movable)
      if (!nodes.length) return
      scene.root.updateTransforms(null)
      const plan = planDrop(scene, nodes)
      if (!plan.length) { toast.info('Nothing below to drop onto'); return }
      const before = plan.map(p => localTrsOf(p.node))
      history.silently(() => {
        for (const { node, dy } of plan) {
          const pose = worldPoseOf(node)
          setWorldPose(node, { position: vec3.add(vec3.create(), pose.position, [0, dy, 0]), quaternion: pose.quaternion })
        }
      })
      const label = plan.length === 1 ? `Drop ${plan[0].node.name}` : `Drop ${plan.length} nodes`
      pushTransformStep(history, scene, label, plan.map((p, i) => ({ node: p.node, before: before[i], after: localTrsOf(p.node) })))
      history.rebaseline(plan.map(p => p.node))
    }

    const bookmark = (slot: number, store: boolean) => {
      const { instance, scopeKey } = live.current
      const camera = instance?.scene?.activeCamera
      if (!scopeKey || !(camera instanceof CameraNode) || !camera.isEditorOwned) return
      if (store) {
        storeBookmark(scopeKey, slot, camera)
        toast.info(`View ${slot} kept: press ${slot} to come back to it`)
        return
      }
      const mark = bookmarkAt(scopeKey, slot)
      if (!mark) { Logger.info(`No view kept under ${slot}: Ctrl+${slot} keeps one`, 'Studio'); return }
      cancelGlide?.()
      cancelGlide = goToBookmark(camera, mark, document.documentElement.dataset.cleoMotion !== 'off')
    }

    const onKey = (e: KeyboardEvent) => {
      if (!live.current.enabled || e.repeat || isTextEntryEvent(e)) return
      const v = viewport()
      const active = document.activeElement
      // A click in the view leaves the keyboard with the dock panel's own focusable wrapper round it (dockview's
      // render overlay), which holds the viewport: that counts as the viewport too.
      const free = !active || active === document.body || (!!v && (v.contains(active) || active.contains(v)))
      if (!free || !(over || lastDownInViewport) || buttons) return
      // A menu has the keys while it is open (Escape closes it, never the selection).
      if (document.querySelector('[role="menu"]')) return
      const ctrl = e.ctrlKey || e.metaKey
      const plain = !ctrl && !e.altKey && !e.shiftKey

      if (matchesKey(e, 'delete') || (IS_MAC && e.key === 'Backspace' && plain)) {
        // After every other listener: a water point's Delete, for one, deletes the point and prevents the default.
        window.setTimeout(() => { if (!e.defaultPrevented) deleteSelection() }, 0)
        return
      }
      if (matchesKey(e, 'deselect')) {
        if (dragging || selectedCollisionShape()) return
        if (actionTargets(live.current.selectedNode).length) selectSet(live.current.emitter, [], null)
        return
      }
      if (matchesKey(e, 'hide')) { e.preventDefault(); toggleHidden(); return }
      if (matchesKey(e, 'showHidden')) { e.preventDefault(); showHidden(); return }
      if (matchesKey(e, 'isolate')) { e.preventDefault(); toggleIsolation(); return }
      if (matchesKey(e, 'drop')) {
        e.preventDefault()
        dropSelection()
        return
      }
      const digit = /^Digit([1-9])$/.exec(e.code)
      if (digit && !e.altKey && !e.shiftKey) {
        e.preventDefault()
        bookmark(Number(digit[1]), ctrl)
      }
    }

    const v = viewport()
    // mousemove as well as mouseenter: a pointer already over the view when this mounts never enters it.
    v?.addEventListener('mouseenter', onEnter)
    v?.addEventListener('mousemove', onEnter)
    v?.addEventListener('mouseleave', onLeave)
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('mouseup', onUp, true)
    window.addEventListener('blur', onBlur)
    window.addEventListener('keydown', onKey, true)
    const emitter = live.current.emitter
    emitter.on('GIZMO_DRAG_START', onDragStart)
    emitter.on('GIZMO_DRAG_END', onDragEnd)
    return () => {
      v?.removeEventListener('mouseenter', onEnter)
      v?.removeEventListener('mousemove', onEnter)
      v?.removeEventListener('mouseleave', onLeave)
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('mouseup', onUp, true)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('keydown', onKey, true)
      emitter.off('GIZMO_DRAG_START', onDragStart)
      emitter.off('GIZMO_DRAG_END', onDragEnd)
      cancelGlide?.()
    }
  }, [opts.emitter, opts.viewportRef])
}
