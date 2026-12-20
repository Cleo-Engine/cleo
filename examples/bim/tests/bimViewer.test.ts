// The BIM Viewer's tools, played headless (cleo/testing openProject) on the Duplex: the inspector's card and buttons,
// the browser's levels, types, search and shading, and the bar's model buttons. Each control is used the way a click
// uses it (press(), toggle(), a field's value submitted), so what is tested is the scene as a player meets it.

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { Logger, type ElementModelNode, type UIButtonNode, type UIToggleNode } from 'cleo'
import { openProject, type TestGame } from 'cleo/testing'
import { dataReady } from '@tools/exampleKit/testKit'

const SCENES = ['Duplex', 'Office', 'Institute', 'Dental Clinic', 'Digital Hub', 'Bridge']

describe.skipIf(!dataReady())('the BIM Viewer', { timeout: 300_000 }, () => {
  let game: TestGame
  const errors: string[] = []
  let spy: ReturnType<typeof vi.spyOn>
  const model = () => game.find<ElementModelNode>('duplex')!
  const inspector = () => game.find('Element Inspector')!
  const browser = () => game.find('Model Browser')!
  const visible = () => { const m = model(); let n = 0; for (let i = 0; i < m.elementCount; i++) if (m.isElementVisible(i)) n++; return n }

  beforeAll(async () => {
    spy = vi.spyOn(Logger, 'error').mockImplementation((message: unknown) => { errors.push(String(message)) })
    game = await openProject()
    game.step(0.5)
  }, 300_000)
  afterAll(() => { game?.dispose(); spy?.mockRestore() })

  it('opens on the Duplex, every element of it there', () => {
    expect(model().elementCount).toBe(215)
    expect(visible()).toBe(215)
    expect(game.find('Model Bar')!.find('Stats')!.text).toMatch(/^215 elements on 4 levels, 12 IFC classes, IFC2X3$/)
  })

  it('shows an element\'s card: its class, level, GlobalId and property sets', () => {
    const m = model()
    const door = m.elementsWhere(e => e.type === 'IfcDoor')[0]
    inspector().select(m, door)
    game.step(0.1)
    const card = inspector().find('Card')!
    expect(card.visible).toBe(true)
    expect(inspector().find('Card Kind')!.text).toMatch(/^Door/)
    const details = inspector().find('Card Details')!.text as string
    expect(details).toContain(`GlobalId   ${m.element(door)!.globalId}`)
    expect(details).toMatch(/Level   \S/)
    expect(m.isHighlighted(door)).toBe(true)
    ;(inspector().find('Close') as UIButtonNode).press()
    expect(card.visible).toBe(false)
    expect(m.isHighlighted(door)).toBe(false)
  })

  it('hides an element, shows it alone, and shows everything again', () => {
    const m = model()
    const wall = m.elementsWhere(e => e.type === 'IfcWallStandardCase')[0]
    inspector().select(m, wall)
    ;(inspector().find('Isolate') as UIButtonNode).press()
    expect(visible()).toBe(1)
    expect(m.isElementVisible(wall)).toBe(true)
    ;(inspector().find('Show All') as UIButtonNode).press()
    expect(visible()).toBe(215)
    ;(inspector().find('Hide') as UIButtonNode).press()
    expect(m.isElementVisible(wall)).toBe(false)
    expect(visible()).toBe(214)
    ;(browser().find('Show Everything') as UIButtonNode).press()
    expect(visible()).toBe(215)
  })

  it('draws the rest of the model as an X-ray round the selected element, and back', () => {
    const m = model()
    inspector().select(m, 0)
    ;(inspector().find('X-ray') as UIButtonNode).press()
    expect(m.shading).toBe('xray')
    ;(inspector().find('X-ray') as UIButtonNode).press()
    expect(m.shading).toBe('shaded')
    inspector().select(null)
  })

  it('lists the levels and types, and shows or hides each', () => {
    const b = browser(), m = model()
    expect(b.levels.map((l: any) => l.name)).toEqual(['Level 1', 'Level 2', 'T/FDN', 'Roof'].filter(n => b.levels.some((l: any) => l.name === n)))
    expect(b.types[0]).toEqual({ name: 'IfcFurnishingElement', count: 61 })
    const levelList = b.find('Level List')!, typeList = b.find('Type List')!
    expect(levelList.entries).toHaveLength(b.levels.length)
    expect(typeList.entries).toHaveLength(12)
    // A level switched off hides its elements, and Only shows a level alone.
    const first = b.levels[0]
    ;(levelList.entries[0].find('Shown') as UIToggleNode).toggle()
    expect(visible()).toBe(215 - first.count)
    ;(levelList.entries[0].find('Shown') as UIToggleNode).toggle()
    ;(levelList.entries[1].find('Only') as UIButtonNode).press()
    expect(visible()).toBe(b.levels[1].count)
    ;(levelList.entries[1].find('Only') as UIButtonNode).press()
    expect(visible()).toBe(215)
    // A type switched off hides every element of it.
    ;(typeList.entries[0].find('Shown') as UIToggleNode).toggle()
    expect(visible()).toBe(215 - 61)
    expect(m.elementsWhere(e => e.type === 'IfcFurnishingElement').every(i => !m.isElementVisible(i))).toBe(true)
    ;(b.find('Show Everything') as UIButtonNode).press()
    expect(visible()).toBe(215)
  })

  it('finds elements by name, class or GlobalId, and opens one', () => {
    const b = browser(), m = model()
    const id = m.element(5)!.globalId
    expect(b.search(id)).toEqual([5])
    expect(b.search('ifcdoor').length).toBeGreaterThan(0)
    expect(b.search('no such element')).toEqual([])
    b.search(id)
    ;(b.find('Result List')!.entries[0] as UIButtonNode).press()
    expect(inspector().selection?.index).toBe(5)
    inspector().select(null)
  })

  it('switches how the model is drawn', () => {
    const b = browser(), m = model()
    ;(b.find('Shading/Edges') as UIButtonNode).press()
    expect(m.shading).toBe('edges')
    ;(b.find('Ghost Hidden') as UIToggleNode).toggle()
    expect(m.ghostHidden).toBe(true)
    ;(b.find('Shading/Shaded') as UIButtonNode).press()
  })

  it('has a button for every model, each a scene of the project with its model in it', async () => {
    const buttons = game.find('Model Bar')!.find('Models')!.children.map((c: any) => c.name)
    expect(buttons).toEqual(SCENES)
    for (const name of SCENES.slice(1)) {
      await game.loadScene(name)
      game.step(0.2)
      const models = [...game.scene.nodes].filter((n: any) => n.nodeType === 'elementModel') as ElementModelNode[]
      expect(models).toHaveLength(1)
      expect(models[0].elementCount).toBeGreaterThan(100)
      expect(game.find('Model Bar')!.find('Title')!.text).not.toBe('Model')
    }
  })

  it('logged no error', () => {
    expect(errors).toEqual([])
  })
})
