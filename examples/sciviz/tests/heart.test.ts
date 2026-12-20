// The Heart scene, played headless (cleo/testing openProject): the panel drives the Volume Scan node, the probe reads
// the scan, labels pin to it, and the tool strip switches between the tools. Every control is used the way a click
// uses it (press(), toggle(), setValueFromFraction()), so what is tested is the scene as a player meets it.

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { Events, Logger, type UIButtonNode, type UISliderNode, type UIToggleNode, type VolumeScanNode } from 'cleo'
import { openProject, type TestGame } from 'cleo/testing'
import { dataReady } from '@tools/exampleKit/testKit'

describe.skipIf(!dataReady())('the Heart scene', { timeout: 300_000 }, () => {
  let game: TestGame
  const errors: string[] = []
  let spy: ReturnType<typeof vi.spyOn>
  const heart = () => game.find<VolumeScanNode>('Heart')!
  const panel = () => game.find('Heart Panel')!
  const control = <T>(name: string) => panel().find(name) as T

  beforeAll(async () => {
    spy = vi.spyOn(Logger, 'error').mockImplementation((message: unknown) => { errors.push(String(message)) })
    game = await openProject({ scene: 'Heart' })
    game.step(0.5)
  }, 300_000)
  afterAll(() => { game?.dispose(); spy?.mockRestore() })

  it('shows the first of the twenty cases, life size', () => {
    const h = heart()
    expect(h.volumeSequence).toHaveLength(20)
    expect(h.volumeId).toBe(h.volumeSequence[0])
    expect([...h.scale]).toEqual([1, 1, 1])
    expect(panel().caseNames[0]).toBe('la_003')
  })

  it('steps through the cases, and plays through them', () => {
    const h = heart()
    control<UIButtonNode>('Next Case').press()
    expect(h.volumeId).toBe(h.volumeSequence[1])
    control<UIButtonNode>('Previous Case').press()
    control<UIButtonNode>('Previous Case').press()
    expect(h.volumeId).toBe(h.volumeSequence[19])
    control<UIToggleNode>('Play Cases').toggle()
    expect(h.animate).toBe(true)
    expect(h.scansPerSecond).toBe(2)
    control<UIButtonNode>('Next Case').press()
    expect(h.animate).toBe(false)
  })

  it('draws the scan as tissue, its brightest values or its surface, in a colour map', () => {
    const h = heart()
    control<UIButtonNode>('Mode/Surface').press()
    expect(h.mode).toBe('surface')
    control<UIButtonNode>('Mode/Brightest').press()
    expect(h.mode).toBe('brightest')
    const before = JSON.stringify(h.transfer)
    control<UIButtonNode>('Colour Map/Hot Iron').press()
    expect(JSON.stringify(h.transfer)).not.toBe(before)
    control<UIButtonNode>('Mode/Tissue').press()
    expect(h.mode).toBe('tissue')
  })

  it('takes a window of its own, and gives the scan its own back', () => {
    const h = heart()
    expect(h.windowFromAsset).toBe(true)
    control<UISliderNode>('Window Width').setValueFromFraction(0.25)
    expect(h.windowFromAsset).toBe(false)
    control<UIToggleNode>('Auto Window').toggle()
    expect(h.windowFromAsset).toBe(true)
  })

  it('slices the scan on three planes, and hides the scan behind them', () => {
    const h = heart()
    control<UIToggleNode>('Axial').toggle()
    control<UISliderNode>('Axial At').setValueFromFraction(0.25)
    control<UIToggleNode>('Sagittal').toggle()
    control<UIToggleNode>('Show Scan').toggle()
    expect(h.axialShown).toBe(true)
    expect(h.axial).toBeCloseTo(0.25, 5)
    expect(h.sagittalShown).toBe(true)
    expect(h.coronalShown).toBe(false)
    expect(h.volumeShown).toBe(false)
    control<UIToggleNode>('Show Scan').toggle()
  })

  it('shows its labels, or only them, in a colour of the panel', () => {
    const h = heart()
    control<UIToggleNode>('Only Labelled').toggle()
    expect(h.unlabelledShown).toBe(false)
    control<UISliderNode>('Label Opacity').setValueFromFraction(1)
    expect(h.labelOpacity).toBeCloseTo(1, 5)
    control<UIToggleNode>('Show Labels').toggle()
    expect(h.labelsShown).toBe(false)
  })

  it('switches tools: the probe reads, Label pins, and back', () => {
    const seen: string[] = []
    const off = Events.on('viewer:Tool', (name: string) => seen.push(name))
    const strip = game.find('Tool Strip')!
    ;(strip.find('Label') as UIButtonNode).press()
    game.step(0.1)
    expect(strip.tool).toBe('label')
    ;(strip.find('Probe') as UIButtonNode).press()
    game.step(0.1)
    expect(strip.tool).toBe('')
    off()
    expect(seen).toEqual(['label', ''])
  })

  it('reads the scan under a point, in millimetres from its middle', () => {
    const reading = game.find('Probe')!.read({ node: heart(), point: [0.01, 0, 0], distance: 0.5 })
    expect(reading.title).toBe('Heart')
    expect(reading.lines.at(-1)).toBe('At   10.0, 0.0, 0.0 mm')
  })

  it('pins labels where they are put, names them and takes them away', () => {
    const notes = game.find('Annotations')!
    const first = notes.addLabel([0, 0.01, 0], 'Heart', 'Left atrium')
    const second = notes.addLabel([0.02, 0, 0], 'Heart', 'Aorta')
    game.step(0.1)
    expect(notes.labels.map((l: any) => [l.number, l.name])).toEqual([[1, 'Left atrium'], [2, 'Aorta']])
    const pin = game.scene.findNode('Label 1')!
    expect([...pin.worldPosition].map(v => +v.toFixed(3))).toEqual([0, 0.01, 0])
    expect(pin.find('Name')!.text).toBe('Left atrium')
    notes.renameLabel(first.number, 'LA')
    expect(pin.find('Name')!.text).toBe('LA')
    notes.removeLabel(second.number)
    game.step(0.1)
    expect(notes.labels).toHaveLength(1)
    expect(game.scene.findNode('Label 2')).toBeUndefined()
    expect(notes.find('Label List')!.entries).toHaveLength(1)
  })

  it('logged no error', () => {
    expect(errors).toEqual([])
  })
})
