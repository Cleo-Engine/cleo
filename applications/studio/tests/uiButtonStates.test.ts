import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { UIButtonNode } from 'cleo'
import { buttonOverlay } from '../src/features/gameUi/uiTypes'
import { syncUI, type UIBinding, type UIRegistry } from '../src/features/gameUi/uiSync'

// A button's hover and pressed colours were stored, templated and never drawn. The DOM layer now reports where the
// pointer is (UINode.setPointerState), and the sync lays the matching colour over the button's own.

/** A binding over a plain style object and attribute table: what syncUI writes is read back from them. */
function bind(node: UIButtonNode): { binding: UIBinding; style: Record<string, string> } {
  const style: Record<string, string> = {}
  const attrs = new Map<string, string>()
  const box = {
    style, offsetWidth: 0, offsetHeight: 0,
    getAttribute: (k: string) => attrs.get(k) ?? null, hasAttribute: (k: string) => attrs.has(k),
    setAttribute: (k: string, v: string) => { attrs.set(k, v) }, removeAttribute: (k: string) => { attrs.delete(k) },
  }
  const binding: UIBinding = { node, box: box as unknown as HTMLElement, label: null, lastLayout: -1, lastRevision: -1 }
  return { binding, style }
}

function sync(binding: UIBinding): void {
  const registry: UIRegistry = new Map([[binding.node.id, binding]])
  syncUI(registry, true, true)
}

describe('button states', () => {
  it('lays nothing over an idle button, the hover colour under the pointer, the pressed colour while held', () => {
    const button = new UIButtonNode('Play')
    expect(buttonOverlay(button)).toBeNull()
    button.setPointerState(true, false)
    expect(buttonOverlay(button)).toEqual(button.hoverTint)
    button.setPointerState(true, true)
    expect(buttonOverlay(button)).toEqual(button.pressedTint)
    button.setPointerState(false, false)
    expect(buttonOverlay(button)).toBeNull()
  })

  it('shows its disabled colour alone while disabled, whatever the pointer does', () => {
    const button = new UIButtonNode('Load')
    button.disabled = true
    button.setPointerState(true, true)
    expect(buttonOverlay(button)).toBeNull()
  })

  it('reporting the pointer moves the revision, so the DOM redraws; reporting the same state does not', () => {
    const button = new UIButtonNode('Play')
    const before = button.revision
    button.setPointerState(true, false)
    expect(button.revision).toBe(before + 1)
    button.setPointerState(true, false)
    expect(button.revision).toBe(before + 1)
    expect(button.hovered).toBe(true)
    expect(button.held).toBe(false)
  })

  it('the DOM sync writes the overlay as a gradient over the background colour, and clears it', () => {
    const button = new UIButtonNode('Play')
    const { binding, style } = bind(button)
    sync(binding)
    expect(style.background).toBe('rgba(51, 102, 204, 1)')
    button.setPointerState(true, false)
    sync(binding)
    // The hover colour laid over the fill: a one-colour gradient layer above the button's own background.
    expect(style.background).toBe('linear-gradient(rgba(255, 255, 255, 0.15), rgba(255, 255, 255, 0.15)), rgba(51, 102, 204, 1)')
    button.setPointerState(false, false)
    sync(binding)
    expect(style.background).toBe('rgba(51, 102, 204, 1)')
  })

  it('the UI layer reports enter, leave, press and release while the game runs', () => {
    const layer = readFileSync(resolve(__dirname, '../src/features/gameUi/UILayer.tsx'), 'utf8')
    for (const handler of ['onPointerEnter: handlePointerEnter', 'onPointerLeave: handlePointerLeave', 'onPointerUp: handlePointerUp'])
      expect(layer).toContain(handler)
    expect(layer).toContain('node.setPointerState(true, true)')
  })
})
