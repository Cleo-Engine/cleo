import { useEffect, useRef } from 'react'
import { Raycaster } from 'cleo'
import { useContextMenu } from '@cleo/app-kit/ui'
import { viewRectOf } from '@cleo/app-kit/engine/viewRect'
import { useCleoEngine } from '../EngineContext'
import { getClothBrush } from './clothBrushStore'
import { partBoxCandidates, pickPart } from './partPick'
import { boxSelectIds, type ScreenBox } from '../../utils/boxSelect'
import { isCovered, samePart, wholeMeshOf, type PartRef } from './partSelection'
import { getPartState } from './partStore'
import { useModelParts } from './useModelParts'
import NewModelFromPartsDialog from './NewModelFromPartsDialog'

// The model tab's viewport picking PARTS (models/partSelection.ts): a click selects the finest part under the pointer
// -- a material sub-mesh of a mesh drawn in several, else the mesh -- Ctrl toggles it, Shift adds it, a double-click
// takes its whole mesh, and a right-click opens the part menu. The part under the pointer is outlined thin before it
// is clicked. Picking reads each mesh's own triangles, a skinned one's too, through what is hidden.
//
// EngineViewport hands its click and right-click to `handlers` in model mode, after its own checks (an orbit drag, a
// gizmo drag, an overlay), so a click here never fights the camera or the gizmo. Hover and double-click are this
// component's own listeners.

export interface ModelPartViewportHandlers {
  click: (event: MouseEvent) => void
  contextMenu: (event: MouseEvent) => void
  /**
   * Box select (Ctrl+drag): every part the view shows whose middle is inside `box` (view pixels from its top-left),
   * added to the selection. `viewProj` is the camera's projection times its view.
   */
  boxSelect: (viewProj: ArrayLike<number>, width: number, height: number, box: ScreenBox) => void
  /** The viewport's keys on the parts (viewport/useViewportKeys `parts`). */
  keys: ReturnType<typeof useModelParts>['keys']
}

export default function ModelPartsViewport(props: {
  viewportRef: React.RefObject<HTMLDivElement>
  handlers: React.MutableRefObject<ModelPartViewportHandlers | null>
}) {
  const { instance, editorScene, modelSession, eventEmitter } = useCleoEngine()
  const parts = useModelParts()
  const menu = useContextMenu('Part')
  const live = useRef({ parts, instance, editorScene, modelSession })
  live.current = { parts, instance, editorScene, modelSession }

  /** The part under the pointer, or null (nothing, or the pointer is not over the view). */
  const partAt = (event: MouseEvent): PartRef | null => {
    const { instance, editorScene, modelSession, parts } = live.current
    if (!parts.editable || !instance?.scene?.activeCamera || !editorScene || !modelSession) return null
    const rect = viewRectOf(instance, props.viewportRef.current)
    if (!rect) return null
    const ray = Raycaster.screenToRay(event.clientX - rect.left, event.clientY - rect.top, rect.width, rect.height, instance.scene.activeCamera.camera)
    return pickPart(editorScene.getNodeById(modelSession.levelIds[0]), ray)?.part ?? null
  }

  const painting = () => getClothBrush().painting

  props.handlers.current = {
    click: (event) => {
      if (painting()) return
      const p = live.current.parts
      if (!p.editable) return
      const picked = partAt(event)
      const ctrl = event.ctrlKey || event.metaKey
      p.click(picked, ctrl ? 'toggle' : event.shiftKey ? 'add' : 'replace')
    },
    contextMenu: (event) => {
      if (painting()) return
      const p = live.current.parts
      if (!p.editable) return
      const picked = partAt(event)
      // Inside the selection the menu acts on all of it; outside, the part is selected alone first, as a click would.
      if (picked && !isCovered(p.index, getPartState(p.tabId).sel, picked)) p.click(picked, 'replace')
      menu.open(event, p.menuEntries())
    },
    boxSelect: (viewProj, width, height, box) => {
      const { parts: p, editorScene } = live.current
      if (!p.editable || !editorScene || painting()) return
      const candidates = partBoxCandidates(editorScene, p.index)
      const hits = new Set(boxSelectIds(viewProj, width, height, box, candidates))
      p.addMany(candidates.filter(c => hits.has(c.id)).map(c => c.part))
    },
    keys: parts.keys,
  }
  useEffect(() => () => { props.handlers.current = null }, [props.handlers])

  useEffect(() => {
    const viewport = props.viewportRef.current
    if (!viewport) return
    let frame = 0
    let last: MouseEvent | null = null
    let gizmoDragging = false
    // The hover this view set last. Leaving the view clears only that: React fires the Parts panel's row enter
    // (from the browser's mouseout) BEFORE the view's own mouseleave, and must keep the row's hover.
    let mine: PartRef | null = null
    const setHover = (part: PartRef | null) => { mine = part; live.current.parts.hover(part) }
    const overOverlay = (t: EventTarget | null) => !!(t as HTMLElement | null)?.closest?.('[data-cleo-overlay]')

    const hoverNow = () => {
      frame = 0
      const e = last
      const p = live.current.parts
      if (!e || !p.editable) return
      // Not while the camera turns, a gizmo moves or the cloth brush paints: the outline would chase the pointer.
      if (e.buttons || gizmoDragging || painting() || overOverlay(e.target)) { setHover(null); return }
      setHover(partAt(e))
    }
    const onMove = (e: MouseEvent) => {
      last = e
      if (!frame) frame = requestAnimationFrame(hoverNow)
    }
    const onLeave = () => {
      last = null
      if (frame) { cancelAnimationFrame(frame); frame = 0 }
      const p = live.current.parts
      if (samePart(getPartState(p.tabId).hover, mine)) p.hover(null)
      mine = null
    }
    const onDouble = (e: MouseEvent) => {
      const p = live.current.parts
      if (!p.editable || painting() || overOverlay(e.target) || e.ctrlKey || e.metaKey || e.shiftKey) return
      const picked = partAt(e)
      if (picked?.submesh !== undefined) p.select({ parts: [wholeMeshOf(picked)], primary: wholeMeshOf(picked) }, wholeMeshOf(picked))
    }
    const onDragStart = () => { gizmoDragging = true; setHover(null) }
    const onDragEnd = () => { gizmoDragging = false }

    viewport.addEventListener('mousemove', onMove)
    viewport.addEventListener('mouseleave', onLeave)
    viewport.addEventListener('dblclick', onDouble)
    eventEmitter.on('GIZMO_DRAG_START', onDragStart)
    eventEmitter.on('GIZMO_DRAG_END', onDragEnd)
    return () => {
      viewport.removeEventListener('mousemove', onMove)
      viewport.removeEventListener('mouseleave', onLeave)
      viewport.removeEventListener('dblclick', onDouble)
      eventEmitter.off('GIZMO_DRAG_START', onDragStart)
      eventEmitter.off('GIZMO_DRAG_END', onDragEnd)
      if (frame) cancelAnimationFrame(frame)
      live.current.parts.hover(null)
    }
  }, [props.viewportRef, eventEmitter])

  return <>
    {menu.element}
    <NewModelFromPartsDialog />
  </>
}
