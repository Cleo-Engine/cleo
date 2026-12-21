import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { AnimationStateMachine, MotionDatabaseEntry } from 'cleo'
import { addSpan, addToLane, clampSpan, isTagLane, isValueLane, laneSpans, stretchTagSeconds, stretchTags, tagLane, moveInLane, moveSpan, normalizeSpans, removeFromLane, removeSpan, setLaneValue, settleLanes, shiftPicked, snapToFrame, spansLength, withSpans, withWholeValue } from '../src/features/motionDatabase/spans'
import { parseMotionDatabaseAsset } from '../src/utils/motionDatabases'
import { tagUse, tagUseText, unusedTagReason } from '../src/features/motionDatabase/tagUse'

// The motion database tab's Timeline edits an entry's stretches, and its Clips list marks tags nothing searches:
// both pure, pinned here.

const entry = (e: Partial<MotionDatabaseEntry> = {}): MotionDatabaseEntry => ({ clip: 'Walk', ...e })

describe('stretch tags on the Timeline', () => {
  it('is a lane of plain stretches per tag, kept in the entry\'s tagSpans', () => {
    const walk = tagLane('walk')
    expect(isTagLane(walk)).toBe(true)
    expect(isValueLane(walk)).toBe(false)
    const e = addToLane(addToLane(entry(), walk, [0, 2], 10), tagLane('crouch'), [4, 6], 10)
    expect(e.tagSpans).toEqual({ walk: [[0, 2]], crouch: [[4, 6]] })
    // Overlapping stretches of one tag merge, as ranges do.
    expect(addToLane(e, walk, [1.5, 3], 10).tagSpans?.walk).toEqual([[0, 3]])
    expect(laneSpans(e, walk)).toEqual([[0, 2]])
    expect(stretchTags(e)).toEqual(['walk', 'crouch'])
    expect(stretchTagSeconds(addToLane(e, walk, [5, 6], 10), 'walk')).toBe(3)
  })

  it('moves, drops and clears a tag\'s stretches, and takes an empty tag off', () => {
    const e = entry({ tags: ['take'], tagSpans: { walk: [[0, 2], [5, 6]], crouch: [[3, 4]] } })
    expect(moveInLane(e, tagLane('walk'), 1, [1, 2.5], 10, true).tagSpans?.walk).toEqual([[0, 2.5]])
    expect(removeFromLane(e, tagLane('crouch'), [0]).tagSpans).toEqual({ walk: [[0, 2], [5, 6]] })
    expect(withSpans(withSpans(e, tagLane('walk'), []), tagLane('crouch'), [])).toEqual({ clip: 'Walk', tags: ['take'] })
    // Moved with stretches of other lanes, by Ctrl + click.
    const { entry: moved } = shiftPicked(e, [{ lane: tagLane('crouch'), index: 0 }, { lane: 'ranges', index: 0 }], 1, 10)
    expect(moved.tagSpans?.crouch).toEqual([[4, 5]])
  })
})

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
      styles: [{ name: 'Hurt', conditions: [], tags: { walk: ['hurt-walk'] } }, { name: 'Standing', conditions: [], searchTags: ['idle'] }],
    })
    const use = tagUse('db', [{ name: 'Locomotion', machine: sm }])
    expect([...use.byTag.keys()].sort()).toEqual(['hurt-walk', 'idle', 'run', 'vault', 'walk'])
    expect(use.byTag.get('idle')).toEqual(['Locomotion: style Standing'])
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

describe('the lanes that carry numbers, and several stretches at once', () => {
  it('keeps a bias or a value with its stretch, unmerged, and edits it', () => {
    let e = addToLane(entry(), 'bias', [2, 3], 10, 0.5)
    e = addToLane(e, 'bias', [1, 2.5], 10, -0.2)
    expect(e.bias).toEqual([[1, 2.5, -0.2], [2, 3, 0.5]])
    e = setLaneValue(e, 'bias', 1, 1)
    expect(e.bias![1]).toEqual([2, 3, 1])
    e = moveInLane(e, 'bias', 0, [5, 6.5], 10, true)
    expect(e.bias).toEqual([[2, 3, 1], [5, 6.5, -0.2]])
    expect('bias' in removeFromLane(e, 'bias', [0, 1])).toBe(false)
  })

  it('gives an attribute stretches, which take the place of a whole-clip value', () => {
    let e = withWholeValue(entry(), 'slope', 8)
    expect(e.values).toEqual({ slope: 8 })
    expect(laneSpans(e, 'value:slope')).toEqual([])
    e = addToLane(e, 'value:slope', [1, 2], 10, 12)
    expect(e.values).toEqual({ slope: [[1, 2, 12]] })
    expect(withWholeValue(e, 'slope', null)).toEqual({ clip: 'Walk' })
  })

  it('merges a no-entry or play-through lane like the ranges', () => {
    const e = addToLane(addToLane(entry(), 'playThrough', [1, 2], 10), 'playThrough', [1.5, 3], 10)
    expect(e.playThrough).toEqual([[1, 3]])
    expect(addToLane(entry(), 'noEntry', [4, 5], 10).noEntry).toEqual([[4, 5]])
  })

  it('moves picked stretches together, held inside the clip, and follows them once settled', () => {
    const e = entry({ ranges: [[1, 2], [4, 5]], bias: [[3, 3.5, 1]] })
    const picks = [{ lane: 'ranges' as const, index: 1 }, { lane: 'bias' as const, index: 0 }]
    // Asked 9 s on, the group stops where its last stretch meets the clip's end (10).
    const moved = shiftPicked(e, picks, 9, 10)
    expect(moved.entry.ranges).toEqual([[1, 2], [9, 10]])
    expect(moved.entry.bias).toEqual([[8, 8.5, 1]])
    // A group moved onto the first range merges with it once settled, and the picks follow.
    const onto = shiftPicked(e, picks, -2.5, 10)
    const settled = settleLanes(onto.entry, ['ranges', 'bias'], 10)
    expect(settled.ranges).toEqual([[1, 2.5]])
    expect(onto.followed(settled)).toEqual([{ lane: 'ranges', index: 0 }, { lane: 'bias', index: 0 }])
  })

  it('keeps what an entry carries when the database is read back', () => {
    const a = parseMotionDatabaseAsset({ id: 'db', name: 'Db', rigId: 'r', database: {
      attributes: [{ name: 'slope', scale: 10 }],
      entries: [{ clip: 'Walk', bias: [[0, 1, 0.5], [1, 2]], noEntry: [[0, 1]], playThrough: [[2, 3]], values: { slope: [[0, 1, 5]], stairs: 1, bad: 'x' } }],
    } })!
    expect(a.database.entries[0]).toEqual({ clip: 'Walk', bias: [[0, 1, 0.5]], noEntry: [[0, 1]], playThrough: [[2, 3]], values: { slope: [[0, 1, 5]], stairs: 1 } })
    expect(a.database.attributes).toEqual([{ name: 'slope', scale: 10 }])
  })
})
