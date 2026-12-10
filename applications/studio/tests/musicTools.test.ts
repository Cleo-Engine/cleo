import { describe, it, expect } from 'vitest'
import { parseMusic, MusicPlayer, type MusicData, type MusicPlayerHost } from 'cleo'
import { snapBeat } from '../src/features/music/eventEdit'
import { bpmFromTaps, currentRun } from '../src/features/music/tapTempo'
import { metronomeTicks } from '../src/features/music/previewClicks'

// The music tab's tools: the beat grid events snap to, tap tempo, and the preview's metronome.

const piece = (): MusicData => parseMusic({
  tempo: 120, beatsPerBar: 4,
  sections: [{ id: 'main', name: 'Main', startBar: 1, bars: 2, loop: true }],
})

describe('the beat grid', () => {
  it('snaps beats to a grid of beat divisions', () => {
    expect(snapBeat(1.3, 4)).toBe(1.25)
    expect(snapBeat(1.3, 3)).toBeCloseTo(1.333333, 6)
    expect(snapBeat(0.74, 1)).toBe(1)
  })
})

describe('tap tempo', () => {
  it('reads the median gap of the last run of taps', () => {
    expect(bpmFromTaps([0, 500, 1000, 1500])).toBe(120)
    expect(bpmFromTaps([0, 500, 1010, 1500, 2000, 2700])).toBe(120)       // one late tap does not throw it
    expect(bpmFromTaps([0, 500])).toBeNull()
    expect(currentRun([0, 500, 1000, 5000, 5600])).toEqual([5000, 5600])  // a long pause starts over
  })
})

describe('the metronome', () => {
  it('ticks every beat of what is scheduled, accenting bars', () => {
    const music = piece()
    const host: MusicPlayerHost = {
      ctx: () => ({ currentTime: 0 } as unknown as BaseAudioContext),
      buffer: () => null, input: () => null,
    }
    const player = new MusicPlayer(music, host)
    player.play()                                         // no stems: the clock runs silent from 0.05
    const ticks = metronomeTicks(music, player.timeline(0, 3), 0, 2.1)
    expect(ticks.map(t => +t.at.toFixed(3))).toEqual([0.05, 0.55, 1.05, 1.55, 2.05])
    expect(ticks.map(t => t.accent)).toEqual([true, false, false, false, true])
  })
})
