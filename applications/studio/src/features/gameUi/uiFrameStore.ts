import { useSyncExternalStore } from 'react'
import { FIT_VIEW, clampFrameZoom, type FrameView } from './uiFrame'

// The device frame's zoom and pan for this session: shared by the frame itself (UIEditorLayer), its toolbar, and the
// grips, which turn a pointer's screen pixels into the frame's UI pixels. Not saved: a reload fits the frame again.

let view: FrameView = FIT_VIEW
const listeners = new Set<() => void>()

function emit(): void { listeners.forEach(l => l()) }

export const uiFrameStore = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  getSnapshot(): FrameView { return view },
  set(next: FrameView): void {
    const v = { zoom: clampFrameZoom(next.zoom), panX: next.panX, panY: next.panY }
    if (v.zoom === view.zoom && v.panX === view.panX && v.panY === view.panY) return
    view = v
    emit()
  },
  /** Back to the frame fitted in the panel. */
  fit(): void { uiFrameStore.set(FIT_VIEW) },
}

export function useUIFrameView(): FrameView {
  return useSyncExternalStore(uiFrameStore.subscribe, uiFrameStore.getSnapshot)
}

/** Panel pixels per UI pixel of the frame as last drawn: 1 with no frame. Read by the grips, outside React's render. */
let drawnScale = 1
export function setDrawnFrameScale(scale: number): void { drawnScale = scale > 0 ? scale : 1 }
export function drawnFrameScale(): number { return drawnScale }
