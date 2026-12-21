import { describe, expect, it } from 'vitest'
import type { AnimationStateMachine, AnimationStyle } from 'cleo'
import {
  addStyle, machineMotionTags, machineSearchedTags, machineSetDatabases, moveStyle, patchStyle, removeStyle, renameSwap, styleCondition,
  styleSummary, withClipSwap, withTagSwap,
} from '../src/features/animation/styles'

// The Parameters panel's Styles section, pure: a list edited by name, order (the first whose conditions hold plays),
// conditions as a tree, and what each swaps.

const hurt: AnimationStyle = { name: 'Hurt', conditions: [{ param: 'Injured', op: 'true' }] }

describe('animator styles, edited', () => {
  it('adds styles under names not taken, reorders and removes them', () => {
    let list = addStyle([])
    list = addStyle(list)
    expect(list.map(s => s.name)).toEqual(['Style', 'Style 2'])
    list = moveStyle(list, 1, -1)
    expect(list.map(s => s.name)).toEqual(['Style 2', 'Style'])
    expect(moveStyle(list, 0, -1).map(s => s.name)).toEqual(['Style 2', 'Style'])
    expect(removeStyle(list, 0).map(s => s.name)).toEqual(['Style'])
  })

  it('edits its conditions as a tree, the tree taking the flat list\'s place', () => {
    expect(styleCondition(hurt)).toEqual({ op: 'and', children: [{ param: 'Injured', op: 'true' }] })
    const next = patchStyle([hurt], 0, { condition: { op: 'or', children: [] } })[0]
    expect(next.condition).toEqual({ op: 'or', children: [] })
    expect(next.conditions).toBeUndefined()
    expect(patchStyle([{ ...hurt, blendTime: 0.3 }], 0, { blendTime: undefined })[0]).not.toHaveProperty('blendTime')
  })

  it('swaps tags and clips, dropping a swap that swaps nothing', () => {
    let st = withTagSwap(hurt, 'walk', ['hurt-walk', 'limp'])
    st = withClipSwap(st, 'Idle', 'Hurt Idle')
    expect(st.tags).toEqual({ walk: ['hurt-walk', 'limp'] })
    expect(st.clips).toEqual({ Idle: 'Hurt Idle' })
    expect(styleSummary(st)).toBe('swaps 1 tag and 1 clip')
    expect(withTagSwap(st, 'walk', [])).not.toHaveProperty('tags')
    expect(withClipSwap(st, 'Idle', 'Idle')).not.toHaveProperty('clips')
    expect(renameSwap(st.clips, 'Idle', 'Stand')).toEqual({ Stand: 'Hurt Idle' })
    expect(styleSummary(hurt)).toBe('swaps nothing yet')
  })

  it('offers the tags the motion states search, and every tag of the databases they play', () => {
    const sm = {
      parameters: [], transitions: [], events: [],
      states: [{ name: 'Stand', clipName: '', loop: true, speed: 1, motion: { databaseId: 'db', tags: ['walk', 'run'] } }],
      layers: [{ name: 'Upper', states: [{ name: 'Rest', clipName: 'Idle', loop: true, speed: 1 }], transitions: [] }],
    } as unknown as AnimationStateMachine
    const db = { id: 'db', name: 'Moves', database: { entries: [{ clip: 'A', tags: ['walk', 'run'] }, { clip: 'B', tags: ['hurt-walk'] }] } } as any
    expect(machineSearchedTags(sm)).toEqual(['walk', 'run'])
    expect(machineMotionTags(sm, [db, { ...db, id: 'other', database: { entries: [{ clip: 'C', tags: ['swim'] }] } }]).sort()).toEqual(['hurt-walk', 'run', 'walk'])
  })

  it('offers the databases the motion states search as sets, and says which a style searches', () => {
    const asset = (id: string, name: string) => ({ id, name, rigId: 'r', database: { entries: [] } }) as any
    const sm = {
      parameters: [], transitions: [],
      states: [
        { name: 'Ground', clipName: '', loop: true, speed: 1, motion: { databaseId: 'a', databaseIds: ['a', 'b'] } },
        { name: 'Air', clipName: '', loop: false, speed: 1, motion: { databaseId: 'c', databaseIds: ['c', 'b'] } },
        { name: 'Alone', clipName: '', loop: true, speed: 1, motion: { databaseId: 'd' } },
      ],
    } as unknown as AnimationStateMachine
    expect(machineSetDatabases(sm, [asset('a', 'Idle'), asset('b', 'Walk'), asset('c', 'Jumps'), asset('d', 'Solo')])).toEqual(['Idle', 'Walk', 'Jumps'])
    expect(styleSummary({ name: 'Idle', databases: ['Idle', 'Jumps'] })).toBe('searches Idle, Jumps')
    expect(styleSummary({ name: 'Hurt', databases: ['Idle'], tags: { walk: ['hurt'] } })).toBe('searches Idle; swaps 1 tag')
    expect(styleSummary({ name: 'Stand', searchTags: ['idle', 'stop'] })).toBe('searches idle, stop')
  })
})
