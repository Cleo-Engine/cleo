import { describe, it, expect, afterEach } from 'vitest'
import { Scene, UIRootNode, UIButtonNode, UIPanelNode, UIStackNode, UITextNode } from 'cleo'
import type { UINode } from 'cleo'
import { guidesOf, measureBetween, planAlign, planDistribute, touchedGuides, unionBox } from '../src/features/gameUi/uiSelectionOps'
import { elementsUnderPoint } from '../src/features/gameUi/uiPick'
import { uiAuthoring } from '../src/features/gameUi/uiAuthoring'
import { placeUIAt, shiftUIElements } from '../src/features/gameUi/uiArrange'
import { offsetsKeepingRect, panelOffsets, wrapInPanel } from '../src/utils/uiWrap'
import { syncUI, type UIBinding, type UIEditorView, type UIRegistry } from '../src/features/gameUi/uiSync'
import { buttonOverlay } from '../src/features/gameUi/uiTypes'
import { dialogPreset, labelledBarPreset, labelledPreset, menuScreenPreset } from '../src/features/sceneInspector/addCatalog'
import { uiChain } from '../src/features/gameUi/UIBreadcrumb'

// UI mode's authoring tools: the selection's arithmetic (align, distribute, guides, measure), the right-click list, the
// editor-only hiding and forced looks the layer draws, the drop at the cursor, Wrap in panel, and the presets.

const scenes: Scene[] = []
afterEach(() => { for (const s of scenes.splice(0)) s.dispose(); uiAuthoring.reset() })

function canvas() {
  const scene = new Scene()
  scenes.push(scene)
  scene.setUIViewport(1920, 1080, 1)
  const root = new UIRootNode('HUD')
  scene.addNode(root)
  return { scene, root, solve: () => scene.update(1 / 60, 0, false) }
}

const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height })

describe('the selection arithmetic', () => {
  it('aligns edges and centres to a box', () => {
    const boxes = [box(10, 10, 20, 20), box(50, 30, 40, 10)]
    const to = unionBox(boxes)!
    expect(to).toEqual(box(10, 10, 80, 30))
    expect(planAlign(boxes, 'left', to)).toEqual([[0, 0], [-40, 0]])
    expect(planAlign(boxes, 'right', to)).toEqual([[60, 0], [0, 0]])
    expect(planAlign(boxes, 'centerY', to)).toEqual([[0, 5], [0, -10]])
  })

  it('distributes three or more with equal gaps, the outer two staying', () => {
    const boxes = [box(0, 0, 10, 10), box(100, 0, 10, 10), box(30, 0, 20, 10)]
    const d = planDistribute(boxes, 'x')
    expect(d[0]).toEqual([0, 0])
    expect(d[1]).toEqual([0, 0])
    // Span 110, sizes 40, two gaps of 35: the middle one starts at 45.
    expect(d[2][0]).toBeCloseTo(15)
    expect(planDistribute(boxes.slice(0, 2), 'x')).toEqual([[0, 0], [0, 0]])
  })

  it('names the guides a moved box sits on', () => {
    const guides = guidesOf([box(0, 0, 100, 100)])
    expect(touchedGuides(box(50, 10, 50, 20), guides)).toEqual({ x: [50, 100], y: [] })
  })

  it('measures the insets to a box around, and the gaps to one beside', () => {
    const inside = measureBetween(box(10, 20, 30, 40), box(0, 0, 100, 100))
    expect(inside.map(m => m.length)).toEqual([10, 60, 20, 40])
    const beside = measureBetween(box(0, 0, 10, 10), box(30, 50, 10, 10))
    expect(beside.map(m => m.length)).toEqual([20, 40])
  })
})

describe('the right-click list', () => {
  const el = (id: string | null) => ({ closest: () => id ? { getAttribute: () => id } : null })
  it('lists each element under the point once, topmost first, skipping what is not UI', () => {
    expect(elementsUnderPoint([el('label'), el('button'), el('button'), el(null), el('panel')])).toEqual(['label', 'button', 'panel'])
  })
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

function sync(node: UINode, view: UIEditorView | null) {
  const b = fakeBox()
  const binding: UIBinding = { node, box: b as unknown as HTMLElement, label: null, input: null, lastLayout: -1, lastRevision: -1 }
  const registry: UIRegistry = new Map([[node.id, binding]])
  syncUI(registry, false, true, true, view)
  return b.style
}

describe('the authoring view', () => {
  it('hides in the editor only, lets a locked element be clicked through, and forces a look', () => {
    const { root, solve } = canvas()
    const button = new UIButtonNode('Play')
    button.setRect(0, 0, 100, 40)
    root.addChild(button)
    solve()
    const plain: UIEditorView = { hidden: new Set(), locked: new Set(), forced: new Map(), version: 1 }
    expect(sync(button, plain).display).toBe('flex')
    expect(sync(button, plain).pointerEvents).toBe('auto')
    expect(sync(button, { ...plain, hidden: new Set([button.id]) }).display).toBe('none')
    // The saved visibility is untouched.
    expect(button.visible).toBe(true)
    expect(sync(button, { ...plain, locked: new Set([button.id]) }).pointerEvents).toBe('none')
    expect(sync(button, { ...plain, forced: new Map([[button.id, 'pressed']]) }).backgroundImage).toContain('linear-gradient')
    expect(buttonOverlay(button, 'hover')).toBe(button.hoverTint)
    expect(buttonOverlay(button, 'disabled')).toBeNull()
  })

  it('keeps the hidden set, the forced looks and the preview until a new document', () => {
    uiAuthoring.toggleHidden(['a', 'b'])
    expect([...uiAuthoring.getSnapshot().hidden]).toEqual(['a', 'b'])
    uiAuthoring.toggleHidden(['a', 'b'])
    expect(uiAuthoring.getSnapshot().hidden.size).toBe(0)
    uiAuthoring.toggleHidden(['a'])
    uiAuthoring.setForced('btn', 'hover')
    uiAuthoring.setPreview(true)
    expect(uiAuthoring.showAll()).toBe(1)
    uiAuthoring.reset()
    const s = uiAuthoring.getSnapshot()
    expect(s.forced.size + s.hidden.size).toBe(0)
    expect(s.preview).toBe(false)
  })
})

describe('placing and wrapping', () => {
  it('drops an element centred on the cursor, in its parent', () => {
    const { root, solve } = canvas()
    const panel = new UIPanelNode('Panel')
    panel.setRect(100, 100, 400, 300)
    root.addChild(panel)
    solve()
    const text = new UITextNode('Label')
    text.setRect(0, 0, 80, 20)
    panel.addChild(text)
    placeUIAt(text, 300, 200)
    solve()
    expect(text.screenRect.x).toBeCloseTo(260)
    expect(text.screenRect.y).toBeCloseTo(190)
  })

  it('shifts elements as one undo entry', () => {
    const { root } = canvas()
    const a = new UIPanelNode('A')
    a.setRect(0, 0, 10, 10)
    root.addChild(a)
    const pushed: { undo(): void; redo(): void }[] = []
    shiftUIElements([a], 10, 10, { silently: fn => fn(), push: e => { pushed.push(e) } }, 'Duplicate')
    expect(a.offsetMin).toEqual([10, 10])
    pushed[0].undo()
    expect(a.offsetMin).toEqual([0, 0])
  })

  it('wraps elements in a panel round them, each staying where it was', () => {
    const { root, solve } = canvas()
    const a = new UIButtonNode('A'); a.setRect(100, 100, 50, 20)
    const b = new UIButtonNode('B'); b.setAnchor(1, 1); b.setRect(-300, -200, 60, 30)
    root.addChild(a); root.addChild(b)
    solve()
    const before = [a.screenRect.x, a.screenRect.y, b.screenRect.x, b.screenRect.y]
    const history = { beginBatch() {}, endBatch() {}, silently: <T>(fn: () => T) => fn(), push() {} }
    const panel = wrapInPanel([a, b], history)!
    solve()
    expect(a.parent).toBe(panel)
    expect(b.anchorMin).toEqual([1, 1])
    expect([a.screenRect.x, a.screenRect.y, b.screenRect.x, b.screenRect.y].map(Math.round)).toEqual(before.map(Math.round))
    expect(panel.tint[3]).toBe(0)
  })

  it('computes offsets that keep a rect under a new parent', () => {
    expect(panelOffsets(box(0, 0, 100, 100), box(10, 20, 30, 40))).toEqual({ min: [10, 20], max: [40, 60] })
    expect(offsetsKeepingRect(box(10, 20, 30, 40), [1, 1], [1, 1], box(0, 0, 100, 100))).toEqual({ min: [-90, -80], max: [-60, -40] })
    expect(offsetsKeepingRect(box(10, 20, 30, 40), [0, 0], [1, 1], box(0, 0, 100, 100))).toEqual({ min: [10, 20], max: [-60, -40] })
  })
})

describe('the presets', () => {
  it('builds a menu screen ready for UI.screens.push', () => {
    const menu = menuScreenPreset()
    expect(menu.pausesGame).toBe(true)
    expect(menu.closeOnCancel).toBe(true)
    expect(menu.visible).toBe(false)
    expect(menu.find('Resume')).toBeInstanceOf(UIButtonNode)
    expect(menu.find('Items')).toBeInstanceOf(UIStackNode)
  })

  it('builds a dialog, labelled controls and a labelled bar', () => {
    expect(dialogPreset().find('OK')).toBeInstanceOf(UIButtonNode)
    const row = labelledPreset('volume', 'Volume', new UIPanelNode('x'))
    expect(row.children.map(c => c.name)).toEqual(['Label', 'x'])
    expect(labelledBarPreset().find('Label')).toBeInstanceOf(UITextNode)
  })
})

describe('the breadcrumb', () => {
  it('runs from the Canvas down to the element', () => {
    const { root } = canvas()
    const panel = new UIPanelNode('Panel')
    const b = new UIButtonNode('B')
    panel.addChild(b)
    root.addChild(panel)
    expect(uiChain(b).map(n => n.name)).toEqual(['HUD', 'Panel', 'B'])
  })
})
