import { describe, expect, it } from 'vitest'
import { playLabel, saveLabel, selectionLabel, timeScaleText } from '../src/features/statusBar/statusLabels'

// What Studio's own bottom-bar items say. Each says nothing when it has nothing to say: the bar never shows an idle
// "Ready".

describe("the bottom bar's save item", () => {
  it('says nothing when everything is saved and no save ran lately', () => {
    expect(saveLabel('idle', [])).toBeNull()
  })

  it('shows a save under way, its outcome, then the unsaved tabs', () => {
    expect(saveLabel('saving', ['Level 1'])).toMatchObject({ text: 'Saving…', tone: 'busy' })
    expect(saveLabel('saved', [])).toMatchObject({ text: 'Saved', tone: 'good' })
    expect(saveLabel('error', ['Level 1'])).toMatchObject({ text: 'Save failed', tone: 'bad' })
    // "Saved" while edits are still unsaved (a tab saved, others not) would mislead: the count wins.
    expect(saveLabel('saved', ['Crate'])).toMatchObject({ text: '1 unsaved', tone: 'normal' })
    const many = saveLabel('idle', Array.from({ length: 12 }, (_, i) => `Tab ${i}`))
    expect(many?.text).toBe('12 unsaved')
    expect(many?.title).toContain('Tab 9, and 2 more')
  })
})

describe("the bottom bar's play item", () => {
  it('says nothing while no application runs', () => {
    expect(playLabel({ phase: 'stopped' })).toBeNull()
    expect(playLabel({ phase: 'stopped', window: { status: 'idle' } })).toBeNull()
  })

  it('tells Play, Simulate and Pause apart, with the time scale when it is not real time', () => {
    expect(playLabel({ phase: 'playing', timeScale: 1 })).toMatchObject({ text: 'Playing', tone: 'good' })
    expect(playLabel({ phase: 'simulating' })).toMatchObject({ text: 'Simulating', tone: 'good' })
    expect(playLabel({ phase: 'paused', simulating: true })?.title).toContain('Simulate is paused')
    expect(playLabel({ phase: 'playing', timeScale: 0.5 })).toMatchObject({ text: 'Playing ×0.5' })
    expect(playLabel({ phase: 'paused', timeScale: 0.25 })?.text).toBe('Paused ×0.25')
    expect(timeScaleText(2)).toBe('×2')
    expect(timeScaleText(1 / 3)).toBe('×0.33')
  })

  it('follows an application in its own window, a breakpoint first', () => {
    expect(playLabel({ phase: 'stopped', window: { status: 'running', scene: 'Dungeon' } })?.text).toBe('In window · Dungeon')
    expect(playLabel({ phase: 'stopped', window: { status: 'paused' } })?.text).toBe('Paused in window')
    expect(playLabel({ phase: 'stopped', window: { status: 'running', rebuilding: true } })).toMatchObject({ tone: 'busy' })
    expect(playLabel({ phase: 'stopped', window: { status: 'starting' } })?.text).toBe('Starting the application…')
    expect(playLabel({ phase: 'stopped', window: { status: 'failed' } })).toMatchObject({ tone: 'bad' })
    expect(playLabel({ phase: 'stopped', window: { status: 'running' }, stoppedInDebugger: true })?.text).toBe('Stopped at a breakpoint')
  })
})

describe("the bottom bar's selection item", () => {
  it('says nothing with nothing selected, a name for one node, and a count with the primary for several', () => {
    expect(selectionLabel([])).toBeNull()
    expect(selectionLabel(['Crate'])).toMatchObject({ text: 'Crate' })
    const several = selectionLabel(['Crate', 'Barrel', 'Lamp'])
    expect(several?.text).toBe('3 selected · Crate')
    expect(several?.title).toContain('the inspector shows Crate')
    expect(selectionLabel(Array.from({ length: 14 }, (_, i) => `Node ${i}`))?.title).toContain('…and 4 more')
  })
})
