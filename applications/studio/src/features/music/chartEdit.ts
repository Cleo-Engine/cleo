// Edits of a song's rhythm charts, pure: each takes a song and returns the changed song (the Music tab's `edit` parses
// it again, which sorts the notes and drops a note landing on another). A note is named by its key, `beat:lane`, which
// is what the arrangement selects.

import { defaultChartLanes, musicPartId, MAX_CHART_LANES } from 'cleo'
import type { MusicChart, MusicData, MusicNote } from 'cleo'

/** A note's key: its beat and lane, unique in a chart. */
export const noteKey = (n: Pick<MusicNote, 'beat' | 'lane'>): string => `${n.beat}:${n.lane}`

/** Beats kept to a millionth, as the song keeps them. */
const beatOf = (v: number): number => Math.round(v * 1e6) / 1e6

/** The song with chart `id` changed by `fn`. */
function withChart(m: MusicData, id: string, fn: (c: MusicChart) => MusicChart): MusicData {
  return { ...m, charts: (m.charts ?? []).map(c => (c.id === id ? fn(c) : c)) }
}

/** A new chart (four lanes), named after the difficulties there are. Returns the song and the chart's id. */
export function addChart(m: MusicData, name?: string): { music: MusicData; id: string } {
  const charts = m.charts ?? []
  const id = musicPartId('chart')
  const taken = new Set(charts.map(c => c.name))
  let label = name ?? ['Easy', 'Normal', 'Hard', 'Expert'].find(n => !taken.has(n)) ?? `Chart ${charts.length + 1}`
  for (let i = 2; taken.has(label); i++) label = `${name ?? 'Chart'} ${i}`
  const lanes = defaultChartLanes().map(l => ({ ...l, id: musicPartId('lane') }))
  return { music: { ...m, charts: [...charts, { id, name: label, lanes, notes: [] }] }, id }
}

export function renameChart(m: MusicData, id: string, name: string): MusicData {
  return withChart(m, id, c => ({ ...c, name: name || c.name }))
}

export function removeChart(m: MusicData, id: string): MusicData {
  return { ...m, charts: (m.charts ?? []).filter(c => c.id !== id) }
}

/** A copy of a chart beside it, notes and all: a harder difficulty started from an easier one. */
export function duplicateChart(m: MusicData, id: string): { music: MusicData; id: string } {
  const src = (m.charts ?? []).find(c => c.id === id)
  if (!src) return { music: m, id }
  const copyId = musicPartId('chart')
  const copy: MusicChart = { ...structuredClone(src), id: copyId, name: `${src.name} copy`, lanes: src.lanes.map(l => ({ ...l, id: musicPartId('lane') })) }
  return { music: { ...m, charts: [...(m.charts ?? []), copy] }, id: copyId }
}

/** A lane added at the right. */
export function addLane(m: MusicData, id: string): MusicData {
  return withChart(m, id, c => c.lanes.length >= MAX_CHART_LANES ? c
    : { ...c, lanes: [...c.lanes, { id: musicPartId('lane'), name: `Lane ${c.lanes.length + 1}` }] })
}

export function renameLane(m: MusicData, id: string, lane: number, name: string): MusicData {
  return withChart(m, id, c => ({ ...c, lanes: c.lanes.map((l, i) => (i === lane ? { ...l, name: name || l.name } : l)) }))
}

/** A lane removed with its notes; the notes of the lanes after it move up one. The last lane stays. */
export function removeLane(m: MusicData, id: string, lane: number): MusicData {
  return withChart(m, id, c => c.lanes.length <= 1 ? c : {
    ...c,
    lanes: c.lanes.filter((_, i) => i !== lane),
    notes: c.notes.filter(n => n.lane !== lane).map(n => (n.lane > lane ? { ...n, lane: n.lane - 1 } : n)),
  })
}

/** A note added (a tap, or a hold of `length` beats); one already at that beat and lane is replaced. */
export function addNote(m: MusicData, id: string, note: MusicNote): MusicData {
  const n: MusicNote = { beat: beatOf(Math.max(0, note.beat)), lane: note.lane, ...(note.length && note.length > 0 ? { length: beatOf(note.length) } : {}), ...(note.tag ? { tag: note.tag } : {}) }
  return withChart(m, id, c => ({ ...c, notes: [...c.notes.filter(x => noteKey(x) !== noteKey(n)), n] }))
}

export function removeNotes(m: MusicData, id: string, keys: readonly string[]): MusicData {
  const gone = new Set(keys)
  return withChart(m, id, c => ({ ...c, notes: c.notes.filter(n => !gone.has(noteKey(n))) }))
}

/**
 * Notes moved by `beats` and `lanes` (kept within the chart's lanes and after beat 0). A moved note landing on one
 * that stays takes its place. Returns the song and the moved notes' new keys.
 */
export function moveNotes(m: MusicData, id: string, keys: readonly string[], beats: number, lanes: number): { music: MusicData; keys: string[] } {
  const moving = new Set(keys)
  const out: string[] = []
  const music = withChart(m, id, c => {
    const moved = c.notes.filter(n => moving.has(noteKey(n))).map(n => ({
      ...n,
      beat: beatOf(Math.max(0, n.beat + beats)),
      lane: Math.max(0, Math.min(c.lanes.length - 1, n.lane + lanes)),
    }))
    const landed = new Set(moved.map(noteKey))
    for (const n of moved) out.push(noteKey(n))
    return { ...c, notes: [...c.notes.filter(n => !moving.has(noteKey(n)) && !landed.has(noteKey(n))), ...moved] }
  })
  return { music, keys: out }
}

/** A note's length set (beats; 0 makes it a tap). */
export function setNoteLength(m: MusicData, id: string, key: string, length: number): MusicData {
  return withChart(m, id, c => ({
    ...c,
    notes: c.notes.map(n => {
      if (noteKey(n) !== key) return n
      const { length: _old, ...rest } = n
      return length > 0 ? { ...rest, length: beatOf(length) } : rest
    }),
  }))
}

/** A note's tag set ('' removes it). */
export function setNoteTag(m: MusicData, id: string, key: string, tag: string): MusicData {
  return withChart(m, id, c => ({
    ...c,
    notes: c.notes.map(n => {
      if (noteKey(n) !== key) return n
      const { tag: _old, ...rest } = n
      return tag ? { ...rest, tag } : rest
    }),
  }))
}

/** A song beat snapped to the nearest 1/`division` of a beat. */
export function snapBeat(beat: number, division: number): number {
  const d = Math.max(1, Math.round(division))
  return beatOf(Math.round(beat * d) / d)
}
