import { describe, it, expect } from 'vitest'
import { parseMusic, tempoMap, type MusicData } from 'cleo'
import {
  addMeterChange, addTempoChange, mapWithoutMeter, mapWithoutTempo, moveChanges, moveMeterChange, moveTempoChange, nearestBar,
  removeMeterChange, removeTempoChange, setMeterAt, setTempoAt,
} from '../src/features/music/tempoEdit'

// What the music tab's tempo lane does to the music, pure: tempo changes added, moved (their tempo kept), set and
// removed by their beat, meter changes by their bar, the opening tempo and meter set through beat 0 and bar 1, and where
// a dragged change is placed from.

const piece = (): MusicData => parseMusic({
  tempo: 120, beatsPerBar: 4,
  sections: [{ id: 'a', name: 'A', startBar: 1, bars: 8, loop: true }],
  tempoChanges: [{ beat: 16, bpm: 60 }],
  meterChanges: [{ bar: 5, beatsPerBar: 3 }],
})

describe('tempo changes', () => {
  it('adds one in order, no earlier than a quarter beat, one at the same beat taking the new tempo', () => {
    const m = parseMusic(addTempoChange(piece(), 8, 90))
    expect(m.tempoChanges).toEqual([{ beat: 8, bpm: 90 }, { beat: 16, bpm: 60 }])
    expect(parseMusic(addTempoChange(piece(), 0, 100)).tempoChanges![0]).toEqual({ beat: 0.25, bpm: 100 })
    expect(parseMusic(addTempoChange(piece(), 16, 100)).tempoChanges).toEqual([{ beat: 16, bpm: 100 }])
  })

  it('moves one, its tempo kept; sets one, or the opening tempo at beat 0; removes one', () => {
    expect(parseMusic(moveTempoChange(piece(), 16, 24)).tempoChanges).toEqual([{ beat: 24, bpm: 60 }])
    expect(moveTempoChange(piece(), 3, 24)).toEqual(piece())
    expect(parseMusic(setTempoAt(piece(), 16, 140)).tempoChanges).toEqual([{ beat: 16, bpm: 140 }])
    expect(setTempoAt(piece(), 0, 100).tempo).toBe(100)
    expect(parseMusic(removeTempoChange(piece(), 16)).tempoChanges).toBeUndefined()
  })

  it('places a dragged one on the map without it: what comes before it does not move', () => {
    // Without the change at 16, beat 20 is at 10 s (120 bpm throughout); with it, 16 beats at 120 then 4 at 60 = 12 s.
    expect(mapWithoutTempo(piece(), 16).secondsAtBeat(20)).toBeCloseTo(10, 9)
    expect(tempoMap(piece()).secondsAtBeat(20)).toBeCloseTo(12, 9)
  })
})

describe('meter changes', () => {
  it('adds one from bar 2, moves it (its meter kept), sets it or the opening meter at bar 1, removes it', () => {
    expect(parseMusic(addMeterChange(piece(), 1, 6)).meterChanges).toEqual([{ bar: 2, beatsPerBar: 6 }, { bar: 5, beatsPerBar: 3 }])
    expect(parseMusic(moveMeterChange(piece(), 5, 7)).meterChanges).toEqual([{ bar: 7, beatsPerBar: 3 }])
    expect(parseMusic(setMeterAt(piece(), 5, 7)).meterChanges).toEqual([{ bar: 5, beatsPerBar: 7 }])
    expect(setMeterAt(piece(), 1, 3).beatsPerBar).toBe(3)
    expect(parseMusic(removeMeterChange(piece(), 5)).meterChanges).toBeUndefined()
  })

  it('finds the bar nearest a moment, on the map without the one dragged', () => {
    const m = mapWithoutMeter(piece(), 5)                 // 4/4 throughout, 120 bpm to beat 16: a bar is 2 s there
    expect(nearestBar(m, 4.9)).toBe(3)
    expect(nearestBar(m, 5.1)).toBe(4)
    expect(nearestBar(m, 0)).toBe(1)
    expect(m.beatAtBar(6)).toBe(20)                       // the bars past bar 5 stay 4 beats long without the 3/4
  })
})

describe('several changes at once', () => {
  it('moves them all, none giving way to another that is moving too', () => {
    const m = addTempoChange(piece(), 8, 90)
    // One after the other, the change moved to beat 16 would take the place of the one there before it moved on.
    const both = parseMusic(moveChanges(m, [{ from: 8, to: 16 }, { from: 16, to: 24 }], [{ from: 5, to: 6 }]))
    expect(both.tempoChanges).toEqual([{ beat: 16, bpm: 90 }, { beat: 24, bpm: 60 }])
    expect(both.meterChanges).toEqual([{ bar: 6, beatsPerBar: 3 }])
    // One that is not there moves nothing.
    expect(parseMusic(moveChanges(piece(), [{ from: 4, to: 8 }], [])).tempoChanges).toEqual([{ beat: 16, bpm: 60 }])
  })
})
