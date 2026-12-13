import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { GRIPS, resizable, solveUIDrag, type UIDrag } from '../src/features/gameUi/uiDragSolve'

// UI grips used to snap by default, with Alt turning it off: the reverse of the 3D gizmo and every other handle in
// Studio, where Alt snaps. They follow the same key now. And a drag is bracketed for undo by its start and end, so a
// pause in the middle does not split it into two steps.

const src = (path: string) => readFileSync(resolve(__dirname, '..', path), 'utf8')

/** A 100x40 element at (200, 100) inside a 1000x500 parent at the origin, at root scale 1. */
const drag = (grip: UIDrag['grip'] = null): UIDrag => ({
  grip, startX: 0, startY: 0,
  offsetMin: [200, 100], offsetMax: [300, 140], scale: 1,
  guidesX: [0, 500, 1000], guidesY: [0, 250, 500],
  rectX: 200, rectY: 100, rectW: 100, rectH: 40,
})

describe('a UI drag', () => {
  it('resizes an element of a fixed size, never one fitting its content (its grips would change nothing)', () => {
    expect(resizable({ sizing: 'fixed' })).toBe(true)
    expect(resizable({ sizing: 'content' })).toBe(false)
    // UI mode draws grips only on an element they can resize, and a grip press on any other moves it.
    const tools = src('src/features/gameUi/UIEditorTools.tsx')
    expect(tools).toContain('{sized && GRIPS.map(')
    expect(tools).toContain('if (grip && !sized) grip = null;')
  })

  it('moves freely without Alt, even within the snap distance of a guide', () => {
    // Left edge to 497: 3 px from the parent's centre line.
    const r = solveUIDrag(drag(), 297, 0, false)
    expect(r.offsetMin).toEqual([497, 100])
    expect(r.offsetMax).toEqual([597, 140])
  })

  it('snaps an edge to the parent\'s edges and centre while Alt is held', () => {
    const r = solveUIDrag(drag(), 297, 0, true)
    expect(r.offsetMin).toEqual([500, 100])
    expect(r.offsetMax).toEqual([600, 140])
  })

  it('snaps a body drag by whichever edge reaches a guide: here the far one', () => {
    // Right edge to 998, 2 px from the parent's right edge; the left edge, at 898, is near nothing.
    const r = solveUIDrag(drag(), 698, 0, true)
    expect(r.offsetMin).toEqual([900, 100])
    expect(r.offsetMax).toEqual([1000, 140])
  })

  it('snaps a grip\'s own edge, and leaves the others', () => {
    const east = GRIPS.find(g => g.key === 'e')!
    const r = solveUIDrag(drag(east), 197, 0, true)   // right edge 300 + 197 = 497, snaps to 500
    expect(r.offsetMin).toEqual([200, 100])
    expect(r.offsetMax).toEqual([500, 140])
  })

  it('works in reference units under a scaled root', () => {
    const d = { ...drag(), scale: 0.5 }
    const r = solveUIDrag(d, 100, 50, false)          // 100 screen px = 200 reference units
    expect(r.offsetMin).toEqual([400, 200])
  })
})

describe('the undo bracket of a drag', () => {
  it('UI grips send the drag\'s start, and its end on every exit', () => {
    const tools = src('src/features/gameUi/UIEditorTools.tsx')
    expect(tools).toContain("eventEmitter.emit('GIZMO_DRAG_START'")
    expect(tools).toContain("eventEmitter.emit('GIZMO_DRAG_END'")
    expect(tools).toContain('useEffect(() => () => finish(), [finish])')
    expect(tools).toContain('isSnap(e)')
  })

  it('History keeps an edit open from a drag\'s start to its end, not until a pause', () => {
    const history = src('src/features/HistoryContext.tsx')
    expect(history).toContain("eventEmitter.on('GIZMO_DRAG_START', onDragStart)")
    expect(history).toContain('if (!draggingRef.current) timerRef.current = window.setTimeout(closeInteraction, INTERACTION_IDLE_MS)')
  })
})
