import { useEffect, useRef } from 'react'
import { Vec, uiProjectToScreen, type CleoEngine, type Scene } from 'cleo'
import { fitOverlayToView, viewRectOf } from '@cleo/app-kit/engine/viewRect'

// Each 2D room's name (and zone) at its top-left corner in the 2D view, where a click selects it (Room2DNode.pickBox):
// the map's layout reads at a glance. Placed every frame on pooled elements, like the gizmo readouts; the labels take
// no clicks, so the click reaches the room's pick box beneath.

/** Rooms past which the labels stop: a map of more is read in the Scene panel. */
const MAX_LABELS = 400
/** A room drawn smaller than this on screen, pixels across, goes unlabelled: its name would cover its neighbours. */
const MIN_ROOM_PX = 48

export default function RoomLabels2D({ instance, scene, viewportRef, enabled }: {
  instance: CleoEngine | null
  scene: Scene | null
  viewportRef: React.RefObject<HTMLDivElement>
  enabled: boolean
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const pool = useRef<HTMLDivElement[]>([])

  useEffect(() => {
    const root = rootRef.current
    if (!enabled || !instance || !scene || !root) { if (root) root.style.display = 'none'; return }
    let raf = 0
    const viewProj = Vec.mat4.create()
    const bounds: [number, number, number, number] = [0, 0, 0, 0]
    const tick = () => {
      raf = requestAnimationFrame(tick)
      const cam = instance.scene?.activeCamera?.camera
      const rect = viewRectOf(instance, viewportRef.current)
      if (!cam || !rect) { root.style.display = 'none'; return }
      root.style.display = ''
      fitOverlayToView(root, viewportRef.current, rect)
      Vec.mat4.multiply(viewProj, cam.projectionMatrix, cam.viewMatrix)
      let used = 0
      for (const room of scene.rooms2D) {
        if (used >= MAX_LABELS) break
        if (!room.visible || room.markForRemoval) continue
        room.bounds(bounds)
        const z = room.worldPosition[2]
        const a = uiProjectToScreen(viewProj, [bounds[0], bounds[3], z] as never, rect.width, rect.height)
        const b = uiProjectToScreen(viewProj, [bounds[2], bounds[1], z] as never, rect.width, rect.height)
        if (!a.inFront || Math.abs(b.x - a.x) < MIN_ROOM_PX) continue
        // Off screen: no label (the pool's tail is hidden below).
        if (a.x > rect.width || a.y > rect.height || b.x < 0 || b.y < 0) continue
        const el = labelAt(root, pool.current, used++)
        const text = room.zone ? `${room.name} · ${room.zone}` : room.name
        if (el.textContent !== text) el.textContent = text
        // Pinned inside the corner, and kept on screen while the room's top-left is scrolled off.
        const x = Math.max(4, a.x + 4), y = Math.max(4, a.y + 4)
        el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`
        el.style.maxWidth = `${Math.max(40, b.x - x - 8).toFixed(0)}px`
        el.style.display = ''
      }
      for (let i = used; i < pool.current.length; i++) pool.current[i].style.display = 'none'
    }
    raf = requestAnimationFrame(tick)
    return () => { cancelAnimationFrame(raf); root.style.display = 'none' }
  }, [enabled, instance, scene, viewportRef])

  return <div ref={rootRef} data-cleo-overlay className='pointer-events-none absolute inset-0 z-[5] overflow-hidden' style={{ display: 'none' }} />
}

function labelAt(root: HTMLDivElement, pool: HTMLDivElement[], index: number): HTMLDivElement {
  let el = pool[index]
  if (!el) {
    el = document.createElement('div')
    el.className = 'absolute left-0 top-0 truncate rounded-sm bg-surface/70 px-1 text-ui-xs font-medium select-none'
    el.style.color = '#73e68c'
    root.appendChild(el)
    pool[index] = el
  }
  return el
}
