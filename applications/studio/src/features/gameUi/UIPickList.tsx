import { useEffect, useState } from 'react'
import { isUINodeType } from 'cleo'
import { useCleoEngine } from '../EngineContext'
import { UI_ELEMENT_SELECTOR, elementsUnderPoint } from './uiPick'

// A right-click on game UI in UI mode lists every element under the cursor, the topmost first, so one under another
// (a label on a button on a panel) is picked by name instead of by clicking through. Elements locked against picking
// are not listed, as a click would not reach them.

interface Open { x: number; y: number; ids: string[] }

export default function UIPickList({ layerRef, onPick }: {
  layerRef: React.RefObject<HTMLDivElement | null>
  onPick: (id: string) => void
}) {
  const { editorScene } = useCleoEngine()
  const [open, setOpen] = useState<Open | null>(null)

  useEffect(() => {
    const onMenu = (e: MouseEvent) => {
      const layer = layerRef.current
      const target = e.target as Element | null
      if (!layer || !target || !layer.contains(target) || !target.closest?.(UI_ELEMENT_SELECTOR)) return
      e.preventDefault()
      e.stopPropagation()
      const ids = elementsUnderPoint(document.elementsFromPoint(e.clientX, e.clientY))
      const r = layer.getBoundingClientRect()
      setOpen(ids.length ? { x: e.clientX - r.left, y: e.clientY - r.top, ids } : null)
    }
    window.addEventListener('contextmenu', onMenu, true)
    return () => window.removeEventListener('contextmenu', onMenu, true)
  }, [layerRef])

  useEffect(() => {
    if (!open) return
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return
      if (e instanceof PointerEvent && (e.target as Element | null)?.closest?.('[data-ui-pick-list]')) return
      setOpen(null)
    }
    window.addEventListener('pointerdown', close, true)
    window.addEventListener('keydown', close, true)
    return () => { window.removeEventListener('pointerdown', close, true); window.removeEventListener('keydown', close, true) }
  }, [open])

  if (!open || !editorScene) return null
  const nodes = open.ids.map(id => editorScene.getNodeById(id)).filter(n => n && isUINodeType(n.nodeType))
  return (
    <div data-ui-pick-list data-cleo-overlay role='menu'
      className='absolute z-30 min-w-[10rem] max-h-72 overflow-auto rounded-md border border-control bg-surface-raised/95 py-1 text-ui-sm text-fg shadow-lg pointer-events-auto'
      style={{ left: open.x, top: open.y }}>
      <div className='px-2 pb-1 text-ui-xs text-muted'>Under the cursor</div>
      {nodes.map(n => (
        <button key={n!.id} type='button' role='menuitem'
          className='block w-full truncate px-2 py-0.5 text-left hover:bg-control-hover'
          title={`Select ${n!.name}`}
          onClick={() => { onPick(n!.id); setOpen(null) }}>
          {n!.name} <span className='text-ui-xs text-muted'>{n!.nodeType}</span>
        </button>
      ))}
    </div>
  )
}
