import { describe, it, expect } from 'vitest'
import { UIToggleNode } from 'cleo'
import { checkMarkUrl, syncUI, type UIBinding, type UIRegistry } from '../src/features/gameUi/uiSync'

// A Toggle's box was a square filled solid white when on and a faint one when off: a white square is what an EMPTY
// check box looks like, so a checked toggle read as unchecked while its row showed the on colour. The box is now
// outlined and empty while off, and filled with a check mark in the on colour while on.

/** A binding over plain style objects: what syncUI writes to the toggle and its box is read back from them. */
function bind(node: UIToggleNode): { binding: UIBinding; style: Record<string, string>; box: Record<string, string> } {
  const style: Record<string, string> = {}
  const box: Record<string, string> = {}
  const attrs = new Map<string, string>()
  const element = (s: Record<string, string>) => ({
    style: s, offsetWidth: 0, offsetHeight: 0, textContent: '',
    getAttribute: (k: string) => attrs.get(k) ?? null, hasAttribute: (k: string) => attrs.has(k),
    setAttribute: (k: string, v: string) => { attrs.set(k, v) }, removeAttribute: (k: string) => { attrs.delete(k) },
  }) as unknown as HTMLElement
  const binding: UIBinding = { node, box: element(style), label: null, knob: element(box), lastLayout: -1, lastRevision: -1 }
  return { binding, style, box }
}

function sync(binding: UIBinding): void {
  const registry: UIRegistry = new Map([[binding.node.id, binding]])
  syncUI(registry, true, true)
}

describe('toggle check box', () => {
  it('draws an empty outlined box while off', () => {
    const toggle = new UIToggleNode('Shown')
    const { binding, style, box } = bind(toggle)
    sync(binding)
    expect(style.background).toBe('rgba(77, 77, 77, 1)')
    expect(box.backgroundColor).toBe('transparent')
    expect(box.backgroundImage).toBe('none')
    expect(box.border).toBe('1.5px solid rgba(255, 255, 255, 0.7)')
  })

  it('fills the box and marks it with a check in the on colour while on', () => {
    const toggle = new UIToggleNode('Shown')
    toggle.onTint = [0.16, 0.42, 0.86, 1]
    toggle.checked = true
    const { binding, style, box } = bind(toggle)
    sync(binding)
    expect(style.background).toBe('rgba(41, 107, 219, 1)')
    expect(box.backgroundColor).toBe('rgba(255, 255, 255, 1)')
    expect(box.backgroundImage).toBe(checkMarkUrl('rgba(41, 107, 219, 1)'))
    expect(decodeURIComponent(box.backgroundImage)).toContain("stroke='rgba(41, 107, 219, 1)'")
  })

  it('follows a flip by the player, and a script setting it', () => {
    const toggle = new UIToggleNode('Shown')
    const { binding, box } = bind(toggle)
    sync(binding)
    expect(box.backgroundImage).toBe('none')
    toggle.toggle()
    sync(binding)
    expect(box.backgroundImage).toMatch(/^url\("data:image\/svg\+xml,/)
    toggle.checked = false
    sync(binding)
    expect(box.backgroundImage).toBe('none')
  })

  it('draws the mark opaque, whatever the alpha of the on colour', () => {
    const toggle = new UIToggleNode('Shown')
    toggle.onTint = [0.2, 0.7, 0.4, 0.5]
    toggle.checked = true
    const { binding, box } = bind(toggle)
    sync(binding)
    expect(box.backgroundImage).toBe(checkMarkUrl('rgba(51, 179, 102, 1)'))
  })
})
