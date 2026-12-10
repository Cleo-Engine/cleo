import { describe, it, expect } from 'vitest'
import { parseMusic, type MusicData } from 'cleo'
import { duplicateEvents, eventAt, eventKey, eventsSpan, setEventStart } from '../src/features/music/eventEdit'
import {
  barAfterSections, duplicateSection, loopBarsOf, removeSection, setSectionLoop, setSectionLoopBars, setStartSection,
} from '../src/features/music/sectionEdit'

// What the music tab's menus and keys do to the music, pure: an event's start dragged (its end kept), events
// duplicated after themselves, and its sections duplicated, removed (with the moves that name them), made the start,
// looped or not, and looped over part of their bars.

const piece = (): MusicData => parseMusic({
  tempo: 120, beatsPerBar: 4, start: 'intro',
  sections: [
    { id: 'intro', name: 'Intro', startBar: 1, bars: 2, loop: false, next: 'main' },
    { id: 'main', name: 'Main', startBar: 3, bars: 4, loop: true },
  ],
  transitions: [{ id: 't1', from: 'main', to: 'intro', at: 'bar', fade: 0 }],
  eventTracks: [
    { id: 'l', name: 'Lights', channel: 'lights', events: [{ beat: 2, name: 'Strobe', length: 2 }, { beat: 6, name: 'Flash' }] },
  ],
})

describe('events', () => {
  it('moves a start and keeps the end, its key following it', () => {
    const m = piece()
    const key = eventKey('l', { beat: 2, name: 'Strobe' })
    const r = setEventStart(m, key, 3, 1)
    expect(r.key).toBe(eventKey('l', { beat: 3, name: 'Strobe' }))
    expect(eventAt(parseMusic(r.music), r.key)?.event).toEqual({ beat: 3, name: 'Strobe', length: 1 })
    // To its end: a moment there.
    expect(eventAt(parseMusic(setEventStart(m, key, 4, 0).music), eventKey('l', { beat: 4, name: 'Strobe' }))?.event).toEqual({ beat: 4, name: 'Strobe' })
  })

  it('duplicates events after their span, keys handed back', () => {
    const m = piece()
    const keys = [eventKey('l', { beat: 2, name: 'Strobe' }), eventKey('l', { beat: 6, name: 'Flash' })]
    expect(eventsSpan(m, keys)).toEqual({ from: 2, to: 6 })
    const r = duplicateEvents(m, keys, 4)
    expect(r.keys).toEqual([eventKey('l', { beat: 6, name: 'Strobe' }), eventKey('l', { beat: 10, name: 'Flash' })])
    expect(parseMusic(r.music).eventTracks![0].events.map(e => `${e.name}@${e.beat}`)).toEqual(['Strobe@2', 'Flash@6', 'Strobe@6', 'Flash@10'])
  })
})

describe('sections', () => {
  it('duplicates one after the last, named apart', () => {
    const m = piece()
    expect(barAfterSections(m)).toBe(7)
    const r = duplicateSection(m, 'main')
    const copy = r.music.sections.find(s => s.id === r.id)!
    expect([copy.name, copy.startBar, copy.bars, copy.loop]).toEqual(['Main 2', 7, 4, true])
    const again = duplicateSection(r.music, r.id)
    expect(again.music.sections.find(s => s.id === again.id)!.name).toBe('Main 3')
  })

  it('removes one with the moves and nexts that name it, the start moving on, never the last', () => {
    const m = removeSection(piece(), 'intro')!
    expect(m.sections.map(s => s.id)).toEqual(['main'])
    expect(m.transitions).toEqual([])
    expect(m.start).toBe('main')
    const kept = removeSection(piece(), 'main')!
    expect(kept.sections[0].next).toBeNull()
    expect(removeSection(m, 'main')).toBeNull()
  })

  it('makes one the start, and turns its loop on or off', () => {
    expect(setStartSection(piece(), 'main').start).toBe('main')
    expect(setStartSection(piece(), 'nope').start).toBe('intro')
    expect(setSectionLoop(piece(), 'intro', true).sections[0].loop).toBe(true)
  })

  it('loops part of its bars, kept inside it, and none written for the whole section', () => {
    const main = (m: MusicData) => parseMusic(m).sections.find(s => s.id === 'main')!
    expect(loopBarsOf(main(piece()))).toEqual({ from: 1, to: 4 })
    const part = main(setSectionLoopBars(piece(), 'main', 2, 3))
    expect([part.loopFrom, part.loopTo]).toEqual([2, 3])
    expect(loopBarsOf(main(setSectionLoopBars(piece(), 'main', 9, 0)))).toEqual({ from: 1, to: 4 })
    expect(loopBarsOf(main(setSectionLoopBars(piece(), 'main', 3, 2)))).toEqual({ from: 2, to: 3 })
    const whole = main(setSectionLoopBars(setSectionLoopBars(piece(), 'main', 2, 3), 'main', 1, 4))
    expect('loopFrom' in whole || 'loopTo' in whole).toBe(false)
    // A copy loops the same bars.
    const r = duplicateSection(setSectionLoopBars(piece(), 'main', 2, 4), 'main')
    expect(loopBarsOf(r.music.sections.find(s => s.id === r.id)!)).toEqual({ from: 2, to: 4 })
  })
})
