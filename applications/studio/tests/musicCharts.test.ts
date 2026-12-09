import { describe, it, expect } from 'vitest'
import { parseMusic, MusicPlayer, type MusicData, type MusicPlayerHost } from 'cleo'
import {
  addChart, addLane, addNote, duplicateChart, moveNotes, noteKey, removeChart, removeLane, removeNotes, renameChart,
  renameLane, setNoteLength, setNoteTag, snapBeat,
} from '../src/features/music/chartEdit'
import { bpmFromTaps, currentRun } from '../src/features/music/tapTempo'
import { beatOfPress, holdLength, laneOfKey, type RecordClock } from '../src/features/music/recordNotes'
import { previewTicks } from '../src/features/music/previewClicks'

// The music tab's chart editing (each edit a song in, a song out, parsed again as the tab does), tap tempo, recording
// by playing along, and the preview's metronome and assist ticks.

const song = (): MusicData => parseMusic({
  tempo: 120, beatsPerBar: 4,
  sections: [{ id: 'main', name: 'Main', startBar: 1, bars: 2, loop: true }],
  charts: [{ id: 'c', name: 'Easy', lanes: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c3', name: 'C' }], notes: [
    { beat: 0, lane: 0 }, { beat: 1, lane: 1 }, { beat: 2, lane: 2, length: 1 },
  ] }],
})
const notesOf = (m: MusicData) => parseMusic(m).charts![0].notes

describe('chart edits', () => {
  it('adds charts named by difficulty, renames, copies and removes them', () => {
    const { music, id } = addChart(song())
    expect(music.charts!.map(c => c.name)).toEqual(['Easy', 'Normal'])
    expect(music.charts![1].lanes).toHaveLength(4)
    const renamed = renameChart(music, id, 'Hard')
    expect(renamed.charts![1].name).toBe('Hard')
    const copied = duplicateChart(renamed, 'c')
    expect(copied.music.charts![2]).toMatchObject({ name: 'Easy copy', notes: song().charts![0].notes })
    expect(removeChart(copied.music, 'c').charts!.map(c => c.name)).toEqual(['Hard', 'Easy copy'])
  })

  it('adds a note, replacing one at the same beat and lane, and removes notes by key', () => {
    let m = addNote(song(), 'c', { beat: 1.5, lane: 0 })
    m = addNote(m, 'c', { beat: 1, lane: 1, length: 2 })
    expect(notesOf(m)).toEqual([
      { beat: 0, lane: 0 }, { beat: 1, lane: 1, length: 2 }, { beat: 1.5, lane: 0 }, { beat: 2, lane: 2, length: 1 },
    ])
    expect(notesOf(removeNotes(m, 'c', ['1.5:0', '0:0']))).toHaveLength(2)
  })

  it('moves notes in time and across lanes, kept in the lanes, a note landed on replaced', () => {
    const { music, keys } = moveNotes(song(), 'c', ['0:0', '1:1'], 1, 1)
    expect(keys).toEqual(['1:1', '2:2'])
    expect(notesOf(music)).toEqual([{ beat: 1, lane: 1 }, { beat: 2, lane: 2 }])
    const clamped = moveNotes(song(), 'c', ['2:2'], -5, 4)
    expect(clamped.keys).toEqual(['0:2'])
  })

  it('stretches a hold, makes a tap of it, and tags a note', () => {
    expect(notesOf(setNoteLength(song(), 'c', '0:0', 0.5))[0]).toEqual({ beat: 0, lane: 0, length: 0.5 })
    expect(notesOf(setNoteLength(song(), 'c', '2:2', 0))[2]).toEqual({ beat: 2, lane: 2 })
    expect(notesOf(setNoteTag(song(), 'c', '1:1', 'flick'))[1]).toEqual({ beat: 1, lane: 1, tag: 'flick' })
  })

  it('adds a lane, renames one, and removes one with its notes, moving the later ones up', () => {
    expect(addLane(song(), 'c').charts![0].lanes).toHaveLength(4)
    expect(renameLane(song(), 'c', 1, 'Snare').charts![0].lanes[1].name).toBe('Snare')
    const m = removeLane(song(), 'c', 1)
    expect(m.charts![0].lanes.map(l => l.name)).toEqual(['A', 'C'])
    expect(notesOf(m)).toEqual([{ beat: 0, lane: 0 }, { beat: 2, lane: 1, length: 1 }])
  })

  it('snaps beats to a grid of beat divisions', () => {
    expect(snapBeat(1.3, 4)).toBe(1.25)
    expect(snapBeat(1.3, 3)).toBeCloseTo(1.333333, 6)
    expect(snapBeat(0.74, 1)).toBe(1)
    expect(noteKey({ beat: 1.25, lane: 2 })).toBe('1.25:2')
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

describe('recording by playing along', () => {
  it('maps the number keys to lanes', () => {
    expect(laneOfKey('Digit1', 4)).toBe(0)
    expect(laneOfKey('Numpad4', 4)).toBe(3)
    expect(laneOfKey('Digit5', 4)).toBe(-1)
    expect(laneOfKey('KeyA', 4)).toBe(-1)
  })

  it('places a press at the beat heard, the calibration taken off, snapped', () => {
    const clock: RecordClock = {
      ctxAtPerf: ms => ms / 1000,          // the audio clock is performance time here
      songTimeAt: t => (t >= 1 ? t - 1 : null),
      beatAtSeconds: t => t * 2,           // 120 bpm
    }
    expect(beatOfPress(clock, 2270, 20, 4)).toBe(2.5)       // heard 1.25 s in = beat 2.5
    expect(beatOfPress(clock, 500, 0, 4)).toBeNull()
    expect(holdLength(2, 3.1, 4)).toBe(1)
    expect(holdLength(2, 2.1, 4)).toBe(0)
    expect(holdLength(2, null, 4)).toBe(0)
  })
})

describe('the preview ticks', () => {
  it('ticks every beat of what is scheduled, accenting bars, and every note of the chart', () => {
    const music = song()
    const host: MusicPlayerHost = {
      ctx: () => ({ currentTime: 0 } as unknown as BaseAudioContext),
      buffer: () => null, input: () => null,
    }
    const player = new MusicPlayer(music, host)
    player.play()                                         // no stems: the clock runs silent from 0.05
    const spans = player.timeline(0, 3)
    const ticks = previewTicks(music, spans, 0, 2.1, { metronome: true, assist: true, chart: music.charts![0] })
    const beats = ticks.filter(t => t.key.startsWith('m.'))
    expect(beats.map(t => +t.at.toFixed(3))).toEqual([0.05, 0.55, 1.05, 1.55, 2.05])
    expect(beats.map(t => t.accent)).toEqual([true, false, false, false, true])
    expect(ticks.filter(t => t.key.startsWith('n.')).map(t => +t.at.toFixed(3))).toEqual([0.05, 0.55, 1.05])
  })
})
