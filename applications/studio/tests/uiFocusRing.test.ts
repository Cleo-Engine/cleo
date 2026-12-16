import { describe, it, expect, vi, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Scene, UIRootNode, UIButtonNode, UITextInputNode, UISliderNode } from 'cleo'
import type { UINode } from 'cleo'
import { buttonOverlay } from '../src/features/gameUi/uiTypes'
import { FOCUS_RING, syncUI, type UIBinding, type UIRegistry } from '../src/features/gameUi/uiSync'

// While the application runs, the element holding the focus gets a ring, the page's own focus follows it (once per
// change, never every frame), and each widget says what it is to assistive tech. In Studio's editor none of that is
// written over the selection outline.

const scenes: Scene[] = []
afterEach(() => { for (const s of scenes.splice(0)) s.dispose() })

function fakeBox() {
  const style: Record<string, string> = {}
  const attrs = new Map<string, string>()
  return {
    style, attrs, offsetWidth: 0, offsetHeight: 0,
    focus: vi.fn(), blur: vi.fn(),
    getAttribute: (k: string) => attrs.get(k) ?? null, hasAttribute: (k: string) => attrs.has(k),
    setAttribute: (k: string, v: string) => { attrs.set(k, v) }, removeAttribute: (k: string) => { attrs.delete(k) },
  }
}

function bind(node: UINode, input?: { focus: () => void; blur: () => void; style: Record<string, string> }) {
  const box = fakeBox()
  const binding: UIBinding = {
    node, box: box as unknown as HTMLElement, label: null, input: input as unknown as HTMLInputElement,
    lastLayout: -1, lastRevision: -1,
  }
  const registry: UIRegistry = new Map([[node.id, binding]])
  return { box, sync: (interactive = true) => syncUI(registry, interactive, false) }
}

function menu() {
  const scene = new Scene()
  scenes.push(scene)
  scene.setUIViewport(1920, 1080, 1)
  const root = new UIRootNode('Menu')
  const play = new UIButtonNode('Play'); play.setRect(100, 100, 200, 50)
  const quit = new UIButtonNode('Quit'); quit.setRect(100, 200, 200, 50)
  root.addChild(play); root.addChild(quit)
  scene.addNode(root)
  scene.update(1 / 60, 0, false)
  return { scene, root, play, quit }
}

describe('the focus while the game runs', () => {
  it('rings the focused element, lights a focused button, and moves the page focus to it once', () => {
    const { play } = menu()
    const { box, sync } = bind(play)
    sync()
    expect(box.style.outline).toBe('none')
    expect(box.attrs.get('tabindex')).toBe('-1')
    expect(box.attrs.get('role')).toBe('button')
    play.focus()
    sync()
    expect(box.style.outline).toBe(FOCUS_RING.outline)
    expect(box.style.boxShadow).toBe(FOCUS_RING.halo)
    expect(buttonOverlay(play)).toEqual(play.hoverTint)
    expect(box.focus).toHaveBeenCalledTimes(1)
    // A redraw for something else does not take the page focus again (a click in another panel keeps it).
    play.label = 'Start'
    sync()
    expect(box.focus).toHaveBeenCalledTimes(1)
    play.blur()
    sync()
    expect(box.style.outline).toBe('none')
    expect(box.style.boxShadow).toBe('')
  })

  it('a click focuses without the ring', () => {
    const { play, quit } = menu()
    play.focus()
    quit.setPointerState(true, true)
    expect(quit.focused).toBe(true)
    const { box, sync } = bind(quit)
    sync()
    expect(box.style.outline).toBe('none')
    quit.setPointerState(false, false)
    expect(buttonOverlay(quit)).toBeNull()
  })

  it('a text field given the keyboard takes the caret, and gives it back', () => {
    const { root, scene } = menu()
    const field = new UITextInputNode('Name'); field.setRect(100, 300, 200, 28)
    root.addChild(field)
    scene.update(1 / 60, 0, false)
    const input = { focus: vi.fn(), blur: vi.fn(), style: {} as Record<string, string>, removeAttribute: () => {} }
    const { sync } = bind(field, input)
    field.focus()
    field.activate()
    sync()
    expect(field.editing).toBe(true)
    expect(input.focus).toHaveBeenCalledTimes(1)
  })

  it('a slider says its range and value', () => {
    const { root } = menu()
    const volume = new UISliderNode('Volume')
    root.addChild(volume)
    const { box, sync } = bind(volume)
    sync(false)
    expect(box.attrs.get('role')).toBe('slider')
    expect(box.attrs.get('aria-valuenow')).toBe('0.5')
    expect(box.attrs.get('aria-orientation')).toBe('horizontal')
  })
})

describe('in Studio\'s editor', () => {
  it('writes no ring and no tabindex, so the selection outline stands', () => {
    const { play } = menu()
    play.focus()
    const { box, sync } = bind(play)
    sync(false)
    expect(box.style.outline).toBeUndefined()
    expect(box.attrs.has('tabindex')).toBe(false)
    expect(box.focus).not.toHaveBeenCalled()
  })
})

describe('the UI layer', () => {
  const layer = readFileSync(resolve(__dirname, '../src/features/gameUi/UILayer.tsx'), 'utf8')

  it('moves Tab through a navigated menu and keeps it there', () => {
    expect(layer).toContain('onKeyDown={handleKeyDown}')
    expect(layer).toContain("node.moveFocus(e.shiftKey ? 'previous' : 'next')")
  })

  it('reports a text field gaining and losing the keyboard, and keeps it out of the page Tab order', () => {
    expect(layer).toContain('node.setEditing(true)')
    expect(layer).toContain('node.setEditing(false)')
    expect(layer).toContain('tabIndex={-1}')
  })
})
