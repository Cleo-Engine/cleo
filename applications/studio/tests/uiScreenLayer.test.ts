import { describe, it, expect, afterEach } from 'vitest'
import { Scene, UIRootNode, UIButtonNode, UI } from 'cleo'
import type { UINode } from 'cleo'
import { uiStackIndex } from '../src/features/gameUi/uiTypes'
import { syncUI, type UIBinding, type UIRegistry } from '../src/features/gameUi/uiSync'

// A Canvas open as a screen (UI.screens) draws over every other root, the top screen highest, and one that blocks what
// is below takes every click over it while the application runs, so the HUD and the application under a menu are not
// clicked. There is no engine here, so each screen is closed by its root (remove) rather than as the current scene's
// top (pop).

const scenes: Scene[] = []
const roots: UIRootNode[] = []
afterEach(() => {
  for (const root of roots.splice(0).reverse()) UI.screens.remove(root)
  for (const s of scenes.splice(0)) s.dispose()
})

function fakeBox() {
  const style: Record<string, string> = {}
  const attrs = new Map<string, string>()
  return {
    style, offsetWidth: 0, offsetHeight: 0, focus() {}, blur() {},
    getAttribute: (k: string) => attrs.get(k) ?? null, hasAttribute: (k: string) => attrs.has(k),
    setAttribute: (k: string, v: string) => { attrs.set(k, v) }, removeAttribute: (k: string) => { attrs.delete(k) },
  }
}

function sync(node: UINode, interactive: boolean) {
  const box = fakeBox()
  const binding: UIBinding = { node, box: box as unknown as HTMLElement, label: null, input: null, lastLayout: -1, lastRevision: -1 }
  const registry: UIRegistry = new Map([[node.id, binding]])
  syncUI(registry, interactive, false)
  return box.style
}

function game() {
  const scene = new Scene()
  scenes.push(scene)
  scene.setUIViewport(1920, 1080, 1)
  const hud = new UIRootNode('HUD'); hud.zOrder = 5
  const pause = new UIRootNode('Pause')
  const options = new UIRootNode('Options')
  pause.addChild(new UIButtonNode('Resume'))
  scene.addNode(hud); scene.addNode(pause); scene.addNode(options)
  scene.update(1 / 60, 0, false)
  roots.push(pause, options)
  return { scene, hud, pause, options }
}

describe('screens in the UI layer', () => {
  it('stacks open screens over every other root, the top one highest', () => {
    const { hud, pause, options } = game()
    expect(uiStackIndex(pause)).toBe(0)
    UI.screens.push(pause)
    UI.screens.push(options)
    expect(uiStackIndex(pause)).toBeGreaterThan(uiStackIndex(hud))
    expect(uiStackIndex(options)).toBeGreaterThan(uiStackIndex(pause))
    UI.screens.remove(options)
    expect(uiStackIndex(options)).toBe(0)
  })

  it('lets a blocking screen take the clicks over it while the game runs, and gives them back when it closes', () => {
    const { pause } = game()
    expect(sync(pause, true).pointerEvents).toBe('none')
    UI.screens.push(pause)
    expect(sync(pause, true).pointerEvents).toBe('auto')
    expect(sync(pause, true).zIndex).toBe(String(uiStackIndex(pause)))
    // In Studio's editor a root is never clicked: the camera keeps the empty space.
    expect(sync(pause, false).pointerEvents).toBe('none')
    UI.screens.remove(pause)
    expect(sync(pause, true).pointerEvents).toBe('none')
  })

  it('leaves the clicks below a screen that does not block', () => {
    const { pause } = game()
    UI.screens.push(pause, { blocksBelow: false })
    expect(sync(pause, true).pointerEvents).toBe('none')
  })
})
