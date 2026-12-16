import { useEffect, useRef } from 'react'
import { vec3 } from 'gl-matrix'
import { CameraNode, isTextEntryEvent, type CleoEngine, type Node, type Scene } from 'cleo'
import { toast } from '@cleo/app-kit/feedback/toastStore'
import { setPixelZoom, stepOrthoZoom } from '@cleo/app-kit/engine/viewCamera'
import { frameAll } from './frameNode'
import { view2DContext } from './view2D'
import { useHistory } from '../HistoryContext'
import { actionTargets, selectSet } from '../sceneInspector/panelSelection'
import { COLLISION_SHAPE_DELETE, selectedCollisionShape } from '../gizmo/collisionSelection'
import { getInstanceTool } from '../instancedModels/instanceStore'
import { localTrsOf, pushTransformStep, setWorldPose, worldPoseOf, type LocalTrs } from '../../utils/multiTransform'
import { nudge2D, type Snap2D } from './snap2D'
import { planDrop } from './dropToGround'
import { cancelViewGlide, recallView, saveView } from './cameraBookmarks'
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
// | Home              | Frame everything in the scene |
// | = / - / Alt+0     | In an orthographic view (2D, a Top/Front pane): zoom in / out at the cursor / art pixels 1:1 |
// | Ctrl+1..9 / 1..9  | Keep the camera's view under that digit / take the camera back to it |
// | Arrows / Shift    | In the 2D view: nudge the selection one art pixel / one cell (a held key is one undo step) |
//
// In UI mode (`ui`) the arrows nudge the selected UI elements one reference pixel (Shift: ten), and H / Alt+H hide and
// show them in the editor only, keeping the visibility the application shows.
//
// In a model tab (`parts`) the keys act on the selected PARTS of the model (models/useModelParts): Delete takes them out
// of it, Esc deselects them, H / Alt+H / Shift+H hide, show and isolate them, and Ctrl+A selects every part.
//
// All but the digits and the arrows are Options ▸ Studio ▸ Keyboard's (keymap/studioKeymap.ts): these are their defaults.
//
// Ctrl+A (select all) and the Ctrl+D / C / X / V / G edits are the node actions' own (useSceneNodeActions), which the
// menu bar listens for; F (frame the selection) is useFrameSelected's.

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

/** The camera the view is edited through (a split viewport's focused pane's): a Studio camera, never the application's. */
function editingCamera(instance: CleoEngine | null): CameraNode | null {
  const camera = instance?.scene?.activeCamera
  return camera instanceof CameraNode && camera.isEditorOwned ? camera : null
}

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
  /**
   * The scene's art pixels per unit, for the 2D zoom keys (read when one is pressed): 1:1 shows one on a screen pixel,
   * and with `steps` (a pixel-art project) Zoom In/Out step between whole-pixel zooms rather than smoothly.
   */
  pixelZoom?: () => { ppu: number; steps: boolean }
  /**
   * The 2D view's snap for the arrow-key nudge, given what moves (viewport/snap2D.ts): its art pixel and cells. Null
   * outside the 2D view, where the arrows are left alone.
   */
  nudgeSnap?: (moving: Node[]) => Snap2D | null
  /** UI mode's own arrows and H (gameUi/uiArrange.ts, uiAuthoring.ts). Each returns whether it handled the key. */
  ui?: {
    nudge: (dir: [number, number], big: boolean) => boolean
    endNudge: () => void
    hide: () => boolean
    showHidden: () => boolean
  }
  /** A model tab's parts (models/useModelParts keys). Each returns whether it handled the key. */
  parts?: {
    remove: () => boolean
    deselect: () => boolean
    hide: () => boolean
    showHidden: () => boolean
    isolate: () => boolean
    selectAll: () => boolean
  }
}

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }

function isUnder(node: Node, ancestor: Node): boolean {
  for (let n = node.parent; n; n = n.parent) if (n === ancestor) return true
  return false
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

    const viewport = () => live.current.viewportRef.current
    const onEnter = () => { over = true }
    const onLeave = () => { over = false }
    const onDown = (e: MouseEvent) => {
      endNudge()
      live.current.ui?.endNudge()
      buttons = e.buttons
      const v = viewport()
      // The UI drawn over the view (UI mode's elements, its grips) is the view too, though it is not inside it.
      lastDownInViewport = !!v && (v.contains(e.target as globalThis.Node) || !!(e.target as Element | null)?.closest?.('[data-ui-editor-layer]'))
      // A press in the view stops a glide toward a bookmark: the user has taken the camera.
      if (lastDownInViewport) cancelViewGlide()
    }
    const onUp = (e: MouseEvent) => { buttons = e.buttons }
    const onBlur = () => { buttons = 0; endNudge(); live.current.ui?.endNudge() }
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

    // Frame All (Home): the whole scene, keeping the way the camera looks.
    const frameEverything = () => {
      const { instance, scene } = live.current
      const camera = editingCamera(instance)
      if (!camera || !scene) return
      scene.root.updateTransforms(null)
      if (!frameAll(camera, scene.root)) toast.info('Nothing to frame')
    }

    // = / - / Alt+0 in an orthographic view (2D, or a Top/Front pane): zoom one step about the cursor, or show the
    // art at one screen pixel per art pixel.
    const zoomKey = (what: 'in' | 'out' | 'actual') => {
      const { instance, pixelZoom } = live.current
      const camera = editingCamera(instance)
      if (!instance || !camera || camera.camera.type !== 'orthographic') return false
      const { heightPx, cursor } = view2DContext(instance, 0)
      const art = pixelZoom?.() ?? { ppu: 0, steps: false }
      if (what === 'actual') {
        if (!(art.ppu > 0)) return false
        setPixelZoom(camera, 1, heightPx, art.ppu, cursor)
      } else stepOrthoZoom(camera, what === 'in' ? 1 : -1, heightPx, art.steps ? art.ppu : 0, cursor)
      return true
    }

    // Arrows in the 2D view: the selection one art pixel along (Shift: one cell), onto the grid. Presses and repeats
    // until every arrow is up make one undo step.
    let nudge: { nodes: Node[]; before: LocalTrs[]; snap: Snap2D; keys: Set<string> } | null = null
    const endNudge = () => {
      const n = nudge
      nudge = null
      if (!n) return
      const { scene, history } = live.current
      const label = n.nodes.length === 1 ? `Nudge ${n.nodes[0].name}` : `Nudge ${n.nodes.length} nodes`
      pushTransformStep(history, scene, label, n.nodes.map((node, i) => ({ node, before: n.before[i], after: localTrsOf(node) })))
      history.rebaseline(n.nodes)
    }
    const nudgeBy = (e: KeyboardEvent, dir: [number, number]): boolean => {
      const { scene, actions, history, nudgeSnap } = live.current
      if (!scene || !nudgeSnap) return false
      if (!nudge) {
        const picked = nodesOfSelection().filter(actions.movable)
        // A node under another selected one moves with it.
        const nodes = picked.filter(n => !picked.some(o => o !== n && isUnder(n, o)))
        const snap = nodes.length ? nudgeSnap(nodes) : null
        if (!snap) return false
        nudge = { nodes, before: nodes.map(localTrsOf), snap, keys: new Set() }
      }
      const n = nudge
      n.keys.add(e.code)
      scene.root.updateTransforms(null)
      history.silently(() => {
        for (const node of n.nodes) {
          const pose = worldPoseOf(node)
          const [x, y] = nudge2D([pose.position[0], pose.position[1]], dir, n.snap, e.shiftKey)
          setWorldPose(node, { position: vec3.fromValues(x, y, pose.position[2]), quaternion: pose.quaternion })
          scene.root.updateTransforms(null)
        }
      })
      return true
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (ARROWS[e.code]) live.current.ui?.endNudge()
      if (!nudge?.keys.has(e.code)) return
      nudge.keys.delete(e.code)
      if (!nudge.keys.size) endNudge()
    }

    // The same as View ▸ Saved Views (cameraBookmarks.ts).
    const bookmark = (slot: number, store: boolean) => {
      const { instance, scopeKey } = live.current
      if (store) saveView(instance, scopeKey, slot)
      else recallView(instance, scopeKey, slot)
    }

    const onKey = (e: KeyboardEvent) => {
      const arrow = ARROWS[e.code]
      if (!live.current.enabled || (e.repeat && !arrow) || isTextEntryEvent(e)) return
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
      if (arrow) {
        if (ctrl || e.altKey) return
        if (live.current.ui ? live.current.ui.nudge(arrow, e.shiftKey) : nudgeBy(e, arrow)) e.preventDefault()
        return
      }
      if (nudge) endNudge()

      // A model tab's parts: before the node keys, which would act on the model's nodes.
      const parts = live.current.parts
      if (parts) {
        if (matchesKey(e, 'selectAll')) { if (parts.selectAll()) e.preventDefault(); return }
        if (matchesKey(e, 'delete') || (IS_MAC && e.key === 'Backspace' && plain)) {
          window.setTimeout(() => { if (!e.defaultPrevented) parts.remove() }, 0)
          return
        }
        // Not prevented: the cloth brush's Esc (stop painting) hears it too.
        if (matchesKey(e, 'deselect')) { if (!dragging) parts.deselect(); return }
        if (matchesKey(e, 'hide')) { e.preventDefault(); parts.hide(); return }
        if (matchesKey(e, 'showHidden')) { e.preventDefault(); parts.showHidden(); return }
        if (matchesKey(e, 'isolate')) { e.preventDefault(); parts.isolate(); return }
        if (matchesKey(e, 'drop')) return
      }

      if (matchesKey(e, 'delete') || (IS_MAC && e.key === 'Backspace' && plain)) {
        // After every other listener: a water point's Delete, for one, deletes the point and prevents the default.
        window.setTimeout(() => { if (!e.defaultPrevented) deleteSelection() }, 0)
        return
      }
      if (matchesKey(e, 'deselect')) {
        // An Instanced Model's tool or selected instances have Esc first (they put the tool down, let the instances go).
        const instances = getInstanceTool()
        if (dragging || selectedCollisionShape() || instances.tool !== 'none' || instances.selection.indices.length) return
        if (actionTargets(live.current.selectedNode).length) selectSet(live.current.emitter, [], null)
        return
      }
      if (matchesKey(e, 'hide')) { e.preventDefault(); if (!live.current.ui?.hide()) toggleHidden(); return }
      if (matchesKey(e, 'showHidden')) { e.preventDefault(); if (!live.current.ui?.showHidden()) showHidden(); return }
      if (matchesKey(e, 'isolate')) { e.preventDefault(); toggleIsolation(); return }
      if (matchesKey(e, 'drop')) {
        e.preventDefault()
        dropSelection()
        return
      }
      if (matchesKey(e, 'frameAll')) { e.preventDefault(); frameEverything(); return }
      const zoom = matchesKey(e, 'zoomIn') ? 'in' : matchesKey(e, 'zoomOut') ? 'out' : matchesKey(e, 'zoomActualPixels') ? 'actual' : null
      if (zoom) {
        if (zoomKey(zoom)) e.preventDefault()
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
    window.addEventListener('keyup', onKeyUp, true)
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
      window.removeEventListener('keyup', onKeyUp, true)
      endNudge()
      emitter.off('GIZMO_DRAG_START', onDragStart)
      emitter.off('GIZMO_DRAG_END', onDragEnd)
      cancelViewGlide()
    }
  }, [opts.emitter, opts.viewportRef])
}
