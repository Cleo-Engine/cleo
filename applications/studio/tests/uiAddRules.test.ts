import { describe, it, expect } from 'vitest'
import { Node, Scene, UIRootNode, UIPanelNode, UITextNode, CameraNode, Camera } from 'cleo'
import EventEmitter from '@cleo/app-kit/utils/eventEmitter'
import { addMenuCategories, resolveUIParent, UI_CATEGORIES } from '../src/features/sceneInspector/addCatalog'
import { usesNodeTransform } from '../src/utils/usesNodeTransform'
import { instantiateTemplate, type Template } from '../src/utils/templates'

// Where a new UI element lands, which Add menus offer what, and which nodes take transform tools. A label added with
// nothing selected used to join the scene's FIRST Canvas, which could be a world-space health bar, one nested in other
// UI, or one inside a locked placed copy; in a template tab a new Canvas went outside the template.

const ctxFor = (scene: Scene, extra: object = {}) => ({ editorScene: scene, eventEmitter: new EventEmitter() as any, ...extra })

describe('where a new UI element lands', () => {
  it('skips a world-space Canvas for the first screen one', () => {
    const scene = new Scene()
    const enemy = new Node('Enemy')
    enemy.addChild(new UIRootNode('Health', 'world'))
    scene.addNode(enemy)
    const hud = new UIRootNode('HUD')
    scene.addNode(hud)
    expect(resolveUIParent(scene.root, ctxFor(scene), new UITextNode('Score'))).toBe(hud)
  })

  it('skips a Canvas nested in other UI', () => {
    const scene = new Scene()
    const outer = new UIRootNode('Outer')
    const panel = new UIPanelNode('Frame')
    const inner = new UIRootNode('Inner')
    panel.addChild(inner)
    outer.addChild(panel)
    scene.addNode(outer)
    expect(resolveUIParent(scene.root, ctxFor(scene), new UITextNode('t'))).toBe(outer)
  })

  /** A scene whose only screen Canvas is the HUD inside a placed Player copy. */
  const withPlacedHud = () => {
    const scene = new Scene()
    const tpl: Template = {
      id: 'tpl-player', name: 'Player', textureIds: [], scripts: {},
      nodeJson: { id: 't-root', name: 'Player', type: 'node', children: [
        { id: 't-hud', name: 'HUD', type: 'uiRoot', ui: { space: 'screen' }, children: [] },
      ] },
    } as any
    instantiateTemplate(tpl, scene.root, { scripts: new Map() }, [], { rootId: 'copy-1' })
    expect([...scene.uiRoots].length).toBe(1)
    return scene
  }

  it('makes a Canvas when the only screen one is inside a locked placed copy', () => {
    const scene = withPlacedHud()
    const parent = resolveUIParent(scene.root, ctxFor(scene, { copiesLock: true }), new UITextNode('t'))
    expect(parent).toBeInstanceOf(UIRootNode)
    expect(parent.name).toBe('UI')
    expect(parent.parent).toBe(scene.root)
  })

  it("uses the copy's Canvas where the lock does not apply (a template tab)", () => {
    const scene = withPlacedHud()
    expect(resolveUIParent(scene.root, ctxFor(scene, { copiesLock: false }), new UITextNode('t')).name).toBe('HUD')
  })

  it('makes the Canvas under a template tab\'s root, not above it', () => {
    const scene = new Scene()
    const templateRoot = new Node('Pickup')
    scene.addNode(templateRoot)
    scene.addNode(new UIRootNode('Elsewhere'))
    const parent = resolveUIParent(scene.root, ctxFor(scene, { treeRoot: templateRoot }), new UITextNode('Prompt'))
    expect(parent).toBeInstanceOf(UIRootNode)
    expect(parent.parent).toBe(templateRoot)
  })

  it('keeps a UI parent, and leaves a Canvas or a non-UI node where it was asked', () => {
    const scene = new Scene()
    const hud = new UIRootNode('HUD')
    const panel = new UIPanelNode('Bar')
    hud.addChild(panel)
    scene.addNode(hud)
    expect(resolveUIParent(panel, ctxFor(scene), new UITextNode('t'))).toBe(panel)
    expect(resolveUIParent(scene.root, ctxFor(scene), new UIRootNode('Another'))).toBe(scene.root)
    expect(resolveUIParent(scene.root, ctxFor(scene), new Node('Prop'))).toBe(scene.root)
  })
})

describe('what the Add menus offer', () => {
  it('UI elements under a UI parent, the scene\'s nodes elsewhere, both on the panel in UI mode', () => {
    const ui = addMenuCategories('ui').map(e => e.category.value)
    const scene = addMenuCategories('scene').map(e => e.category.value)
    expect(ui).toEqual([...UI_CATEGORIES])
    expect(scene.some(c => UI_CATEGORIES.includes(c))).toBe(false)
    expect(addMenuCategories('both').length).toBe(ui.length + scene.length)
  })

  it('drops the items a left-out feature owns, and a category left empty', () => {
    const noUI = addMenuCategories('ui', item => !item.id.startsWith('ui'))
    expect(noUI).toEqual([])
    const noLights = addMenuCategories('scene', item => item.category !== 'lights')
    expect(noLights.some(e => e.category.value === 'lights')).toBe(false)
  })
})

describe('which nodes take transform tools', () => {
  it('everything but screen-space UI; a world-space Canvas keeps them', () => {
    expect(usesNodeTransform(new Node('Prop'))).toBe(true)
    expect(usesNodeTransform(new CameraNode('cam', new Camera({ type: 'perspective', fov: 60, near: 0.1, far: 10 })))).toBe(true)
    expect(usesNodeTransform(new UIPanelNode('Bar'))).toBe(false)
    expect(usesNodeTransform(new UIRootNode('HUD'))).toBe(false)
    expect(usesNodeTransform(new UIRootNode('Plate', 'world'))).toBe(true)
  })
})
