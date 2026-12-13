import { describe, it, expect } from 'vitest'
import { parseMusic, type MusicData } from 'cleo'
import {
  addEvent, addTrack, eventAt, eventKey, moveEvents, moveTrack, nextEventName, parseEventKey, parseEventValue, removeEvents,
  removeTrack, renameEvent, renameTrack, setEventLength, setEventTrack, setEventValue, setTrackChannel,
} from '../src/features/music/eventEdit'

// The music tab's event-track editing: each edit a piece of music in, a piece of music out, parsed again as the tab does; an event named
// by its key (track, beat, name), which an edit that moves or renames it hands back.

const piece = (): MusicData => parseMusic({
  tempo: 120, beatsPerBar: 4,
  sections: [{ id: 'main', name: 'Main', startBar: 1, bars: 2, loop: true }],
  eventTracks: [
    { id: 'l', name: 'Lights', channel: 'lights', events: [{ beat: 0, name: 'Flash' }, { beat: 2, name: 'Strobe', length: 1 }] },
    { id: 'e', name: 'Enemies', channel: 'enemies', events: [{ beat: 1, name: 'Spawn', value: 'bat' }] },
  ],
})
const tracksOf = (m: MusicData) => parseMusic(m).eventTracks ?? []
const names = (m: MusicData) => tracksOf(m).map(t => `${t.name}[${t.channel}]: ${t.events.map(e => `${e.name}@${e.beat}`).join(' ')}`)

describe('event tracks', () => {
  it('adds, renames, sets the channel of, moves and removes tracks', () => {
    const { music, id } = addTrack(piece())
    expect(tracksOf(music).map(t => [t.name, t.channel])).toEqual([['Lights', 'lights'], ['Enemies', 'enemies'], ['Track 3', '']])
    let m = renameTrack(music, id, 'Camera')
    m = setTrackChannel(m, id, ' camera ')
    m = moveTrack(m, id, -1)
    expect(tracksOf(m).map(t => `${t.name}:${t.channel}`)).toEqual(['Lights:lights', 'Camera:camera', 'Enemies:enemies'])
    expect(moveTrack(m, 'l', -1)).toBe(m)                      // already the first
    expect(tracksOf(removeTrack(m, 'l')).map(t => t.name)).toEqual(['Camera', 'Enemies'])
    expect(renameTrack(m, id, '').eventTracks!.find(t => t.id === id)!.name).toBe('Camera')
  })
})

describe('event edits', () => {
  it('keys an event by track, beat and name, and finds it back', () => {
    const key = eventKey('l', { beat: 2, name: 'Strobe' })
    expect(parseEventKey(key)).toEqual({ trackId: 'l', beat: 2, name: 'Strobe' })
    expect(eventAt(piece(), key)?.event).toEqual({ beat: 2, name: 'Strobe', length: 1 })
    expect(eventAt(piece(), eventKey('l', { beat: 3, name: 'Strobe' }))).toBeNull()
  })

  it('adds an event (one of the same beat and name replaced), named as the track\'s last', () => {
    const m = piece()
    expect(nextEventName(m.eventTracks![0])).toBe('Strobe')
    expect(nextEventName(undefined)).toBe('Event')
    const a = addEvent(m, 'l', { beat: 0.5, name: 'Flash', value: 2 })
    expect(a.key).toBe(eventKey('l', { beat: 0.5, name: 'Flash' }))
    const b = addEvent(a.music, 'l', { beat: 0.5, name: 'Flash', length: 1 })
    expect(tracksOf(b.music)[0].events).toEqual([{ beat: 0, name: 'Flash' }, { beat: 0.5, name: 'Flash', length: 1 }, { beat: 2, name: 'Strobe', length: 1 }])
  })

  it('moves events in time and across tracks, handing back their new keys', () => {
    const keys = [eventKey('l', { beat: 0, name: 'Flash' }), eventKey('l', { beat: 2, name: 'Strobe' })]
    const r = moveEvents(piece(), keys, 1, 1)
    expect(names(r.music)).toEqual(['Lights[lights]: ', 'Enemies[enemies]: Flash@1 Spawn@1 Strobe@3'])
    expect(r.keys).toEqual([eventKey('e', { beat: 1, name: 'Flash' }), eventKey('e', { beat: 3, name: 'Strobe' })])
    // Kept within the tracks and after beat 0.
    const back = moveEvents(piece(), [eventKey('e', { beat: 1, name: 'Spawn' })], -5, 4)
    expect(back.keys).toEqual([eventKey('e', { beat: 0, name: 'Spawn' })])
    const other = setEventTrack(piece(), eventKey('e', { beat: 1, name: 'Spawn' }), 'l')
    expect(names(other.music)[0]).toBe('Lights[lights]: Flash@0 Spawn@1 Strobe@2')
    expect(other.key).toBe(eventKey('l', { beat: 1, name: 'Spawn' }))
  })

  it('renames (handing back the key), sets length and value, and removes', () => {
    const key = eventKey('l', { beat: 0, name: 'Flash' })
    const r = renameEvent(piece(), key, 'Dim')
    expect(r.key).toBe(eventKey('l', { beat: 0, name: 'Dim' }))
    expect(renameEvent(piece(), key, '  ').key).toBe(eventKey('l', { beat: 0, name: 'Event' }))
    let m = setEventLength(r.music, r.key, 2)
    m = setEventValue(m, r.key, '0.5')
    expect(tracksOf(m)[0].events[0]).toEqual({ beat: 0, name: 'Dim', length: 2, value: 0.5 })
    m = setEventValue(setEventLength(m, r.key, 0), r.key, '')
    expect(tracksOf(m)[0].events[0]).toEqual({ beat: 0, name: 'Dim' })
    expect(names(removeEvents(m, [r.key, eventKey('e', { beat: 1, name: 'Spawn' })]))).toEqual(['Lights[lights]: Strobe@2', 'Enemies[enemies]: '])
  })

  it('a rename onto another event of the same beat takes its place', () => {
    const m = addEvent(piece(), 'l', { beat: 0, name: 'Dim' }).music
    const r = renameEvent(m, eventKey('l', { beat: 0, name: 'Dim' }), 'Flash')
    expect(tracksOf(r.music)[0].events.map(e => `${e.name}@${e.beat}`)).toEqual(['Flash@0', 'Strobe@2'])
  })

  it('reads a typed value as a number when it is one', () => {
    expect(parseEventValue('3')).toBe(3)
    expect(parseEventValue('-0.25')).toBe(-0.25)
    expect(parseEventValue('3.')).toBe('3.')
    expect(parseEventValue('red')).toBe('red')
    expect(parseEventValue('  ')).toBeUndefined()
  })
})
