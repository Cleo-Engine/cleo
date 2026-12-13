import { describe, it, expect } from 'vitest'
import { Node, Scene, UIRootNode, UIPanelNode, UITextNode } from 'cleo'
import type { SceneChange } from 'cleo'
import { changeTouchesUI, subtreeHasUI } from '../src/features/gameUi/uiChanges'
import { needsMeasure } from '../src/features/gameUi/uiSync'

// The UI layer re-renders its whole element tree, then rewrites every element, on a scene change it cannot tell
// apart from any other. Every projectile spawned in Play used to do that. Only changes that reach the UI count now.

describe('which scene changes reach the UI layer', () => {
  const scene = new Scene()
  const other = new Scene()
  const serials = new Map<unknown, number>([[scene, 1], [other, 2]])
  const serialOf = (s: unknown) => serials.get(s) ?? 0
  const touches = (change: SceneChange | undefined) => changeTouchesUI(change, 1, serialOf)

  const bullet = new Node('Bullet')
  const enemy = new Node('Enemy')
  const plate = new UIRootNode('Health', 'world')
  enemy.addChild(plate)
  const label = new UITextNode('Score')

  it('ignores a projectile spawned in Play, and counts a character carrying a health bar', () => {
    expect(touches({ kind: 'structure', node: bullet, prop: 'spawn', scene })).toBe(false)
    expect(touches({ kind: 'structure', node: enemy, prop: 'despawn', scene })).toBe(true)
    expect(subtreeHasUI(enemy)).toBe(true)
    expect(subtreeHasUI(bullet)).toBe(false)
  })

  it('counts visibility and names for UI nodes only', () => {
    expect(touches({ kind: 'visibility', node: label, scene })).toBe(true)
    expect(touches({ kind: 'visibility', node: bullet, scene })).toBe(false)
    expect(touches({ kind: 'name', node: bullet, scene })).toBe(false)
    expect(touches({ kind: 'name', node: label, scene })).toBe(true)
  })

  it('never counts the kinds the per-frame sync already writes', () => {
    expect(touches({ kind: 'transform', node: plate, scene })).toBe(false)
    expect(touches({ kind: 'component', node: label, prop: 'text', scene })).toBe(false)
  })

  it('counts any change from another scene (the game may have switched), and none from a subtree being built', () => {
    expect(touches({ kind: 'structure', node: bullet, prop: 'add', scene: other })).toBe(true)
    expect(touches({ kind: 'structure', node: plate, prop: 'add', scene: null })).toBe(false)
  })

  it('counts a bare call or a change with no node', () => {
    expect(touches(undefined)).toBe(true)
    expect(touches({ kind: 'structure', scene })).toBe(true)
  })
})

describe('which content-sized nodes are measured', () => {
  const root = new UIRootNode('UI')
  const text = new UITextNode('Fit')
  text.sizing = 'content'
  root.addChild(text)
  const fixed = new UIPanelNode('Fixed')
  root.addChild(fixed)
  const s = new Scene()
  s.addNode(root)
  s.start()
  s.update(1 / 60, 0, false)

  it('measures a content-sized node only when it changed, it moved, or a font arrived', () => {
    expect(needsMeasure(text, false, false, false)).toBe(false)
    expect(needsMeasure(text, true, false, false)).toBe(true)
    expect(needsMeasure(text, false, true, false)).toBe(true)
    expect(needsMeasure(text, false, false, true)).toBe(true)
    expect(needsMeasure(fixed, true, true, true)).toBe(false)
  })

  it('does not measure a node that is not displayed, which would read 0', () => {
    text.visible = false
    s.update(1 / 60, 0, false)
    expect(needsMeasure(text, true, true, true)).toBe(false)
    text.visible = true
    s.update(1 / 60, 0, false)
    expect(needsMeasure(text, true, false, false)).toBe(true)
  })
})
