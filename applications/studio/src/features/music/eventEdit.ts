// Edits of a piece of music's event tracks, pure: each takes a piece of music and returns the changed music (the Music tab's `edit` parses it
// again, which sorts each track's events and keeps one per beat and name). An event is named by its key: its track's
// id, its beat and its name, which is what the arrangement selects. An edit that changes any of those returns the
// event's new key, so the selection follows it.

import { musicPartId, MAX_EVENT_TRACKS } from 'cleo'
import type { MusicData, MusicEventTrack, MusicTrackEvent } from 'cleo'

const SEP = '\u0000'

/** An event's key: its track, beat and name (unique in a piece of music). */
export const eventKey = (trackId: string, e: Pick<MusicTrackEvent, 'beat' | 'name'>): string => `${trackId}${SEP}${e.beat}${SEP}${e.name}`

/** What a key names. */
export function parseEventKey(key: string): { trackId: string; beat: number; name: string } {
  const [trackId, beat, ...name] = key.split(SEP)
  return { trackId, beat: Number(beat), name: name.join(SEP) }
}

/** Beats kept to a millionth, as the music keeps them. */
const beatOf = (v: number): number => Math.round(v * 1e6) / 1e6

/** A music beat snapped to the nearest 1/`division` of a beat. */
export function snapBeat(beat: number, division: number): number {
  const d = Math.max(1, Math.round(division))
  return beatOf(Math.round(beat * d) / d)
}

const tracksOf = (m: MusicData): MusicEventTrack[] => m.eventTracks ?? []

/** The music with track `id` changed by `fn`. */
function withTrack(m: MusicData, id: string, fn: (t: MusicEventTrack) => MusicEventTrack): MusicData {
  return { ...m, eventTracks: tracksOf(m).map(t => (t.id === id ? fn(t) : t)) }
}

/** The event a key names, and its track. */
export function eventAt(m: MusicData, key: string): { track: MusicEventTrack; event: MusicTrackEvent } | null {
  const k = parseEventKey(key)
  const track = tracksOf(m).find(t => t.id === k.trackId)
  const event = track?.events.find(e => e.beat === k.beat && e.name === k.name)
  return track && event ? { track, event } : null
}

// -- tracks ----------------------------------------------------------------------------------------------------------

/** A new track at the bottom, on the Music node's channel. Returns the music and the track's id. */
export function addTrack(m: MusicData, name?: string): { music: MusicData; id: string } {
  const tracks = tracksOf(m)
  if (tracks.length >= MAX_EVENT_TRACKS) return { music: m, id: '' }
  const id = musicPartId('track')
  const taken = new Set(tracks.map(t => t.name))
  let label = name || `Track ${tracks.length + 1}`
  for (let i = 2; taken.has(label); i++) label = `${name || 'Track'} ${i}`
  return { music: { ...m, eventTracks: [...tracks, { id, name: label, channel: '', events: [] }] }, id }
}

export function renameTrack(m: MusicData, id: string, name: string): MusicData {
  return withTrack(m, id, t => ({ ...t, name: name || t.name }))
}

/** The channel its events fire on ('' for the Music node's), as typed. */
export function setTrackChannel(m: MusicData, id: string, channel: string): MusicData {
  return withTrack(m, id, t => ({ ...t, channel: channel.trim() }))
}

/** A track moved up (`by` -1) or down (+1) the list: which fires first when two events fall together. */
export function moveTrack(m: MusicData, id: string, by: number): MusicData {
  const tracks = tracksOf(m).slice()
  const from = tracks.findIndex(t => t.id === id)
  const to = Math.max(0, Math.min(tracks.length - 1, from + by))
  if (from < 0 || to === from) return m
  const [t] = tracks.splice(from, 1)
  tracks.splice(to, 0, t)
  return { ...m, eventTracks: tracks }
}

/** A track removed with its events. */
export function removeTrack(m: MusicData, id: string): MusicData {
  return { ...m, eventTracks: tracksOf(m).filter(t => t.id !== id) }
}

// -- events ----------------------------------------------------------------------------------------------------------

/** An event added; one already at that beat with that name is replaced. Returns the music and the event's key. */
export function addEvent(m: MusicData, trackId: string, event: MusicTrackEvent): { music: MusicData; key: string } {
  const e: MusicTrackEvent = {
    beat: beatOf(Math.max(0, event.beat)), name: event.name.trim() || 'Event',
    ...(event.length && event.length > 0 ? { length: beatOf(event.length) } : {}),
    ...(event.value !== undefined && event.value !== '' ? { value: event.value } : {}),
  }
  const key = eventKey(trackId, e)
  const music = withTrack(m, trackId, t => ({ ...t, events: [...t.events.filter(x => eventKey(trackId, x) !== key), e] }))
  return { music, key }
}

/** The name a new event in a track takes: the last one's in it, or Event. */
export function nextEventName(track: MusicEventTrack | undefined): string {
  return track?.events[track.events.length - 1]?.name ?? 'Event'
}

export function removeEvents(m: MusicData, keys: readonly string[]): MusicData {
  const gone = new Set(keys)
  return { ...m, eventTracks: tracksOf(m).map(t => ({ ...t, events: t.events.filter(e => !gone.has(eventKey(t.id, e))) })) }
}

/**
 * Events moved by `beats` and by `tracks` places in the track list (kept within the tracks and after beat 0). One that
 * lands on an event of the same name and beat takes its place. Returns the music and the moved events' new keys.
 */
export function moveEvents(m: MusicData, keys: readonly string[], beats: number, tracks: number): { music: MusicData; keys: string[] } {
  const all = tracksOf(m)
  const moving = new Set(keys)
  const moved: { to: number; event: MusicTrackEvent }[] = []
  const kept = all.map((t, ti) => ({
    ...t,
    events: t.events.filter(e => {
      if (!moving.has(eventKey(t.id, e))) return true
      moved.push({ to: Math.max(0, Math.min(all.length - 1, ti + tracks)), event: { ...e, beat: beatOf(Math.max(0, e.beat + beats)) } })
      return false
    }),
  }))
  const out: string[] = []
  for (const { to, event } of moved) {
    const t = kept[to]
    const key = eventKey(t.id, event)
    t.events = [...t.events.filter(x => eventKey(t.id, x) !== key), event]
    out.push(key)
  }
  return { music: { ...m, eventTracks: kept }, keys: out }
}

/** An event changed by `fn` (its key stays its key unless `fn` changes its beat or name). */
function withEvent(m: MusicData, key: string, fn: (e: MusicTrackEvent) => MusicTrackEvent): { music: MusicData; key: string } {
  const k = parseEventKey(key)
  let next = key
  const music = withTrack(m, k.trackId, t => {
    const i = t.events.findIndex(e => e.beat === k.beat && e.name === k.name)
    if (i < 0) return t
    const e = fn(t.events[i])
    next = eventKey(t.id, e)
    // One landing on another of the same beat and name replaces it.
    return { ...t, events: [...t.events.filter((x, j) => j !== i && eventKey(t.id, x) !== next), e] }
  })
  return { music, key: next }
}

/** An event's length set (beats; 0 makes it a moment). */
export function setEventLength(m: MusicData, key: string, length: number): MusicData {
  return withEvent(m, key, e => {
    const { length: _old, ...rest } = e
    return length > 0 ? { ...rest, length: beatOf(length) } : rest
  }).music
}

/** An event renamed (blank: Event). Returns the music and its new key. */
export function renameEvent(m: MusicData, key: string, name: string): { music: MusicData; key: string } {
  return withEvent(m, key, e => ({ ...e, name: name.trim() || 'Event' }))
}

/** What a typed value is kept as: a number when it reads as one, else the text; '' none. */
export function parseEventValue(text: string): string | number | undefined {
  const t = text.trim()
  if (t === '') return undefined
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : text
}

/** An event's value set from what was typed ('' removes it). */
export function setEventValue(m: MusicData, key: string, text: string): MusicData {
  const value = parseEventValue(text)
  return withEvent(m, key, e => {
    const { value: _old, ...rest } = e
    return value === undefined ? rest : { ...rest, value }
  }).music
}

/** An event moved to another track. Returns the music and its new key. */
export function setEventTrack(m: MusicData, key: string, trackId: string): { music: MusicData; key: string } {
  const all = tracksOf(m)
  const from = all.findIndex(t => t.id === parseEventKey(key).trackId)
  const to = all.findIndex(t => t.id === trackId)
  if (from < 0 || to < 0 || from === to) return { music: m, key }
  const r = moveEvents(m, [key], 0, to - from)
  return { music: r.music, key: r.keys[0] ?? key }
}

/** An event's start moved to `beat`, lasting `length` beats (0: a moment): its end kept by a head drag. Returns its new key. */
export function setEventStart(m: MusicData, key: string, beat: number, length: number): { music: MusicData; key: string } {
  return withEvent(m, key, e => {
    const { length: _old, ...rest } = e
    const at = beatOf(Math.max(0, beat))
    return length > 0 ? { ...rest, beat: at, length: beatOf(length) } : { ...rest, beat: at }
  })
}

/** Where the events of `keys` lie: their first beat and the beat the last one ends (a hold's end, a moment's beat). */
export function eventsSpan(m: MusicData, keys: readonly string[]): { from: number; to: number } | null {
  let from = Infinity, to = -Infinity
  for (const key of keys) {
    const hit = eventAt(m, key)
    if (!hit) continue
    from = Math.min(from, hit.event.beat)
    to = Math.max(to, hit.event.beat + (hit.event.length ?? 0))
  }
  return from === Infinity ? null : { from, to }
}

/**
 * Copies of the events of `keys`, `by` beats later, each on its own track (an existing one of the same beat and name
 * is replaced). Returns the music and the copies' keys, so the selection can move to them.
 */
export function duplicateEvents(m: MusicData, keys: readonly string[], by: number): { music: MusicData; keys: string[] } {
  let music = m
  const out: string[] = []
  for (const key of keys) {
    const hit = eventAt(m, key)
    if (!hit) continue
    const r = addEvent(music, hit.track.id, { ...hit.event, beat: hit.event.beat + by })
    music = r.music
    out.push(r.key)
  }
  return { music, keys: out }
}
