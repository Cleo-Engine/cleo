// The Common Controls tools as the BIM Viewer uses them, played headless: Measure's four modes, and a drag in the view
// holding the mouse (pointer lock) for as long as it lasts while the click tools leave it to the camera.

import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest'
import { Events, Input, type UIButtonNode } from 'cleo'
import { openProject, type TestGame } from 'cleo/testing'
import { dataReady } from '@tools/exampleKit/testKit'
import { readingOf } from '@/Prefabs/Common Controls/Measure/Scripts/Measure Tool'
import { rulerSteps } from '@/Prefabs/Common Controls/Measure/Scripts/Measure Overlay'

describe('a measurement, worked out', () => {
  it('measures a distance, a height, an angle and an area', () => {
    expect(readingOf('distance', [[0, 0, 0], [3, 0, 4]]).value).toBeCloseTo(5, 6)
    const height = readingOf('height', [[1, 5, 2], [4, 2, 0]])
    expect(height.value).toBeCloseTo(3, 6)
    // A vertical leg up from the lower point, then across to the higher one.
    expect(height.segments).toEqual([[[4, 2, 0], [4, 5, 0]], [[4, 5, 0], [1, 5, 2]]])
    expect(readingOf('angle', [[1, 0, 0], [0, 0, 0], [0, 0, 1]]).value).toBeCloseTo(90, 6)
    expect(readingOf('angle', [[1, 0, 0], [0, 0, 0], [1, 1, 0]]).value).toBeCloseTo(45, 6)
    // A 4 m x 3 m rectangle on a wall (the XY plane), and the same tilted: its own plane's area either way.
    const wall = readingOf('area', [[0, 0, 0], [4, 0, 0], [4, 3, 0], [0, 3, 0]])
    expect(wall.value).toBeCloseTo(12, 6)
    expect(wall.perimeter).toBeCloseTo(14, 6)
    expect(wall.segments).toHaveLength(4)
    const c = Math.SQRT1_2
    expect(readingOf('area', [[0, 0, 0], [4, 0, 0], [4, 3 * c, 3 * c], [0, 3 * c, 3 * c]]).value).toBeCloseTo(12, 6)
  })
})

describe('the ruler along a measurement', () => {
  // A number 24 pixels wide, whatever it says.
  const width = () => 24
  it('marks tenths of a metre on a short line and metres as it grows, numbered where there is room', () => {
    // 2 m at 300 pixels a metre: a mark a tenth, longer every half metre and metre, numbered every half metre.
    const short = rulerSteps(2, 300, 8, width)!
    expect(short.step).toBeCloseTo(0.1, 9)
    expect(short).toMatchObject({ mid: 5, major: 10, labelEvery: 5, decimals: 1 })
    // 6 m: a mark every half metre (longer every metre), numbered every metre.
    const six = rulerSteps(6, 300, 8, width)!
    expect(six.step).toBeCloseTo(0.5, 9)
    expect(six).toMatchObject({ mid: 1, major: 2, labelEvery: 2, decimals: 0 })
    // 20 m: a mark a metre, numbered every 5.
    expect(rulerSteps(20, 300, 8, width)).toMatchObject({ step: 1, labelEvery: 5, decimals: 0 })
    expect(rulerSteps(40, 300, 8, width)!.step).toBe(5)
    // Far off, a metre a few pixels: marks no closer than the gap.
    expect(rulerSteps(2, 30, 8, width)!.step).toBeCloseTo(0.5, 9)
    // Close in on a short one: centimetres.
    const close = rulerSteps(0.2, 3000, 8, width)!
    expect(close.step).toBeCloseTo(0.01, 9)
    expect(close.decimals).toBe(2)
    expect(rulerSteps(0, 300, 8, width)).toBeNull()
  })
})

describe.skipIf(!dataReady())('the viewer tools in a scene', { timeout: 300_000 }, () => {
  let game: TestGame
  const measure = () => game.find('Measure Tool')!
  const done: [number, string][] = []
  let off: () => void

  beforeAll(async () => {
    game = await openProject()
    game.step(0.5)
    // On the Bridge, as a player gets there: its button in the bar, its model read by the Element Model's binding.
    ;(game.find('Model Bar')!.find('Models')!.find('Bridge') as UIButtonNode).press()
    const model = game.find('Model')!
    for (let i = 0; i < 200 && !(model.boundAssetState?.asset === 'Bridge' && model.boundAssetState.phase === 'ready'); i++) {
      game.step(0.05)
      await new Promise(resolve => setTimeout(resolve, 0))
    }
    game.step(0.2)
    off = Events.on('measure:Done', (value: number, mode: string) => done.push([value, mode]))
  }, 300_000)
  afterAll(() => { off?.(); game?.dispose() })
  afterEach(() => vi.restoreAllMocks())

  it('turns measuring on with its mode buttons, and measures in each mode', () => {
    // A view of a real size: an area closes on its first point when a click lands within a few pixels of it.
    vi.spyOn(Input.mouse as any, 'viewSize', 'get').mockImplementation(() => [1600, 900])
    Events.emit('viewer:Tool', 'measure')
    game.step(0.1)
    const m = measure()
    expect(m.find('Modes')!.visible).toBe(true)
    expect(m.measuring).toBe('distance')
    m.place([0, 0, 0]); m.place([0, 0, 2])
    expect(m.value).toBeCloseTo(2, 6)
    expect(m.find('Length')!.text).toBe('2.00 m')

    ;(m.find('Mode Strip/Height') as UIButtonNode).press()
    expect(m.measuring).toBe('height')
    m.place([0, 1, 0]); m.place([5, 3.5, 0])
    expect(m.value).toBeCloseTo(2.5, 6)
    expect(m.find('Length')!.text).toBe('2.50 m high')

    ;(m.find('Mode Strip/Angle') as UIButtonNode).press()
    m.place([1, 0, 0]); m.place([0, 0, 0]); m.place([0, 1, 0])
    expect(m.value).toBeCloseTo(90, 6)
    expect(m.find('Length')!.text).toBe('90.0°')

    ;(m.find('Mode Strip/Area') as UIButtonNode).press()
    // Corners far enough apart on the screen that the last is not taken for a click on the first.
    for (const p of [[0, 0, 0], [40, 0, 0], [40, 0, 40], [0, 0, 40]]) m.place(p)
    expect(m.value).toBe(0)
    m.finish()
    expect(m.value).toBeCloseTo(1600, 6)
    expect(m.find('Length')!.text).toBe('1600.00 m²  ·  160.00 m round')
    // A click on its first point again closes an area as well.
    m.setMode('area')
    for (const p of [[0, 0, 0], [40, 0, 0], [40, 0, 40], [0.001, 0, 0.001]]) m.place(p)
    expect(m.value).toBeCloseTo(800, 6)
    m.setMode('area')
    for (const p of [[0, 0, 0], [40, 0, 0], [40, 0, 40], [0, 0, 40]]) m.place(p)
    m.finish()
    game.step(0.1)
    expect(done.map(([v, mode]) => [+v.toFixed(3), mode])).toEqual([[2, 'distance'], [2.5, 'height'], [90, 'angle'], [1600, 'area'], [800, 'area'], [1600, 'area']])
    // Its points and the polygon's four sides show; the rest of the pool does not.
    expect(m.find('Lines')!.children.filter((l: any) => l.visible)).toHaveLength(4)
    expect(m.find('Points')!.children.filter((p: any) => p.visible)).toHaveLength(4)
    Events.emit('viewer:Tool', '')
    game.step(0.1)
    expect(m.find('Modes')!.visible).toBe(false)
  })

  it('draws a ruler along a distance, its marks numbered in metres', () => {
    Events.emit('viewer:Tool', 'measure')
    game.step(0.1)
    const m = measure()
    m.setMode('distance')
    // 2 m across the view, 6 m in front of the camera.
    const cam = game.scene.activeCamera!
    const eye = cam.worldPosition, f = cam.worldForward
    // Across the view: the camera's forward crossed with the world's up.
    const len = Math.hypot(f[2], f[0]), r = [-f[2] / len, 0, f[0] / len]
    const at = (side: number) => [0, 1, 2].map(k => eye[k] + f[k] * 6 + r[k] * side)
    m.place(at(-1)); m.place(at(1))
    game.step(1 / 60)
    const shown = (group: string) => m.find(group)!.children.filter((n: any) => n.visible)
    const numbers = shown('Tick Labels').map((n: any) => Number(n.text))
    expect(shown('Ticks').length).toBeGreaterThan(3)
    expect(numbers.length).toBeGreaterThan(0)
    // Every number a whole step of the ruler, inside the line, none at its ends.
    for (const n of numbers) expect(n > 0 && n < 2).toBe(true)
    expect(m.find('Reading')!.visible).toBe(true)
    // Cleared, nothing of it is left.
    m.clear()
    expect(shown('Ticks')).toHaveLength(0)
    expect(shown('Lines')).toHaveLength(0)
    Events.emit('viewer:Tool', '')
    game.step(0.1)
  })

  it('holds the mouse while a drag in the view turns the camera, and lets it go after', () => {
    let x = 600, y = 400, held = false, pressedNow = false, releasedNow = false
    const mouse = Input.mouse as any
    vi.spyOn(mouse, 'x', 'get').mockImplementation(() => x)
    vi.spyOn(mouse, 'y', 'get').mockImplementation(() => y)
    vi.spyOn(mouse, 'overUI', 'get').mockImplementation(() => false)
    vi.spyOn(mouse, 'down').mockImplementation((b: string) => b === 'left' && held)
    vi.spyOn(mouse, 'pressed').mockImplementation((b: string) => b === 'left' && pressedNow)
    vi.spyOn(mouse, 'released').mockImplementation((b: string) => b === 'left' && releasedNow)
    const capture = vi.spyOn(Input, 'captureMouse').mockImplementation(() => {})
    const release = vi.spyOn(Input, 'releaseMouse').mockImplementation(() => {})

    held = true; pressedNow = true
    game.step(1 / 60)
    pressedNow = false
    // Still within a click's few pixels: no drag yet, the mouse stays free.
    x += 3; game.step(1 / 60)
    expect(capture).not.toHaveBeenCalled()
    x += 40; game.step(1 / 60)
    expect(capture).toHaveBeenCalledTimes(1)
    const camera = game.find('Orbit Camera')!
    expect(camera._viewCaptured).toBe(true)
    // While it is held, nothing gives the mouse back: not the camera, not the inspector or Measure.
    release.mockClear()
    x += 40; game.step(0.2)
    expect(release).not.toHaveBeenCalled()
    held = false; releasedNow = true
    game.step(1 / 60)
    releasedNow = false
    expect(camera._viewCaptured).toBe(false)
    expect(release).toHaveBeenCalled()
    expect(capture).toHaveBeenCalledTimes(1)
  })
})
