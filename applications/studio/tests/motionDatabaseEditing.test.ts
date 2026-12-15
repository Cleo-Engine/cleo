import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { AnimationStateMachine, MotionDatabaseEntry } from 'cleo'
import { addSpan, clampSpan, moveSpan, normalizeSpans, removeSpan, snapToFrame, spansLength, withSpans } from '../src/features/motionDatabase/spans'
import { tagUse, tagUseText, unusedTagReason } from '../src/features/motionDatabase/tagUse'

// The motion database tab's Timeline edits an entry's stretches, and its Clips list marks tags nothing searches:
// both pure, pinned here.

const entry = (e: Partial<MotionDatabaseEntry> = {}): MotionDatabaseEntry => ({ clip: 'Walk', ...e })

describe('the Timeline\'s stretches', () => {
  it('keeps a span within the clip, in order, to the millisecond, and drops what is left of nothing', () => {
    expect(clampSpan([5, 2], 10)).toEqual([2, 5])
    expect(clampSpan([-1, 12], 10)).toEqual([0, 10])
    expect(clampSpan([1.23456, 2], 10)).toEqual([1.235, 2])
    expect(clampSpan([11, 12], 10)).toBeNull()
  })

  it('puts spans in order and merges the ones that overlap or touch', () => {
    expect(normalizeSpans([[6, 8], [1, 3], [2, 4], [4, 5]], 10)).toEqual([[1, 5], [6, 8]])
  })

  it('adds a span, merging it with what it overlaps', () => {
    const e = addSpan(entry({ ranges: [[1, 3]] }), 'ranges', [2, 6], 10)
    expect(e.ranges).toEqual([[1, 6]])
    expect(addSpan(entry(), 'exclude', [4, 5], 10).exclude).toEqual([[4, 5]])
  })

  it('moves only the dragged span while the drag lasts, and sorts and merges on release', () => {
    const e = entry({ ranges: [[1, 2], [5, 6]] })
    // Dragged past the other: during the drag the indices the lane draws by stay put.
    expect(moveSpan(e, 'ranges', 0, [7, 8], 10, false).ranges).toEqual([[7, 8], [5, 6]])
    expect(moveSpan(e, 'ranges', 0, [7, 8], 10, true).ranges).toEqual([[5, 6], [7, 8]])
    expect(moveSpan(e, 'ranges', 0, [4, 5.5], 10, true).ranges).toEqual([[4, 6]])
    expect(moveSpan(e, 'ranges', 9, [1, 2], 10, true)).toBe(e)
  })

  it('takes a span off, and the lane off the entry when it was the last (no ranges: the whole clip)', () => {
    const e = removeSpan(entry({ ranges: [[1, 2]], exclude: [[1.5, 1.6]] }), 'ranges', 0)
    expect('ranges' in e).toBe(false)
    expect(e.exclude).toEqual([[1.5, 1.6]])
    expect(withSpans(e, 'exclude', [])).toEqual({ clip: 'Walk' })
  })

  it('snaps to the capture\'s frames and sums lengths', () => {
    expect(snapToFrame(1.017, 10)).toBeCloseTo(1.0333, 3)
    expect(snapToFrame(12, 10)).toBe(10)
    expect(spansLength([[0, 1], [2, 4.5]])).toBe(3.5)
  })
})

describe('which tags are searched', () => {
  const machine = (states: any[], extra: Partial<AnimationStateMachine> = {}): AnimationStateMachine =>
    ({ parameters: [], transitions: [], states, ...extra }) as AnimationStateMachine
  const motion = (name: string, databaseId: string, tags?: string[]) => ({ name, clipName: '', loop: true, speed: 1, motion: { databaseId, ...(tags ? { tags } : {}) } })

  it('counts the states that play the database, in the base machine and its layers, and their styles', () => {
    const sm = machine([motion('Stand', 'db', ['walk', 'run']), motion('Other', 'elsewhere', ['crawl'])], {
      layers: [{ name: 'Upper', states: [motion('Vault', 'db', ['vault'])], transitions: [] } as any],
      styles: [{ name: 'Hurt', conditions: [], tags: { walk: ['hurt-walk'] } }],
    })
    const use = tagUse('db', [{ name: 'Locomotion', machine: sm }])
    expect([...use.byTag.keys()].sort()).toEqual(['hurt-walk', 'run', 'vault', 'walk'])
    expect(use.byTag.get('hurt-walk')).toEqual(['Locomotion: style Hurt'])
    expect(unusedTagReason('crawl', use)).toMatch(/never play/)
    expect(unusedTagReason('walk', use)).toBeNull()
    expect(tagUseText('walk', use)).toBe('Searched by Locomotion: Stand')
  })

  it('takes a state with no tags as searching every tag, and says when nothing plays the database', () => {
    const all = tagUse('db', [{ name: 'A', machine: machine([motion('Any', 'db')]) }])
    expect(unusedTagReason('anything', all)).toBeNull()
    const none = tagUse('db', [{ name: 'A', machine: machine([motion('Any', 'other')]) }, { name: 'B', machine: null }])
    expect(none.played).toBe(false)
    expect(unusedTagReason('walk', none)).toMatch(/No animator plays/)
  })
})

describe('the Timeline in the dock', () => {
  const DOCK = readFileSync(new URL('../src/features/layout/DockLayout.tsx', import.meta.url), 'utf8')
  it('shows the Clip Player\'s panel in a motion database tab, and drops the old tree that lacks it', () => {
    expect(DOCK).toMatch(/if \(mode === 'motionDatabase'\) hidden\.delete\('clipTimeline'\)/)
    expect(Number(/const LAYOUT_VERSION = (\d+)/.exec(DOCK)?.[1])).toBeGreaterThanOrEqual(41)
    expect(DOCK).toMatch(/version < 41\) delete saved\.layouts\.motionDatabase/)
  })
})
