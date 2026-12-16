import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { isTextEntryEvent, musicBarSeconds, musicLoopRange, musicPartId, sectionStart, sectionLength, tempoMap } from 'cleo'
import type { MusicData, MusicSection, TempoMap } from 'cleo'
import {
  DocScope, Select, Slider, cn, PlayIcon, StingerIcon, MetronomeIcon, OnsetIcon, SnapIcon, FollowIcon,
  FitWidthIcon, JOINED_GROUP_CLASS, JOINED_DIVIDER_CLASS, useContextMenu, type MenuEntry,
} from '@cleo/app-kit/ui'
import {
  MarkerLane, NoteLanes, RegionLane, TimeRuler, TransportBar, isAdditive, pressSelection, useTimelineNavigation, type LaneMarker,
  type RegionPart,
} from '@cleo/app-kit/timeline'
import { WaveformView } from '@cleo/app-kit/audio'
import { useCleoEngine } from '../EngineContext'
import { useSamplePeaks } from '../sound/samplePeaks'
import { detectOnsets } from '../sound/sliceDetect'
import { SNAP_DIVISIONS, useMusic } from './MusicEditorContext'
import {
  addEvent, addTrack, duplicateEvents, eventAt, eventKey, eventsSpan, moveEvents, nextEventName, removeEvents, removeTrack,
  setEventLength, setEventStart, snapBeat,
} from './eventEdit'
import { barAfterSections, duplicateSection, loopBarsOf, removeSection, setSectionLoop, setSectionLoopBars, setStartSection } from './sectionEdit'
import {
  addMeterChange, addTempoChange, FIRST_TEMPO_BEAT, mapWithoutMeter, mapWithoutTempo, moveChanges, moveMeterChange, moveTempoChange,
  nearestBar, removeMeterChange, removeTempoChange, setMeterAt, setTempoAt,
} from './tempoEdit'

// The music tab's arrangement, in the viewport's place: the music along bars — its sections (drag to move and resize,
// across empty lane to make one, double-click to rename, right-click for their menu), its event tracks (a lane each,
// its events named on it: click for an event, drag for one that lasts, drag events to move them, either edge to stretch
// them), a lane per stem with its waveform placed on the music's clock (and, on demand, where each sound in it starts)
// — with the preview's transport (play, pause, a cursor to play from), its sections and stingers to play, the snap, its
// metronome, and its intensity. The wheel zooms about the pointer, a right-drag (or Shift + wheel) pans; Ctrl + click
// picks several sections, events, or tempo and meter changes, which then move and delete together. The keys are listed
// in Help ▸ Keyboard Shortcuts. Its settings are in Properties. Every bar and beat follows the music's tempo map.

const HEADER = 150
const RULER = 22
const LANE = 26
const LOOP_LANE = 20
/** The tempo lane: a row for the tempo, one for the meter. */
const TEMPO_LANE = 36
const TEMPO_COLOR = '#e08a4a'
const METER_COLOR = '#4ab0e0'
const EVENT_LANE = 22
const TRACK_COLORS = ['#e0b24a', '#5bb0d0', '#d06a5b', '#9a7cf0', '#6cc08a', '#d08ac0']
const STEM = 46
const SECTION_COLORS = ['#7c6cf0', '#3fa7a0', '#d0884a', '#c25b8e', '#5b8fd0', '#8fae4a']
const SNAP_LABEL: Record<number, string> = { 1: '1 beat', 2: '1/2 beat', 3: '1/3 beat', 4: '1/4 beat', 6: '1/6 beat', 8: '1/8 beat' }
const MIN_PX_PER_BAR = 12, MAX_PX_PER_BAR = 800
/** With the snap off, the arrow keys nudge by a sixteenth of a beat. */
const FREE_NUDGE = 1 / 16

// The keys the tab binds (onKeyDown, while it has focus) are listed in music.md's Keys table, which Help ▸ Keyboard
// Shortcuts shows while a music tab is open (features/docs/shortcutSections.ts).

/** Bars on the music's tempo map: where bar `b` starts, and the bar (fractional) at music seconds `t`. */
function barClock(map: TempoMap) {
  const secondsAtBar = (b: number) => map.secondsAtBeat(map.beatAtBar(b))
  const barAtSeconds = (t: number) => { const w = map.barAt(map.beatAtSeconds(Math.max(0, t))); return w.bar + w.beatInBar / w.beatsPerBar }
  return { secondsAtBar, barAtSeconds }
}

const isField = (el: EventTarget | null) => !!(el as HTMLElement | null)?.closest?.('input, select, textarea, [contenteditable="true"]')

export default function MusicTabView() {
  const { editorMode, soundSamples } = useCleoEngine()
  const { asset, music, edit, rename, selection, select, preview, snap, setSnap, snapOn, setSnapOn } = useMusic()
  const [pxPerBar, setPxPerBar] = useState(48)
  const [showOnsets, setShowOnsets] = useState(false)
  const [follow, setFollow] = useState(true)
  const [renameRequest, setRenameRequest] = useState<{ id: string } | null>(null)
  const [markerEdit, setMarkerEdit] = useState<{ id: string } | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const headRef = useRef<HTMLDivElement>(null)
  const menu = useContextMenu('Music')
  /** What a drag of a section moves, and the sections as they were when it was pressed. */
  const sectionDrag = useRef<{ ids: readonly string[]; from: readonly MusicSection[] }>({ ids: [], from: [] })
  const map = useMemo(() => (music ? tempoMap(music) : null), [music])
  const barSec = music ? musicBarSeconds(music) : 1
  const pxPerSec = pxPerBar / barSec
  // A zoom keeps the time under the pointer where it was: the scroll is set once the new width is laid out.
  const anchor = useRef<{ t: number; x: number } | null>(null)
  const zoomRef = useRef({ pxPerSec, pxPerBar, setPxPerBar })
  zoomRef.current = { pxPerSec, pxPerBar, setPxPerBar }

  // The playhead follows the preview's clock (or holds where a pause or the cursor is), without re-rendering the
  // arrangement; with Follow on, the arrangement scrolls to keep it in view while it plays.
  useEffect(() => {
    let raf = 0
    const tick = () => {
      const el = headRef.current
      if (el && music) {
        const heard = preview.musicTime()
        const t = heard ?? preview.cursor()
        const x = t * (pxPerBar / musicBarSeconds(music))
        el.style.transform = `translateX(${x}px)`
        el.style.opacity = heard === null ? '0.45' : '1'
        const view = scrollRef.current
        if (follow && preview.playing && view && heard !== null && (x < view.scrollLeft || x > view.scrollLeft + view.clientWidth - 40))
          view.scrollLeft = Math.max(0, x - 40)
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [preview, music, pxPerBar, follow])

  // The navigation every timeline shares: the wheel zooms about the pointer, a right-drag, a sideways wheel or Shift +
  // wheel pans. Several wheel events can come before the render: the time under the pointer is the first one's.
  useTimelineNavigation(scrollRef, {
    zoom: (deltaY, clientX) => {
      const el = scrollRef.current
      if (!el) return
      const { pxPerSec: pps, pxPerBar: ppb, setPxPerBar: set } = zoomRef.current
      // Already as far as it goes: no zoom, so no anchor left waiting for one.
      if (deltaY < 0 ? ppb >= MAX_PX_PER_BAR : ppb <= MIN_PX_PER_BAR) return
      const x = clientX - el.getBoundingClientRect().left
      anchor.current = { t: anchor.current?.t ?? (x + el.scrollLeft) / pps, x }
      set(p => Math.min(MAX_PX_PER_BAR, Math.max(MIN_PX_PER_BAR, deltaY < 0 ? p * 1.15 : p / 1.15)))
    },
    pan: dx => { if (scrollRef.current) scrollRef.current.scrollLeft += dx },
  }, editorMode === 'music' && !!asset && !!music)
  useLayoutEffect(() => {
    const el = scrollRef.current, a = anchor.current
    if (!el || !a) return
    anchor.current = null
    el.scrollLeft = Math.max(0, a.t * pxPerSec - a.x)
  }, [pxPerSec])

  if (editorMode !== 'music' || !asset || !music || !map) return null
  const { secondsAtBar, barAtSeconds } = barClock(map)
  const lastBar = Math.max(16, ...music.sections.map(s => s.startBar - 1 + s.bars)) + 4
  const end = secondsAtBar(lastBar + 1)
  const width = end * pxPerSec
  const musicEnd = secondsAtBar(barAfterSections(music))
  const snapBar = (t: number) => secondsAtBar(Math.max(1, Math.round(barAtSeconds(t))))
  // Snap on: events on the grid of 1/`snap` beat. Off: anywhere (kept to a millionth of a beat, as the music keeps them).
  const beatOfTime = (t: number) => {
    const b = map.beatAtSeconds(Math.max(0, t))
    return snapOn ? snapBeat(b, snap) : Math.round(b * 1e6) / 1e6
  }
  const snapTime = (t: number) => map.secondsAtBeat(beatOfTime(t))
  const sampleName = (id: string) => soundSamples.find(s => s.id === id)?.name ?? 'missing sample'
  const barBeat = (t: number) => { const w = map.barAt(map.beatAtSeconds(Math.max(0, t))); return `bar ${w.bar}.${Math.floor(w.beatInBar + 1e-6) + 1}` }
  /** The time `n` whole beats from where the playhead (or the cursor) is. */
  const beatsFrom = (n: number) => {
    const t = preview.musicTime() ?? preview.cursor()
    return Math.max(0, map.secondsAtBeat(Math.round(map.beatAtSeconds(t)) + n))
  }

  // The sections picked: one, or with Ctrl + click several (a drag of one moves them all, Delete takes them all).
  const pickedSections = selection?.kind === 'section' ? selection.ids ?? [selection.id] : []
  const selectSections = (ids: readonly string[], primary: string) => {
    if (!ids.length) { select(null); return }
    select({ kind: 'section', id: ids.includes(primary) ? primary : ids[ids.length - 1], ...(ids.length > 1 ? { ids: [...ids] } : {}) })
  }
  const regions = music.sections.map((s, i) => ({
    id: s.id, label: s.name,
    start: sectionStart(music, s), end: sectionStart(music, s) + sectionLength(music, s),
    color: SECTION_COLORS[i % SECTION_COLORS.length],
    selected: pickedSections.includes(s.id),
  }))
  const setSection = (id: string, startBar: number, bars: number, final: boolean) => edit(
    (m: MusicData) => ({ ...m, sections: m.sections.map(s => (s.id === id ? { ...s, startBar, bars } : s)) }),
    { label: 'Move section', ...(final ? {} : { coalesce: `section:${id}` }) })
  // A press on a section: what a drag from it moves, and from where, kept here (the lane's handlers are the ones of the
  // render before the press).
  const pressSection = (id: string | null, e: React.PointerEvent) => {
    if (!id) { if (!isAdditive(e)) select(null); return }
    const ids = pressSelection(pickedSections, id, isAdditive(e))
    sectionDrag.current = { ids, from: music.sections }
    selectSections(ids, id)
  }
  /** A section dragged: moved alone or resized, or (a moved one of several picked) all of them by the same bars. */
  const dragSection = (id: string, r: { start: number; end: number }, final: boolean, part: RegionPart) => {
    const startBar = Math.max(1, Math.round(barAtSeconds(r.start)))
    const { ids, from } = sectionDrag.current
    const was = from.find(s => s.id === id)
    if (part !== 'move' || ids.length < 2 || !ids.includes(id) || !was) {
      setSection(id, startBar, Math.max(1, Math.round(barAtSeconds(r.end)) - startBar), final)
      return
    }
    // None before bar 1.
    const moving = from.filter(s => ids.includes(s.id))
    const by = Math.max(startBar - was.startBar, 1 - Math.min(...moving.map(s => s.startBar)))
    const bars = new Map(moving.map(s => [s.id, s.startBar + by]))
    edit(m => ({ ...m, sections: m.sections.map(s => (bars.has(s.id) ? { ...s, startBar: bars.get(s.id)! } : s)) }),
      { label: 'Move sections', ...(final ? {} : { coalesce: `sections:${ids.join(',')}` }) })
  }
  // Under each looping section, the bars that go round: drag its edges (or it) to loop part of the section.
  const loops = music.sections.flatMap((s, i) => {
    if (!s.loop) return []
    const at = sectionStart(music, s), range = musicLoopRange(music, s), { from, to } = loopBarsOf(s)
    return [{
      id: s.id, label: from === 1 && to === s.bars ? '↻' : `↻ ${from}–${to}`,
      start: at + range.start, end: at + range.end,
      color: SECTION_COLORS[i % SECTION_COLORS.length],
      selected: pickedSections.includes(s.id),
    }]
  })
  const loopText = (id: string) => {
    const s = music.sections.find(x => x.id === id)
    if (!s?.loop) return ''
    const { from, to } = loopBarsOf(s)
    return from === 1 && to === s.bars ? 'loops all its bars' : `loops its bars ${from}–${to}`
  }
  const setLoopBars = (id: string, r: { start: number; end: number }, final: boolean) => {
    const s = music.sections.find(x => x.id === id)
    if (!s) return
    const from = Math.round(barAtSeconds(r.start)) - s.startBar + 1
    const to = Math.max(from, Math.round(barAtSeconds(r.end)) - s.startBar)
    edit(m => setSectionLoopBars(m, id, from, to), { label: 'Loop bars', ...(final ? {} : { coalesce: `loop:${id}` }) })
  }

  // The event tracks' events in seconds, a lane per track; selected ones by their keys.
  const tracks = music.eventTracks ?? []
  const selectedKeys = selection?.kind === 'event' ? selection.keys : []
  const selectedEvents = new Set(selectedKeys)
  const trackEvents = tracks.flatMap((track, lane) => track.events.map(e => {
    const t = map.secondsAtBeat(e.beat), key = eventKey(track.id, e)
    return { id: key, t, lane, label: e.name, length: e.length ? map.secondsAtBeat(e.beat + e.length) - t : 0, selected: selectedEvents.has(key) }
  }))
  const trackLanes = tracks.map(t => ({ id: t.id, name: t.name }))
  const newTrack = () => {
    let made = ''
    edit(m => { const r = addTrack(m); made = r.id; return r.music }, { label: 'Add event track' })
    return made
  }

  // ---- What the menus and the keys do --------------------------------------------------------------------------
  const addEventAt = (t: number, lane: number, length = 0) => {
    const track = tracks[lane]
    if (!track) return
    const beat = beatOfTime(t)
    const beats = length > 0 ? beatOfTime(t + length) - beat : 0
    let key = ''
    edit(m => { const r = addEvent(m, track.id, { beat, name: nextEventName(track), ...(beats > 0 ? { length: beats } : {}) }); key = r.key; return r.music }, { label: 'Add event' })
    select({ kind: 'event', keys: [key] })
  }
  const deleteEvents = (keys: readonly string[]) => { if (!keys.length) return; edit(m => removeEvents(m, keys), { label: 'Delete events' }); select(null) }
  /** Copies of the events, right after them (by their span, or a grid step when they are one moment). */
  const duplicateEventsOf = (keys: readonly string[]) => {
    const span = eventsSpan(music, keys)
    if (!span) return
    const by = Math.max(span.to - span.from, snapOn ? 1 / snap : 1)
    let made: string[] = []
    edit(m => { const r = duplicateEvents(m, keys, by); made = r.keys; return r.music }, { label: 'Duplicate events' })
    select({ kind: 'event', keys: made })
  }
  const nudgeEvents = (keys: readonly string[], beats: number, lanes: number) => {
    if (!keys.length) return
    let moved: string[] = []
    edit(m => { const r = moveEvents(m, keys, beats, lanes); moved = r.keys; return r.music }, { label: 'Move events' })
    select({ kind: 'event', keys: moved })
  }
  const setLength = (keys: readonly string[], beats: number) =>
    edit(m => keys.reduce((acc, k) => setEventLength(acc, k, beats), m), { label: beats > 0 ? 'Event length' : 'Make moment' })
  const duplicateSectionOf = (id: string) => {
    let made = ''
    edit(m => { const r = duplicateSection(m, id); made = r.id; return r.music }, { label: 'Duplicate section' })
    if (made) select({ kind: 'section', id: made })
  }
  /** The sections deleted, as one step: not the last one left (the music needs one). */
  const deleteSections = (ids: readonly string[]) => {
    const next = ids.reduce((m, id) => removeSection(m, id) ?? m, music)
    if (next === music) return
    edit(() => next, { label: ids.length > 1 ? 'Delete sections' : 'Delete section' })
    select(null)
  }
  const zoomBy = (f: number) => {
    const el = scrollRef.current
    if (el) anchor.current = { t: (el.scrollLeft + el.clientWidth / 2) / pxPerSec, x: el.clientWidth / 2 }
    setPxPerBar(p => Math.min(MAX_PX_PER_BAR, Math.max(MIN_PX_PER_BAR, p * f)))
  }
  const fit = () => {
    const el = scrollRef.current
    if (!el) return
    const bars = Math.max(1, barAfterSections(music) - 1)
    setPxPerBar(Math.min(MAX_PX_PER_BAR, Math.max(MIN_PX_PER_BAR, (el.clientWidth - 40) / bars)))
    el.scrollLeft = 0
  }

  const sectionMenu = (id: string, e: React.MouseEvent) => {
    const s = music.sections.find(x => x.id === id)
    if (!s) return
    // One of several picked keeps them, and its Delete takes them all.
    const these = pickedSections.includes(id) && pickedSections.length > 1 ? pickedSections : [id]
    if (these.length === 1) select({ kind: 'section', id })
    const several = these.length > 1 ? ` (${these.length})` : ''
    const only = music.sections.length <= 1
    menu.open(e, [
      { kind: 'item', label: 'Play from here', icon: <PlayIcon />, onSelect: () => preview.play(id) },
      { kind: 'item', label: 'Start the music here', checked: music.start === id, title: 'The section a Music node plays first', onSelect: () => edit(m => setStartSection(m, id), { label: 'Start section' }) },
      { kind: 'item', label: 'Loop', checked: s.loop, title: 'Play it round until a move leaves it', onSelect: () => edit(m => setSectionLoop(m, id, !s.loop), { label: s.loop ? 'Loop off' : 'Loop on' }) },
      ...(s.loop && (loopBarsOf(s).from > 1 || loopBarsOf(s).to < s.bars)
        ? [{ kind: 'item', label: 'Loop all its bars', title: `It loops bars ${loopBarsOf(s).from}–${loopBarsOf(s).to} of ${s.bars}: go round the whole section again`,
             onSelect: () => edit(m => setSectionLoopBars(m, id, 1, s.bars), { label: 'Loop the whole section' }) } as MenuEntry]
        : []),
      { kind: 'separator' },
      { kind: 'item', label: 'Rename', shortcut: 'Double-click', onSelect: () => setRenameRequest({ id }) },
      { kind: 'item', label: 'Duplicate', shortcut: 'Ctrl+D', title: 'A copy after the last section', onSelect: () => duplicateSectionOf(id) },
      { kind: 'item', label: `Delete${several}`, shortcut: 'Delete', danger: true, disabled: only, title: only ? 'Music needs one section' : undefined, onSelect: () => deleteSections(these) },
    ])
  }
  const eventMenu = (ids: readonly string[], e: React.MouseEvent) => {
    const first = trackEvents.find(n => ids.includes(n.id))
    const lasts = ids.some(id => (eventAt(music, id)?.event.length ?? 0) > 0)
    const several = ids.length > 1 ? ` (${ids.length})` : ''
    menu.open(e, [
      { kind: 'item', label: 'Play from here', icon: <PlayIcon />, disabled: !first, onSelect: () => first && preview.playFrom(first.t) },
      { kind: 'separator' },
      { kind: 'item', label: `Duplicate${several}`, shortcut: 'Ctrl+D', onSelect: () => duplicateEventsOf(ids) },
      lasts
        ? { kind: 'item', label: `Make a moment${several}`, title: 'No length: it fires once, at its beat', onSelect: () => setLength(ids, 0) }
        : { kind: 'item', label: `Make it last a beat${several}`, title: 'A length its listeners read (drag its end to change it)', onSelect: () => setLength(ids, 1) },
      { kind: 'item', label: `Delete${several}`, shortcut: 'Delete', danger: true, onSelect: () => deleteEvents(ids) },
    ])
  }
  const laneMenu = (t: number, lane: number, e: React.MouseEvent) => {
    const track = tracks[lane]
    menu.open(e, [
      { kind: 'item', label: 'Add an event here', disabled: !track, onSelect: () => addEventAt(t, lane) },
      { kind: 'item', label: 'Play from here', icon: <PlayIcon />, onSelect: () => preview.playFrom(t) },
      { kind: 'separator' },
      { kind: 'item', label: 'Add an event track', onSelect: () => { newTrack() } },
      ...(track ? [{ kind: 'item', label: `Delete track "${track.name}"`, danger: true, title: 'The track and its events', onSelect: () => { edit(m => removeTrack(m, track.id), { label: 'Delete event track' }); select(null) } } as MenuEntry] : []),
    ])
  }
  const stemMenu = (id: string, e: React.MouseEvent) => {
    select({ kind: 'stem', id })
    menu.open(e, [
      { kind: 'item', label: 'Remove stem', danger: true, title: 'The stem leaves the music; its sample stays in the project',
        onSelect: () => { edit(m => ({ ...m, stems: m.stems.filter(s => s.id !== id) }), { label: 'Remove stem' }); select(null) } },
    ])
  }
  // ---- The tempo lane: the tempo along the top row, the meter along the bottom one -------------------------------------
  // A marker's id says what it is: `tempo:<beat>` (beat 0 the opening tempo) or `meter:<bar>` (bar 1 the opening meter).
  const tempoMarkers: LaneMarker[] = [
    { id: 'tempo:0', t: 0, row: 0, label: `${music.tempo} bpm`, edit: String(music.tempo), locked: true, color: TEMPO_COLOR,
      title: `The opening tempo, ${music.tempo} bpm: double-click to set it` },
    ...(music.tempoChanges ?? []).map(c => ({
      id: `tempo:${c.beat}`, t: map.secondsAtBeat(c.beat), row: 0, label: `${c.bpm} bpm`, edit: String(c.bpm), color: TEMPO_COLOR,
      title: `${c.bpm} bpm from ${barBeat(map.secondsAtBeat(c.beat))}: drag to move it, double-click to set it, right-click for more`,
    })),
    { id: 'meter:1', t: 0, row: 1, label: `${music.beatsPerBar}/4`, edit: String(music.beatsPerBar), locked: true, color: METER_COLOR,
      title: `The opening meter, ${music.beatsPerBar} beats a bar: double-click to set it` },
    ...(music.meterChanges ?? []).map(c => ({
      id: `meter:${c.bar}`, t: secondsAtBar(c.bar), row: 1, label: `${c.beatsPerBar}/4`, edit: String(c.beatsPerBar), color: METER_COLOR,
      title: `${c.beatsPerBar} beats a bar from bar ${c.bar}: drag to move it, double-click to set it, right-click for more`,
    })),
  ]
  const markerOf = (id: string) => { const [kind, at] = id.split(':'); return { kind: kind as 'tempo' | 'meter', at: Number(at) } }
  /** Select a tempo or meter change: the Clock card in Properties edits the one selected. */
  const selectMarker = (kind: 'tempo' | 'meter', at: number) => select(kind === 'tempo' ? { kind: 'tempo', beat: at } : { kind: 'meter', bar: at })
  const selectedMarker = selection?.kind === 'tempo' ? `tempo:${selection.beat}` : selection?.kind === 'meter' ? `meter:${selection.bar}` : null
  // The changes picked: one, or with Ctrl + click several (dragged together, deleted together); the Clock card shows one.
  const pickedMarkers = (selection?.kind === 'tempo' || selection?.kind === 'meter') ? selection.ids ?? [selectedMarker!] : []
  const selectMarkers = (ids: readonly string[], primary: string) => {
    if (!ids.length) { select(null); return }
    const { kind, at } = markerOf(ids.includes(primary) ? primary : ids[ids.length - 1])
    const many = ids.length > 1 ? { ids: [...ids] } : {}
    select(kind === 'tempo' ? { kind: 'tempo', beat: at, ...many } : { kind: 'meter', bar: at, ...many })
  }
  /** The changes deleted, as one step: not the opening tempo or meter. */
  const deleteMarkers = (ids: readonly string[]) => {
    const gone = ids.map(markerOf).filter(({ kind, at }) => (kind === 'tempo' ? at > 0 : at > 1))
    if (!gone.length) return
    const label = gone.length > 1 ? 'Delete tempo and meter changes' : gone[0].kind === 'tempo' ? 'Delete tempo change' : 'Delete meter change'
    edit(m => gone.reduce((acc, { kind, at }) => (kind === 'tempo' ? removeTempoChange(acc, at) : removeMeterChange(acc, at)), m), { label })
    select(null)
  }
  /** Several changes let go together, each where its drag put it: one step, the selection following them. */
  const moveMarkers = (moves: readonly { id: string; t: number }[]) => {
    const tempo: { from: number; to: number }[] = [], meter: { from: number; to: number }[] = []
    const ids = moves.map(({ id, t }) => {
      const { kind, at } = markerOf(id), to = markerTarget(id, t).at
      if (to !== at) (kind === 'tempo' ? tempo : meter).push({ from: at, to })
      return `${kind}:${to}`
    })
    if (!tempo.length && !meter.length) return
    edit(m => moveChanges(m, tempo, meter), { label: 'Move tempo and meter changes' })
    selectMarkers([...pickedMarkers.filter(id => !moves.some(v => v.id === id)), ...ids], ids[0])
  }
  /** Where a change dragged to `t` lands: a beat on the grid (a tempo change) or a whole bar (a meter change). */
  const markerTarget = (id: string, t: number) => {
    const { kind, at } = markerOf(id)
    if (kind === 'tempo') {
      const m = mapWithoutTempo(music, at), b = m.beatAtSeconds(Math.max(0, t))
      const beat = Math.max(FIRST_TEMPO_BEAT, snapOn ? snapBeat(b, snap) : Math.round(b * 1e6) / 1e6)
      return { at: beat, t: m.secondsAtBeat(beat) }
    }
    const m = mapWithoutMeter(music, at), bar = Math.max(2, nearestBar(m, t))
    return { at: bar, t: m.secondsAtBeat(m.beatAtBar(bar)) }
  }
  const addTempoAt = (t: number) => {
    const beat = Math.round(Math.max(FIRST_TEMPO_BEAT, beatOfTime(t)) * 1e6) / 1e6
    edit(m => addTempoChange(m, beat, map.bpmAt(beat)), { label: 'Add tempo change' })
    selectMarker('tempo', beat)
  }
  const addMeterAt = (t: number) => {
    const bar = Math.max(2, nearestBar(map, t))
    edit(m => addMeterChange(m, bar, map.barAt(map.beatAtBar(bar)).beatsPerBar), { label: 'Add meter change' })
    selectMarker('meter', bar)
  }
  const setMarkerValue = (id: string, text: string) => {
    const { kind, at } = markerOf(id), v = Number(text)
    if (!Number.isFinite(v)) return
    if (kind === 'tempo') edit(m => setTempoAt(m, at, Math.min(400, Math.max(20, v))), { label: at > 0 ? 'Tempo change' : 'Tempo' })
    else edit(m => setMeterAt(m, at, Math.min(16, Math.max(1, Math.round(v)))), { label: at > 1 ? 'Meter change' : 'Beats per bar' })
  }
  const tempoLaneMenu = (t: number, _row: number, e: React.MouseEvent) => menu.open(e, [
    { kind: 'item', label: 'Add a tempo change here', title: 'From this beat, another tempo', onSelect: () => addTempoAt(t) },
    { kind: 'item', label: 'Add a meter change here', title: 'From the nearest bar, another number of beats a bar', onSelect: () => addMeterAt(t) },
    { kind: 'separator' },
    { kind: 'item', label: 'Play from here', icon: <PlayIcon />, onSelect: () => preview.playFrom(t) },
  ])
  const tempoMarkerMenu = (id: string, e: React.MouseEvent) => {
    const { kind, at } = markerOf(id), opening = kind === 'tempo' ? at <= 0 : at <= 1
    menu.open(e, [
      { kind: 'item', label: kind === 'tempo' ? 'Set the tempo' : 'Set the beats a bar', shortcut: 'Double-click', onSelect: () => setMarkerEdit({ id }) },
      { kind: 'item', label: 'Play from here', icon: <PlayIcon />, onSelect: () => preview.playFrom(tempoMarkers.find(m => m.id === id)?.t ?? 0) },
      ...(opening ? [] : [
        { kind: 'separator' } as MenuEntry,
        { kind: 'item', label: pickedMarkers.length > 1 && pickedMarkers.includes(id) ? `Delete (${pickedMarkers.length})` : 'Delete', shortcut: 'Delete', danger: true,
          title: kind === 'tempo' ? 'The tempo before it runs on' : 'The meter before it runs on',
          onSelect: () => deleteMarkers(pickedMarkers.length > 1 && pickedMarkers.includes(id) ? pickedMarkers : [id]) } as MenuEntry,
      ]),
    ])
  }

  const rulerTime = (e: { clientX: number; currentTarget: Element }) => Math.max(0, (e.clientX - e.currentTarget.getBoundingClientRect().left) / pxPerSec)
  const rulerMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    const t = rulerTime(e)
    menu.open(e, [
      { kind: 'item', label: 'Play from here', icon: <PlayIcon />, onSelect: () => preview.playFrom(t) },
      { kind: 'item', label: 'Move the cursor here', title: 'Where Play (Space) starts', onSelect: () => preview.seek(t) },
    ])
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.defaultPrevented || isTextEntryEvent(e.nativeEvent) || e.altKey || e.metaKey) return
    const k = e.key
    const keys = selectedKeys
    if (e.ctrlKey) {
      if (k === 'd' || k === 'D') {
        e.preventDefault()
        if (keys.length) duplicateEventsOf(keys)
        else if (selection?.kind === 'section') duplicateSectionOf(selection.id)
      } else if (k === 'a' || k === 'A') {
        e.preventDefault()
        select({ kind: 'event', keys: tracks.flatMap(t => t.events.map(ev => eventKey(t.id, ev))) })
      }
      return
    }
    const step = e.shiftKey ? music.beatsPerBar : snapOn ? 1 / snap : FREE_NUDGE
    switch (k) {
      case ' ': e.preventDefault(); preview.toggle(); break
      case 'Home': e.preventDefault(); preview.seek(0); break
      case 'End': e.preventDefault(); preview.seek(musicEnd); break
      case ',': preview.seek(beatsFrom(-1)); break
      case '.': preview.seek(beatsFrom(1)); break
      case 'Escape': select(null); break
      case 'Delete': case 'Backspace':
        e.preventDefault()
        if (keys.length) deleteEvents(keys)
        else if (pickedSections.length) deleteSections(pickedSections)
        else if (pickedMarkers.length) deleteMarkers(pickedMarkers)
        break
      case 'ArrowLeft': case 'ArrowRight':
        if (keys.length) { e.preventDefault(); nudgeEvents(keys, k === 'ArrowLeft' ? -step : step, 0) }
        break
      case 'ArrowUp': case 'ArrowDown':
        if (keys.length) { e.preventDefault(); nudgeEvents(keys, 0, k === 'ArrowUp' ? -1 : 1) }
        break
      case 'n': case 'N': setSnapOn(!snapOn); break
      case 'm': case 'M': preview.setMetronome(!preview.metronome); break
      case 'f': case 'F': setFollow(v => !v); break
      case '+': case '=': zoomBy(1.5); break
      case '-': case '_': zoomBy(1 / 1.5); break
      case '0': fit(); break
    }
  }

  const toggle = (on: boolean) => cn('px-2 py-1', on ? 'bg-primary/20 text-highlight' : 'text-dim hover:text-fg')

  return (
    <DocScope page='studio/music'>
      {/* Focus comes back here after a click (not into a field), so the keys keep working and Space never presses
          the button last clicked. */}
      <div ref={rootRef} tabIndex={-1} className='absolute inset-0 flex flex-col bg-surface-sunken text-fg outline-none'
        onKeyDown={onKeyDown} onPointerUp={e => { if (!isField(e.target)) rootRef.current?.focus({ preventScroll: true }) }}>
        {/* Toolbar: the transport, the sections and stingers to play, the snap and the tools, the intensity, the zoom. */}
        <div className='flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-2 py-1.5'>
          <input className='w-36 rounded border border-border bg-control px-1.5 py-0.5 text-ui-sm' value={asset.name}
            onChange={e => rename(e.target.value)} title='The music’s name, which its events carry' />
          <TransportBar playing={preview.playing} onToggle={preview.toggle} onStop={preview.stop}
            onToStart={() => preview.seek(0)} onToEnd={() => preview.seek(musicEnd)} onStep={n => preview.seek(beatsFrom(n))}
            mode='seconds' duration={musicEnd} clock={() => preview.musicTime() ?? preview.cursor()}
            extra={barBeat} extraTitle='Bar and beat on the music’s tempo map'
            keys={{ toggle: 'Space', toStart: 'Home', toEnd: 'End', back: ',', forward: '.' }} />
          <span className='text-ui-xs tabular-nums text-dim' title='Tempo and meter at the start (Properties ▸ Clock)'>{music.tempo} bpm · {music.beatsPerBar}/4</span>
          {/* Each section: click to move there by the music's rules (play from it when silent). */}
          <div className='flex flex-wrap gap-1'>
            {music.sections.map((s, i) => (
              <button key={s.id} type='button' className='rounded border px-1.5 py-0.5 text-ui-xs hover:text-fg'
                style={{ borderColor: SECTION_COLORS[i % SECTION_COLORS.length], color: preview.section() === s.name ? SECTION_COLORS[i % SECTION_COLORS.length] : undefined }}
                title={`Move to ${s.name}, as the music's rules say (or play from it)`} onClick={() => preview.goTo(s.id)}
                onContextMenu={e => sectionMenu(s.id, e)}>{s.name}</button>
            ))}
          </div>
          {music.stingers.length > 0 && (
            <div className='flex flex-wrap gap-1'>
              {music.stingers.map(s => (
                <button key={s.id} type='button' className='flex items-center gap-1 rounded border border-border px-1.5 py-0.5 text-ui-xs text-dim hover:text-fg'
                  title={`Lay ${s.name} over the music, on the ${s.at === 'now' ? 'spot' : s.at}`} onClick={() => preview.stinger(s.id)}>
                  <span className='block h-3 w-3'><StingerIcon /></span>{s.name}
                </button>
              ))}
            </div>
          )}
          {/* The snap and the grid it snaps to, and the tools. */}
          <div className={JOINED_GROUP_CLASS}>
            <button type='button' className={toggle(snapOn)} onClick={() => setSnapOn(!snapOn)}
              title={snapOn ? 'Snap (N): events land on the grid beside, sections on whole bars. Click to place events anywhere'
                : 'Snap is off (N): events go anywhere; sections still span whole bars. Click to snap'}>
              <span className='block h-3.5 w-3.5'><SnapIcon /></span></button>
          </div>
          <Select className={cn('w-24', !snapOn && 'opacity-50')} value={String(snap)} disabled={!snapOn} title='Events snap to this much of a beat'
            onChange={e => setSnap(Number(e.target.value))}>
            {SNAP_DIVISIONS.map(d => <option key={d} value={d}>{SNAP_LABEL[d]}</option>)}
          </Select>
          <div className={JOINED_GROUP_CLASS}>
            <button type='button' className={toggle(preview.metronome)}
              title='Metronome (M): a tick on every beat while it plays' onClick={() => preview.setMetronome(!preview.metronome)}>
              <span className='block h-3.5 w-3.5'><MetronomeIcon /></span></button>
            <button type='button' className={cn(JOINED_DIVIDER_CLASS, toggle(showOnsets))}
              title='Onsets: mark where each sound in the stems starts' onClick={() => setShowOnsets(v => !v)}>
              <span className='block h-3.5 w-3.5'><OnsetIcon /></span></button>
            <button type='button' className={cn(JOINED_DIVIDER_CLASS, toggle(follow))}
              title='Follow (F): keep the playhead in view while it plays' onClick={() => setFollow(v => !v)}>
              <span className='block h-3.5 w-3.5'><FollowIcon /></span></button>
          </div>
          <div className='ml-auto flex items-center gap-2'>
            <div className='w-48'>
              <Slider label='Intensity' min={0} max={1} step={0.01} value={preview.intensity} onChange={preview.setIntensity} readoutClassName='w-[40px]' />
            </div>
            <div className={JOINED_GROUP_CLASS}>
              <button type='button' className='px-2 py-0.5 text-dim hover:text-fg' title='Zoom out (−, or the wheel)' onClick={() => zoomBy(1 / 1.5)}>−</button>
              <button type='button' className={cn(JOINED_DIVIDER_CLASS, 'px-2 py-0.5 text-dim hover:text-fg')} title='Zoom in (+, or the wheel)' onClick={() => zoomBy(1.5)}>+</button>
              <button type='button' className={cn(JOINED_DIVIDER_CLASS, 'px-2 py-1 text-dim hover:text-fg')} title='Zoom to fit the music (0)' onClick={fit}>
                <span className='block h-3.5 w-3.5'><FitWidthIcon /></span></button>
            </div>
          </div>
        </div>

        <div className='flex min-h-0 flex-1'>
          {/* Row headers. */}
          <div className='shrink-0 border-r border-border' style={{ width: HEADER }}>
            <div style={{ height: RULER }} />
            <div className='flex flex-col border-b border-border-subtle px-2 text-ui-2xs text-dim' style={{ height: TEMPO_LANE }}>
              <span className='flex flex-1 items-center' title='Tempo changes: click the row to add one, drag one to move it, double-click to set it'>Tempo</span>
              <span className='flex flex-1 items-center' title='Meter changes: click the row to add one on the nearest bar, drag one to move it, double-click to set it'>Meter</span>
            </div>
            <div className='flex items-center px-2 text-ui-xs text-dim' style={{ height: LANE }} title='The music’s sections: drag across the lane to add one, right-click one for its menu'>Sections</div>
            <div className='flex items-center px-2 text-ui-2xs text-dim' style={{ height: LOOP_LANE }}
              title='The bars each looping section goes round: drag an edge to loop part of it (the bars before play once, on the way in)'>Loops</div>
            {tracks.map((track, i) => (
              <div key={track.id} className='flex items-center gap-1 border-t border-border/60 px-2 text-ui-xs' style={{ height: EVENT_LANE }}
                title={`${track.name}: its events fire on the ${track.channel || 'Music node’s'} channel. Click for an event, drag for one that lasts`}
                onContextMenu={e => laneMenu(preview.cursor(), i, e)}>
                <span className='block h-2 w-2 shrink-0 rounded-full' style={{ background: TRACK_COLORS[i % TRACK_COLORS.length] }} />
                <span className='truncate'>{track.name}</span>
                <span className='ml-auto truncate text-ui-2xs text-dim'>{track.channel}</span>
              </div>
            ))}
            <button type='button' className='flex w-full items-center border-t border-border/60 px-2 text-left text-ui-xs text-dim hover:text-fg' style={{ height: EVENT_LANE }}
              title='Add an event track: a lane of events the music fires on one channel' onClick={() => newTrack()}>+</button>
            {music.stems.map(stem => (
              <button key={stem.id} type='button' style={{ height: STEM }}
                className={cn('flex w-full flex-col justify-center border-t border-border px-2 text-left',
                  selection?.kind === 'stem' && selection.id === stem.id ? 'bg-primary/15' : 'hover:bg-control-hover')}
                onClick={() => select({ kind: 'stem', id: stem.id })} onContextMenu={e => stemMenu(stem.id, e)}
                title={`${stem.name}: ${sampleName(stem.sampleId)}`}>
                <span className='truncate text-ui-sm'>{stem.name}</span>
                <span className='truncate text-ui-2xs text-dim'>{sampleName(stem.sampleId)}{stem.intensity ? ` · ${Math.round(stem.intensity[0] * 100)}–${Math.round(stem.intensity[1] * 100)}%` : ''}</span>
              </button>
            ))}
          </div>
          {/* The arrangement, scrolled along the bars. */}
          <div ref={scrollRef} className='relative min-w-0 flex-1 overflow-auto'>
            <div className='relative' style={{ width }}>
              {/* The ruler draws itself over its box (absolute): this is its box. A click plays from there. */}
              <div className='relative' style={{ height: RULER }} onContextMenu={rulerMenu}>
                <TimeRuler from={0} to={end} pxPerSec={pxPerSec} height={RULER} grid={{ mode: 'beats', clock: map }}
                  onPointerDown={e => { if (e.button === 0) preview.playFrom(rulerTime(e)) }} />
              </div>
              <MarkerLane markers={tempoMarkers} pxPerSec={pxPerSec} height={TEMPO_LANE} rows={2}
                snap={(id, t) => markerTarget(id, t).t}
                onMove={(id, t) => {
                  const { kind, at } = markerOf(id), to = markerTarget(id, t).at
                  if (to === at) return
                  edit(m => (kind === 'tempo' ? moveTempoChange(m, at, to) : moveMeterChange(m, at, to)), { label: kind === 'tempo' ? 'Move tempo change' : 'Move meter change' })
                  selectMarker(kind, to)
                }}
                onMoveMany={moveMarkers} selectedIds={pickedMarkers}
                onMarkerClick={(id, e) => { if (!isAdditive(e)) { const { kind, at } = markerOf(id); selectMarker(kind, at) } }}
                selectedId={selectedMarker} onSelect={(id, e) => selectMarkers(pressSelection(pickedMarkers, id, isAdditive(e)), id)}
                onAdd={(t, row) => (row === 0 ? addTempoAt(t) : addMeterAt(t))}
                onEdit={setMarkerValue} onMarkerMenu={tempoMarkerMenu} onLaneMenu={tempoLaneMenu} editRequest={markerEdit} />
              <RegionLane regions={regions} pxPerSec={pxPerSec} height={LANE}
                limits={{ min: 0, minLength: secondsAtBar(2) - secondsAtBar(1), snap: snapBar }}
                onSelect={pressSection}
                onRegionClick={(id, e) => { if (!isAdditive(e)) select({ kind: 'section', id }) }}
                onChange={dragSection}
                onCreate={r => {
                  const id = musicPartId('section')
                  const startBar = Math.max(1, Math.round(barAtSeconds(r.start)))
                  const bars = Math.max(1, Math.round(barAtSeconds(r.end)) - startBar)
                  edit(m => ({ ...m, sections: [...m.sections, { id, name: `Section ${m.sections.length + 1}`, startBar, bars, loop: true, next: null }] }), { label: 'Add section' })
                  select({ kind: 'section', id })
                }}
                onRename={(id, label) => edit(m => ({ ...m, sections: m.sections.map(s => (s.id === id ? { ...s, name: label.trim() || s.name } : s)) }), { label: 'Rename section' })}
                onContextMenu={sectionMenu} renameRequest={renameRequest}
                regionTitle={r => `${r.label}: bars ${Math.round(barAtSeconds(r.start))}–${Math.round(barAtSeconds(r.end)) - 1}${loopText(r.id) ? `, ${loopText(r.id)}` : ''}`} />
              <RegionLane regions={loops} pxPerSec={pxPerSec} height={LOOP_LANE}
                limits={{ min: 0, minLength: secondsAtBar(2) - secondsAtBar(1), snap: snapBar }}
                onSelect={id => select(id ? { kind: 'section', id } : null)}
                onChange={setLoopBars} onContextMenu={sectionMenu}
                regionTitle={r => {
                  const s = music.sections.find(x => x.id === r.id)
                  return s ? `${s.name} ${loopText(s.id)}: drag an edge to loop part of it, the bars before it play once on the way in` : ''
                }} />
              {tracks.length > 0 && (
                <NoteLanes lanes={trackLanes} notes={trackEvents} pxPerSec={pxPerSec} laneHeight={EVENT_LANE} width={width} snap={snapTime}
                  colors={TRACK_COLORS}
                  onAdd={(t, lane, length) => addEventAt(t, lane, length)}
                  onMove={(ids, dt, dLane) => {
                    const first = trackEvents.find(n => ids.includes(n.id))
                    if (!first) return
                    nudgeEvents(ids, beatOfTime(first.t + dt) - map.beatAtSeconds(first.t), dLane)
                  }}
                  onResize={(id, length) => {
                    const n = trackEvents.find(x => x.id === id)
                    if (!n) return
                    const beats = length > 0 ? beatOfTime(n.t + length) - map.beatAtSeconds(n.t) : 0
                    edit(m => setEventLength(m, id, beats), { label: 'Event length' })
                  }}
                  onTrimStart={(id, t) => {
                    const hit = eventAt(music, id)
                    if (!hit) return
                    const endBeat = hit.event.beat + (hit.event.length ?? 0)
                    const beat = Math.min(endBeat, beatOfTime(t))
                    let key = id
                    edit(m => { const r = setEventStart(m, id, beat, endBeat - beat); key = r.key; return r.music }, { label: 'Event start' })
                    select({ kind: 'event', keys: [key] })
                  }}
                  onSelect={ids => select(ids.length ? { kind: 'event', keys: [...ids] } : null)}
                  onDelete={ids => deleteEvents(ids)}
                  onNoteMenu={eventMenu} onLaneMenu={laneMenu} />
              )}
              <div className='border-t border-border/60' style={{ height: EVENT_LANE, width }} />
              {music.stems.map(stem => (
                <StemLane key={stem.id} sampleId={stem.sampleId} offset={-music.offset} pxPerSec={pxPerSec} width={width} onsets={showOnsets}
                  selected={selection?.kind === 'stem' && selection.id === stem.id} onSelect={() => select({ kind: 'stem', id: stem.id })}
                  onMenu={e => stemMenu(stem.id, e)} />
              ))}
              {/* The playhead: where it plays, or (dimmed) where a pause holds or Play will start. */}
              <div ref={headRef} className='pointer-events-none absolute top-0 bottom-0 left-0 w-px bg-highlight' />
            </div>
            {music.stems.length === 0 && (
              <div className='pointer-events-none p-4 text-ui-sm text-dim'>Add stems in Properties ▸ Stems: each a sample playing along the whole piece.</div>
            )}
          </div>
        </div>
        {menu.element}
      </div>
    </DocScope>
  )
}

/**
 * One stem's lane: its sample's waveform on the music's clock (shifted by the music's offset into the audio), and with
 * `onsets` a tick where each sound in it starts.
 */
function StemLane(props: { sampleId: string; offset: number; pxPerSec: number; width: number; selected: boolean; onsets: boolean; onSelect: () => void; onMenu: (e: React.MouseEvent) => void }) {
  const peaks = useSamplePeaks(props.sampleId)
  const onsets = useMemo(() => (props.onsets && peaks ? detectOnsets(peaks.rms, peaks.rmsWindow) : []), [props.onsets, peaks])
  return (
    <div className={cn('relative border-t border-border', props.selected && 'bg-primary/10')} style={{ height: STEM, width: props.width }}
      onPointerDown={e => { if (e.button === 0) props.onSelect() }} onContextMenu={props.onMenu}>
      <WaveformView pyramid={peaks?.pyramid ?? null} viewStart={0} pxPerSec={props.pxPerSec} offset={props.offset} height={STEM - 2}
        colorToken={props.selected ? '--highlight' : '--accent'} />
      {onsets.map(t => (
        <div key={t} className='pointer-events-none absolute top-0 bottom-0 w-px bg-warning/70' style={{ left: (t + props.offset) * props.pxPerSec }} />
      ))}
    </div>
  )
}
