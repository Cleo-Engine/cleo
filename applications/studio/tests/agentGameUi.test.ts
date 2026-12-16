import { describe, it, expect, afterEach } from 'vitest'
import { Scene, UIRootNode, UIButtonNode, UISliderNode, UITextNode, UITextInputNode, UIToggleNode, UI } from 'cleo'
import { UIPointerRouter, UI_ELEMENT, type PointerEl, type PointerInit } from '../src/features/agentBridge/uiPointer'
import { uiLine, uiOutline, uiStateLines } from '../src/features/agentBridge/uiOutline'

// An agent meets the application's UI as a player does: a press over a button reaches the button (not the application),
// a screen on top takes the click, and ui tree says what each element shows and where it is.

class FakeEl implements PointerEl {
  constructor(public name: string, public parentElement: FakeEl | null = null, private ui = false) {}
  closest(selector: string): PointerEl | null {
    expect(selector).toBe(UI_ELEMENT)
    for (let n: FakeEl | null = this; n; n = n.parentElement) if (n.ui) return n
    return null
  }
  contains(other: PointerEl | null): boolean {
    for (let n = other as FakeEl | null; n; n = n.parentElement) if (n === this) return true
    return false
  }
}

function page() {
  const body = new FakeEl('body')
  const canvas = new FakeEl('canvas', body)
  const layer = new FakeEl('layer', body)
  const panel = new FakeEl('panel', layer, true)
  const play = new FakeEl('play', panel, true)
  const label = new FakeEl('play-label', play)
  const quit = new FakeEl('quit', panel, true)
  // Left half: the Play button (its label in the middle); right half: Quit; below y 100: the application.
  const hitAt = (x: number, y: number): PointerEl | null => y >= 100 ? canvas : x < 50 ? (x > 20 && x < 30 ? label : play) : quit
  const events: { on: string; type: string; init: PointerInit }[] = []
  const router = new UIPointerRouter(hitAt, canvas, (target, type, init) => events.push({ on: (target as FakeEl).name, type, init }))
  const seen = () => events.splice(0).map(e => `${e.type}@${e.on}`)
  return { router, seen, events }
}

describe('an agent pointer over UI', () => {
  it('presses a button through its element, clicks it, and leaves the game out', () => {
    const { router, seen } = page()
    router.move(25, 10)
    expect(seen()).toEqual(['pointerout@canvas', 'pointerover@play-label', 'pointermove@play-label'])
    expect(router.down(25, 10, 0)).toBe(true)
    expect(router.up(25, 10, 0)).toBe(true)
    expect(seen()).toEqual(['pointerdown@play-label', 'mousedown@play-label', 'pointerup@play-label', 'mouseup@play-label', 'click@play-label'])
  })

  it('leaves a press over the game to the game', () => {
    const { router, seen } = page()
    expect(router.down(10, 200, 0)).toBe(false)
    expect(router.up(10, 200, 0)).toBe(false)
    expect(seen()).toEqual([])
  })

  it('sends a drag that leaves the element to it, as capture would, and clicks only what holds both ends', () => {
    const { router, seen, events } = page()
    router.down(10, 10, 0)
    seen()
    router.move(70, 10)
    expect(events.map(e => `${e.type}@${(e as any).on}`)).toEqual(['pointerout@play', 'pointerover@quit', 'pointermove@play'])
    expect(events[2].init.buttons).toBe(1)
    seen()
    router.up(70, 10, 0)
    // Pressed on Play, let go on Quit: the release goes to Play, the click to the panel holding both.
    expect(seen()).toEqual(['pointerup@play', 'mouseup@quit', 'click@panel'])
  })

  it('lets go of what it holds and leaves the UI at the end of a run, with no click', () => {
    const { router, seen } = page()
    router.down(10, 10, 2)
    seen()
    expect(router.holds(2)).toBe(true)
    router.reset()
    expect(router.holds(2)).toBe(false)
    expect(seen()).toEqual(['pointerup@play', 'mouseup@play', 'pointerout@play', 'pointerover@canvas'])
  })
})

const scenes: Scene[] = []
afterEach(() => { for (const s of scenes.splice(0)) s.dispose() })

function menu() {
  const scene = new Scene()
  scenes.push(scene)
  scene.setUIViewport(1920, 1080, 1)  // the reference size: one UI pixel per page pixel
  const root = new UIRootNode('Pause Menu')
  const title = new UITextNode('Title'); title.text = 'Paused'; title.setRect(10, 10, 300, 40)
  const resume = new UIButtonNode('Resume'); resume.label = 'Resume'; resume.setRect(10, 60, 200, 50)
  const volume = new UISliderNode('Volume'); volume.setRect(10, 120, 200, 20); volume.value = 0.25
  const name = new UITextInputNode('Name'); name.setRect(10, 150, 200, 30)
  const music = new UIToggleNode('Music'); music.setRect(10, 190, 200, 30)
  const hidden = new UIRootNode('Settings'); hidden.visible = false
  hidden.addChild(new UIButtonNode('Back'))
  for (const n of [title, resume, volume, name, music]) root.addChild(n)
  scene.addNode(root); scene.addNode(hidden)
  scene.update(1 / 60, 0, false)
  return { scene, root, resume, volume, name, music, hidden }
}

describe('ui tree', () => {
  it('says what each element shows, where it is and what a player can do with it', () => {
    const { scene, resume, volume, name } = menu()
    expect(uiLine(resume)).toBe('Resume [uiButton] "Resume" @10,60 200x50 interactive')
    expect(uiLine(volume)).toMatch(/^Volume \[uiSlider\] value=0\.25 \(0\.\.1/)
    name.setValueFromInput('Ada')
    expect(uiLine(name)).toMatch(/^Name \[uiTextInput\] value="Ada" @10,150 200x30/)
    const { text } = uiOutline(scene)
    const lines = text.split('\n')
    expect(lines[0]).toMatch(/^\/Pause Menu \[uiRoot\] @0,0 1920x1080/)
    expect(lines).toContain('  Title [uiText] "Paused" @10,10 300x40')
    expect(lines).toContain('  Music [uiToggle] off "Toggle" @10,190 200x30 interactive')
  })

  it('counts what a hidden element holds instead of listing it', () => {
    const { scene } = menu()
    const lines = uiOutline(scene).text.split('\n')
    expect(lines).toContain('/Settings [uiRoot] hidden')
    expect(lines).toContain('  (1 more inside, hidden)')
    expect(uiOutline(scene, { all: true }).text).toContain('Back [uiButton]')
  })

  it('names the open screens and the focus', () => {
    const { scene, root, resume } = menu()
    UI.screens.push(root)
    resume.focus()
    expect(uiLine(resume)).toContain('focused')
    expect(uiLine(root)).toContain('screen#1 blocks')
    expect(uiStateLines(scene, [root], resume)).toEqual(['Screens: /Pause Menu (top).', 'Focus: /Pause Menu/Resume [uiButton].'])
    UI.screens.remove(root)
  })
})
