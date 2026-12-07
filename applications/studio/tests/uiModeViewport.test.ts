import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { GIZMO_HIDDEN_MODES, viewportClickAction } from '../src/features/viewport/viewportClick'
import { DRAG_OVER_EVENTS, DRAG_PASS_THROUGH_CSS, nextDragOver } from '../src/features/gameUi/uiEditorDrag'

// UI mode used to cover the viewport with its overlay: every drop was refused, the mouse could not move the camera,
// and the 3D gizmo's buttons and keys stayed live with nothing to act on. Empty space now reaches the viewport.

const src = (path: string) => readFileSync(resolve(__dirname, '..', path), 'utf8')

describe('a click on the viewport, by mode', () => {
  it('clears the selection in UI mode (the elements take their own clicks), picks in the scene, does nothing while painting', () => {
    expect(viewportClickAction('ui')).toBe('deselect')
    expect(viewportClickAction('scene')).toBe('pick')
    expect(viewportClickAction('template')).toBe('pick')
    for (const mode of ['landscape', 'tilemap', 'options', 'material', 'animation', 'particleSystem'] as const)
      expect(viewportClickAction(mode)).toBe('none')
  })

  it('hides the gizmo toolbar and its keys in UI mode, as in the brush and preview modes', () => {
    expect(GIZMO_HIDDEN_MODES).toContain('ui')
    expect(GIZMO_HIDDEN_MODES).toContain('landscape')
    expect(GIZMO_HIDDEN_MODES).not.toContain('scene')
    expect(GIZMO_HIDDEN_MODES).not.toContain('template')
  })

  it('leaves empty space to the viewport: the layer root and roots let the pointer through', () => {
    const layer = src('src/features/gameUi/UILayer.tsx')
    expect(layer).toContain("pointerEvents: 'none',")
    expect(layer).not.toContain('onSelect!(null)')
    const sync = src('src/features/gameUi/uiSync.ts')
    // A root never takes an authoring click (nor a locked element: uiAuthoringTools.test.ts).
    expect(sync).toContain("editorPick && !isUI(node, 'uiRoot') && !view?.locked.has(node.id)")
  })
})

describe('a drag over UI mode', () => {
  it('lets the pointer through while a drag lasts, and stops on the drop, its end, or the next pointer move', () => {
    let over = false
    over = nextDragOver(over, 'dragenter'); expect(over).toBe(true)
    over = nextDragOver(over, 'dragleave'); expect(over).toBe(true)
    over = nextDragOver(over, 'drop'); expect(over).toBe(false)
    over = nextDragOver(over, 'dragstart'); expect(over).toBe(true)
    over = nextDragOver(over, 'dragend'); expect(over).toBe(false)
    // A file dragged in from outside and taken away again leaves no event on the page; the next move ends it.
    over = nextDragOver(true, 'pointermove'); expect(over).toBe(false)
  })

  it('listens for exactly the events that start and end it', () => {
    expect([...DRAG_OVER_EVENTS].sort()).toEqual(['dragend', 'dragenter', 'dragstart', 'drop', 'pointermove'])
    expect(DRAG_PASS_THROUGH_CSS).toContain('pointer-events:none !important')
    expect(src('src/features/gameUi/UIEditorLayer.tsx')).toContain('data-ui-editor-layer')
  })
})
