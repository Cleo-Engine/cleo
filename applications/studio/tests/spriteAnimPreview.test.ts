import { describe, it, expect } from 'vitest'
import type { SpriteAnimationSet } from 'cleo'
import {
  createSpritePreview, resetSpritePreview, startPreviewClip, stepSpritePreview, syncSpritePreview,
} from '../src/utils/spriteAnimPreview'

// The tab's preview plays a set as an Animated Sprite does: the machine picks the state from the sliders, the clip
// steps its frames, a frame's events fire as it comes on screen, and a once-clip hands over to its follow-on.

const set = (): SpriteAnimationSet => ({
  id: 's', name: 's', defaultClip: 'idle',
  clips: [
    { name: 'idle', frames: [{ tile: 0 }, { tile: 1 }], fps: 10, loop: 'loop' },
    { name: 'run', frames: [{ tile: 4 }, { tile: 5, events: ['step'] }], fps: 10, loop: 'loop' },
    { name: 'attack', frames: [{ tile: 8, events: ['swing'] }, { tile: 9 }], fps: 10, loop: 'once', next: 'idle' },
  ],
  machine: {
    entry: 'idle',
    states: [{ name: 'idle', clip: 'idle' }, { name: 'run', clip: 'run', speed: 2 }, { name: 'attack', clip: 'attack' }],
    transitions: [
      { from: 'idle', to: 'run', condition: { param: 'speedX', op: 'gt', value: 0.1 } },
      { from: 'run', to: 'idle', condition: { param: 'speedX', op: 'lt', value: 0.1 } },
      { from: '*', to: 'attack', condition: { param: 'attack', op: 'trigger' } },
      { from: 'attack', to: 'idle', exitTime: 1 },
    ],
  },
})

describe('the sprite preview', () => {
  it('starts in the entry state and follows the sliders', () => {
    const s = set()
    const p = createSpritePreview()
    resetSpritePreview(p, s)
    expect([p.state, p.clip?.name]).toEqual(['idle', 'idle'])
    p.params.values.set('speedX', 1)
    stepSpritePreview(p, s, 0.01)
    expect([p.state, p.clip?.name]).toEqual(['run', 'run'])
    // The run state plays its clip twice as fast: 0.05 s is one 0.1 s frame.
    stepSpritePreview(p, s, 0.05)
    expect(p.head.frame).toBe(1)
    expect(p.fired.map(f => f.event)).toEqual(['step'])
  })

  it('takes a trigger once, and leaves a finished attack for idle', () => {
    const s = set()
    const p = createSpritePreview()
    resetSpritePreview(p, s)
    p.params.values.set('attack', true)
    stepSpritePreview(p, s, 0.01)
    expect(p.state).toBe('attack')
    expect(p.params.values.get('attack')).toBe(false)
    expect(p.fired.map(f => f.event)).toEqual(['swing'])
    stepSpritePreview(p, s, 0.5)
    expect(p.head.finished).toBe(true)
    stepSpritePreview(p, s, 0.01)
    expect(p.state).toBe('idle')
  })

  it('plays a clip on its own with the machine held, into its follow-on', () => {
    const s = set()
    const p = createSpritePreview()
    resetSpritePreview(p, s)
    p.state = null
    startPreviewClip(p, s, 'attack')
    stepSpritePreview(p, s, 0.25, false)
    expect(p.clip?.name).toBe('idle')
  })

  it('lowers the one-frame body triggers after the machine has read them', () => {
    const s = set()
    const p = createSpritePreview()
    resetSpritePreview(p, s)
    p.params.values.set('landed', true)
    stepSpritePreview(p, s, 0.01)
    expect(p.params.values.get('landed')).toBe(false)
  })
})

describe('an edit under the preview', () => {
  it('keeps its place in a clip that is still there, and restarts when its state is gone', () => {
    const s = set()
    const p = createSpritePreview()
    resetSpritePreview(p, s)
    stepSpritePreview(p, s, 0.15)
    expect(p.head.frame).toBe(1)
    const shorter: SpriteAnimationSet = { ...s, clips: s.clips.map(c => (c.name === 'idle' ? { ...c, frames: c.frames.slice(0, 1), fps: 5 } : c)) }
    syncSpritePreview(p, shorter)
    expect(p.clip).toBe(shorter.clips[0])
    expect(p.head.frame).toBe(0)
    const renamed: SpriteAnimationSet = { ...s, machine: { ...s.machine!, entry: 'stand', states: s.machine!.states.map(st => (st.name === 'idle' ? { ...st, name: 'stand' } : st)) } }
    syncSpritePreview(p, renamed)
    expect(p.state).toBe('stand')
  })
})
