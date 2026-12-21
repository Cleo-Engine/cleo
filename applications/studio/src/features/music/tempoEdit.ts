// Edits of a piece of music's tempo and meter changes, pure, as eventEdit.ts is for its events: what the music tab's
// tempo lane does. A tempo change is known by its beat and a meter change by its bar (the parse keeps one of each per
// beat and per bar). Each takes the music and returns the changed music (the Music tab's `edit` parses it again).

import { tempoMap } from 'cleo'
import type { MusicData, TempoMap } from 'cleo'

/** The earliest beat a tempo change can be at (beat 0 is the opening tempo's). */
export const FIRST_TEMPO_BEAT = 0.25

const beatOf = (v: number) => Math.round(v * 1e6) / 1e6

/** The music without the tempo change at `beat`: where one being dragged is placed from (it moves nothing before it). */
export function mapWithoutTempo(m: MusicData, beat: number): TempoMap {
  return tempoMap({ ...m, tempoChanges: (m.tempoChanges ?? []).filter(c => c.beat !== beat) })
}

/** The music without the meter change at `bar`. */
export function mapWithoutMeter(m: MusicData, bar: number): TempoMap {
  return tempoMap({ ...m, meterChanges: (m.meterChanges ?? []).filter(c => c.bar !== bar) })
}

/** A tempo change at `beat` (no earlier than {@link FIRST_TEMPO_BEAT}) to `bpm`; one already there takes the new tempo. */
export function addTempoChange(m: MusicData, beat: number, bpm: number): MusicData {
  const at = beatOf(Math.max(FIRST_TEMPO_BEAT, beat))
  return { ...m, tempoChanges: [...(m.tempoChanges ?? []).filter(c => c.beat !== at), { beat: at, bpm }].sort((a, b) => a.beat - b.beat) }
}

/** The tempo change at `from` moved to beat `to`, its tempo kept (one already at `to` gives way). */
export function moveTempoChange(m: MusicData, from: number, to: number): MusicData {
  const c = (m.tempoChanges ?? []).find(x => x.beat === from)
  if (!c) return m
  return addTempoChange(removeTempoChange(m, from), to, c.bpm)
}

/** The tempo at beat `beat` set to `bpm`: the change there, or the opening tempo at beat 0. */
export function setTempoAt(m: MusicData, beat: number, bpm: number): MusicData {
  if (beat <= 0) return { ...m, tempo: bpm }
  return { ...m, tempoChanges: (m.tempoChanges ?? []).map(c => (c.beat === beat ? { ...c, bpm } : c)) }
}

export function removeTempoChange(m: MusicData, beat: number): MusicData {
  return { ...m, tempoChanges: (m.tempoChanges ?? []).filter(c => c.beat !== beat) }
}

/** A meter change at bar `bar` (from bar 2) to `beatsPerBar`; one already there takes the new meter. */
export function addMeterChange(m: MusicData, bar: number, beatsPerBar: number): MusicData {
  const at = Math.max(2, Math.round(bar))
  return { ...m, meterChanges: [...(m.meterChanges ?? []).filter(c => c.bar !== at), { bar: at, beatsPerBar }].sort((a, b) => a.bar - b.bar) }
}

/** The meter change at bar `from` moved to bar `to`, its meter kept. */
export function moveMeterChange(m: MusicData, from: number, to: number): MusicData {
  const c = (m.meterChanges ?? []).find(x => x.bar === from)
  if (!c) return m
  return addMeterChange(removeMeterChange(m, from), to, c.beatsPerBar)
}

/** The meter at bar `bar` set to `beatsPerBar`: the change there, or the opening meter at bar 1. */
export function setMeterAt(m: MusicData, bar: number, beatsPerBar: number): MusicData {
  if (bar <= 1) return { ...m, beatsPerBar }
  return { ...m, meterChanges: (m.meterChanges ?? []).map(c => (c.bar === bar ? { ...c, beatsPerBar } : c)) }
}

export function removeMeterChange(m: MusicData, bar: number): MusicData {
  return { ...m, meterChanges: (m.meterChanges ?? []).filter(c => c.bar !== bar) }
}

/**
 * Several tempo and meter changes moved at once, each from its beat (or bar) to another, their tempos and meters kept.
 * All are taken out before any is put back, so none gives way to another that is moving too.
 */
export function moveChanges(m: MusicData, tempo: readonly { from: number; to: number }[], meter: readonly { from: number; to: number }[]): MusicData {
  const tempos = tempo.flatMap(x => { const c = (m.tempoChanges ?? []).find(c => c.beat === x.from); return c ? [{ to: x.to, bpm: c.bpm }] : [] })
  const meters = meter.flatMap(x => { const c = (m.meterChanges ?? []).find(c => c.bar === x.from); return c ? [{ to: x.to, beatsPerBar: c.beatsPerBar }] : [] })
  let out = tempo.reduce((acc, x) => removeTempoChange(acc, x.from), m)
  out = meter.reduce((acc, x) => removeMeterChange(acc, x.from), out)
  for (const x of tempos) out = addTempoChange(out, x.to, x.bpm)
  for (const x of meters) out = addMeterChange(out, x.to, x.beatsPerBar)
  return out
}

/** The bar (1-based) nearest music seconds `t` starts, on `map`. */
export function nearestBar(map: TempoMap, t: number): number {
  const w = map.barAt(map.beatAtSeconds(Math.max(0, t)))
  return w.beatInBar / Math.max(1, w.beatsPerBar) >= 0.5 ? w.bar + 1 : w.bar
}
