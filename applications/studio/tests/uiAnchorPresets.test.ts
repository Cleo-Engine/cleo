import { describe, it, expect, afterEach } from 'vitest'
import { Scene, UIRootNode, UIPanelNode, UIStackNode } from 'cleo'
import { applyAnchorPreset, applySizeMode } from '../src/features/nodeInspector/propertyEditors/UIEditor'

// The Anchor & Rect card: a preset keeps the element where it is unless asked to move it, and can set the pivot; the
// size picker's Fixed, Hug and Fill.

const scenes: Scene[] = []
afterEach(() => { for (const s of scenes.splice(0)) s.dispose() })

function element() {
  const scene = new Scene()
  scenes.push(scene)
  scene.setUIViewport(1920, 1080, 1)
  const root = new UIRootNode('HUD')
  root.scaleMode = 'constantPixel'
  const panel = new UIPanelNode('Panel')
  panel.setRect(100, 50, 200, 80)
  root.addChild(panel)
  scene.addNode(root)
  const solve = () => scene.update(1 / 60, 0, false)
  solve()
  return { root, panel, solve }
}

describe('anchor presets', () => {
  it('keep the element where it is', () => {
    const { panel, solve } = element()
    applyAnchorPreset(panel, [1, 1], [1, 1], { pivot: false, move: false })
    solve()
    expect([panel.rect.x, panel.rect.y, panel.rect.width, panel.rect.height]).toEqual([100, 50, 200, 80])
    expect(panel.anchorMin).toEqual([1, 1])
  })

  it('move it to the anchor, with the pivot, when asked', () => {
    const { panel, solve } = element()
    applyAnchorPreset(panel, [0.5, 0.5], [0.5, 0.5], { pivot: true, move: true })
    solve()
    expect(panel.pivot).toEqual([0.5, 0.5])
    expect([panel.rect.x, panel.rect.y]).toEqual([960 - 100, 540 - 40])
  })

  it('fill the parent on a stretched axis when moving', () => {
    const { panel, solve } = element()
    applyAnchorPreset(panel, [0, 0], [1, 1], { pivot: false, move: true })
    solve()
    expect([panel.rect.width, panel.rect.height]).toEqual([1920, 1080])
  })
})

describe('the size picker', () => {
  it('fills a stack child by growing it and stretching it across', () => {
    const { root } = element()
    const col = new UIStackNode('col', 'column')
    const item = new UIPanelNode('item')
    col.addChild(item)
    root.addChild(col)
    applySizeMode(item, 'fill')
    expect(item.grow).toBe(1)
    expect(item.alignSelf).toBe('stretch')
    applySizeMode(item, 'hug')
    expect(item.sizing).toBe('content')
    expect(item.grow).toBe(0)
  })
})
