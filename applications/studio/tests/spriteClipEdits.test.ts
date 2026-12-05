import { describe, it, expect } from 'vitest'
import type { SpriteAnimationSet } from 'cleo'
import { buildSpriteAnimAsset } from '../src/utils/spriteAnimAssets'
import {
  addClip, addState, addTransition, duplicateClip, frameAtTime, frameStarts, insertFrames, moveClip, moveFrames,
  moveTransition, patchClip, patchFrames, placeStates, removeClip, removeFrames, removeStates, removeTransitions,
  renameClip, renameState, setDefaultClip, setEntryState, uniqueName,
} from '../src/utils/spriteClipEdits'

// Editing a sprite animation: clips and frames, and the machine with its graph. Names are the references between
// them, so a rename or a removal leaves nothing pointing at what is gone.

const set = (): SpriteAnimationSet => ({
  id: 'a', name: 'a', defaultClip: 'idle',
  clips: [
    { name: 'idle', frames: [{ tile: 0 }, { tile: 1 }], fps: 4, loop: 'loop' },
    { name: 'attack', frames: [{ tile: 8 }, { tile: 9 }, { tile: 10 }], fps: 10, loop: 'once', next: 'idle' },
  ],
  machine: {
    entry: 'idle',
    states: [{ name: 'idle', clip: 'idle' }, { name: 'swing', clip: 'attack' }],
    transitions: [{ from: 'idle', to: 'swing' }, { from: 'swing', to: 'idle', exitTime: 1 }, { from: '*', to: 'swing' }, { from: 'idle', to: 'idle' }],
  },
})
const asset = () => ({ ...buildSpriteAnimAsset('K', null, set()), layout: { idle: [0, 0] as [number, number], swing: [200, 0] as [number, number] } })

describe('clips', () => {
  it('get a name nobody has', () => {
    expect(uniqueName('run', ['run', 'run 2'])).toBe('run 3')
    expect(uniqueName('  ', [])).toBe('clip')
    expect(addClip(asset(), 'idle', [3, 4]).set.clips[2]).toEqual({ name: 'idle 2', frames: [{ tile: 3 }, { tile: 4 }], fps: 8, loop: 'loop' })
  })

  it('are renamed everywhere they are played from', () => {
    const out = renameClip(asset(), 'idle', 'rest').set
    expect(out.defaultClip).toBe('rest')
    expect(out.clips.map(c => c.name)).toEqual(['rest', 'attack'])
    expect(out.clips[1].next).toBe('rest')
    expect(out.machine!.states[0].clip).toBe('rest')
    const a = asset()
    expect(renameClip(a, 'idle', 'attack')).toBe(a)
    expect(renameClip(a, 'idle', ' ')).toBe(a)
  })

  it('are removed without leaving a state, a follow-on or the default on them; never the last', () => {
    const out = removeClip(asset(), 'idle').set
    expect(out.defaultClip).toBe('attack')
    expect(out.clips[0].next).toBeUndefined()
    expect(out.machine!.states[0].clip).toBe('attack')
    const one = removeClip(asset(), 'attack')
    expect(removeClip(one, 'idle')).toBe(one)
  })

  it('are copied next to themselves without the follow-on, moved, and made the default', () => {
    const dup = duplicateClip(asset(), 'attack').set.clips
    expect(dup.map(c => c.name)).toEqual(['idle', 'attack', 'attack 2'])
    expect(dup[2].next).toBeUndefined()
    expect(moveClip(asset(), 'attack', 0).set.clips.map(c => c.name)).toEqual(['attack', 'idle'])
    expect(setDefaultClip(asset(), 'attack').set.defaultClip).toBe('attack')
  })

  it('drop a speed of 1, a follow-on to themselves, and a field set to nothing', () => {
    const c = patchClip(asset(), 'attack', { speed: 1, next: 'attack', pivot: [0.5, 0] }).set.clips[1]
    expect(c.speed).toBeUndefined()
    expect(c.next).toBeUndefined()
    expect(c.pivot).toEqual([0.5, 0])
    expect(patchClip(asset(), 'attack', { next: undefined }).set.clips[1].next).toBeUndefined()
  })
})

describe('frames', () => {
  it('start one after another, each for its own time or the clip’s', () => {
    const clip = patchFrames(asset(), 'idle', [0], { duration: 0.5 }).set.clips[0]
    expect(frameStarts(clip)).toEqual([0, 0.5, 0.75])
    expect(frameAtTime(clip, 0.49)).toBe(0)
    expect(frameAtTime(clip, 0.5)).toBe(1)
    expect(frameAtTime(clip, 9)).toBe(1)
  })

  it('are added, removed and moved as a block in order', () => {
    const a = insertFrames(asset(), 'attack', [20, 21], 1)
    expect(a.set.clips[1].frames.map(f => f.tile)).toEqual([8, 20, 21, 9, 10])
    expect(removeFrames(a, 'attack', [0, 4]).set.clips[1].frames.map(f => f.tile)).toEqual([20, 21, 9])
    expect(moveFrames(a, 'attack', [3, 1], 0).set.clips[1].frames.map(f => f.tile)).toEqual([20, 9, 8, 21, 10])
    expect(moveFrames(a, 'attack', [0], 5).set.clips[1].frames.map(f => f.tile)).toEqual([20, 21, 9, 10, 8])
  })

  it('go back to the clip’s rate at its own frame time, and lose empty events and hitboxes', () => {
    const f = patchFrames(asset(), 'idle', [0, 1], { duration: 0.25, events: [], hitboxes: [] }).set.clips[0].frames
    expect(f).toEqual([{ tile: 0 }, { tile: 1 }])
    expect(patchFrames(asset(), 'idle', [1], { events: ['step'] }).set.clips[0].frames[1]).toEqual({ tile: 1, events: ['step'] })
  })
})

describe('the machine', () => {
  it('names a new state after its clip, and makes the first the entry', () => {
    const bare = buildSpriteAnimAsset('B')
    const one = addState(bare, 'idle', [5, 5])
    expect(one.set.machine).toEqual({ entry: 'idle', states: [{ name: 'idle', clip: 'idle' }], transitions: [] })
    expect(one.layout).toEqual({ idle: [5, 5] })
    expect(addState(one, 'idle').set.machine!.states[1].name).toBe('idle 2')
  })

  it('renames a state through its transitions, the entry and the graph', () => {
    const out = renameState(asset(), 'idle', 'stand')
    expect(out.set.machine!.entry).toBe('stand')
    expect(out.set.machine!.transitions.map(t => [t.from, t.to])).toEqual([['stand', 'swing'], ['swing', 'stand'], ['*', 'swing'], ['stand', 'stand']])
    expect(out.layout).toEqual({ stand: [0, 0], swing: [200, 0] })
    const a = asset()
    expect(renameState(a, 'idle', '*')).toBe(a)
  })

  it('removes states with their transitions; with none left the set has no machine', () => {
    const out = removeStates(asset(), ['idle'])
    expect(out.set.machine).toEqual({ entry: 'swing', states: [{ name: 'swing', clip: 'attack' }], transitions: [{ from: '*', to: 'swing' }] })
    expect(out.layout).toEqual({ swing: [200, 0] })
    const none = removeStates(out, ['swing'])
    expect(none.set.machine).toBeUndefined()
    expect(none.layout).toBeUndefined()
  })

  it('joins states, never into Any State or itself, and orders the ways out of one state', () => {
    const a = asset()
    expect(addTransition(a, 'swing', '*')).toBe(a)
    expect(addTransition(a, 'swing', 'swing')).toBe(a)
    expect(addTransition(a, '*', 'idle').set.machine!.transitions.at(-1)).toEqual({ from: '*', to: 'idle' })
    // idle's ways out are 0 and 3: moving 0 down swaps it with 3, past the others.
    const moved = moveTransition(a, 0, 1).set.machine!.transitions
    expect(moved.map(t => `${t.from}>${t.to}`)).toEqual(['idle>idle', 'swing>idle', '*>swing', 'idle>swing'])
    expect(moveTransition(a, 1, 1)).toBe(a)
    expect(removeTransitions(a, [0, 2]).set.machine!.transitions).toHaveLength(2)
  })

  it('moves the entry and the states on the graph', () => {
    expect(setEntryState(asset(), 'swing').set.machine!.entry).toBe('swing')
    expect(placeStates(asset(), [{ id: 'idle', x: 10.4, y: -3.6 }]).layout).toEqual({ idle: [10, -4], swing: [200, 0] })
  })
})
