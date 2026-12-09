import { useEffect, useMemo, useRef, useState } from 'react'
import { musicBarSeconds, musicPartId, sectionStart, sectionLength, tempoMap } from 'cleo'
import type { MusicData, TempoMap } from 'cleo'
import {
  DocScope, Select, Slider, cn, PlayIcon, StopIcon, StingerIcon, MetronomeIcon, RecordIcon, NoteTickIcon, OnsetIcon,
  JOINED_GROUP_CLASS, JOINED_DIVIDER_CLASS,
} from '@cleo/app-kit/ui'
import { NoteLanes, RegionLane, TimeRuler } from '@cleo/app-kit/timeline'
import { WaveformView } from '@cleo/app-kit/audio'
import { useCleoEngine } from '../EngineContext'
import { useSamplePeaks } from '../sound/samplePeaks'
import { detectOnsets } from '../sound/sliceDetect'
import { SNAP_DIVISIONS, useMusic } from './MusicEditorContext'
import { addChart, addNote, moveNotes, noteKey, removeNotes, setNoteLength, snapBeat } from './chartEdit'
import { addEvent, addTrack, eventKey, moveEvents, nextEventName, removeEvents, setEventLength } from './eventEdit'

// The music tab's arrangement, in the viewport's place: the song along bars — its sections (drag to move and resize,
// across empty lane to make one, double-click to rename), the lanes of the chart being edited (click for a tap, drag
// for a hold, drag notes to move them), its event tracks (a lane each, its events named on it, edited as notes are),
// a lane per stem with its waveform placed on the song's clock (and, on demand, where each sound in it starts) — with
// the preview's transport, its sections and stingers to play, its metronome and assist ticks, recording by playing
// along, and its intensity. Its settings are in Properties. Every bar and beat follows the song's tempo map.

const HEADER = 150
const RULER = 22
const LANE = 26
const NOTE_LANE = 22
const EVENT_LANE = 22
const TRACK_COLORS = ['#e0b24a', '#5bb0d0', '#d06a5b', '#9a7cf0', '#6cc08a', '#d08ac0']
const STEM = 46
const SECTION_COLORS = ['#7c6cf0', '#3fa7a0', '#d0884a', '#c25b8e', '#5b8fd0', '#8fae4a']
const SNAP_LABEL: Record<number, string> = { 1: '1 beat', 2: '1/2 beat', 3: '1/3 beat', 4: '1/4 beat', 6: '1/6 beat', 8: '1/8 beat' }

/** Bars on the song's tempo map: where bar `b` starts, and the bar (fractional) at song seconds `t`. */
function barClock(map: TempoMap) {
  const secondsAtBar = (b: number) => map.secondsAtBeat(map.beatAtBar(b))
  const barAtSeconds = (t: number) => { const w = map.barAt(map.beatAtSeconds(Math.max(0, t))); return w.bar + w.beatInBar / w.beatsPerBar }
  return { secondsAtBar, barAtSeconds }
}

export default function MusicTabView() {
  const { editorMode, soundSamples } = useCleoEngine()
  const { asset, music, edit, rename, selection, select, preview, chart, chartId, setChartId, snap, setSnap } = useMusic()
  const [pxPerBar, setPxPerBar] = useState(48)
  const [showOnsets, setShowOnsets] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const headRef = useRef<HTMLDivElement>(null)
  const map = useMemo(() => (music ? tempoMap(music) : null), [music])

  // The playhead follows the preview's clock, without re-rendering the arrangement.
  useEffect(() => {
    let raf = 0
    const tick = () => {
      const t = preview.songTime()
      const el = headRef.current
      if (el && music) {
        if (t === null) el.style.display = 'none'
        else { el.style.display = 'block'; el.style.transform = `translateX(${(t / musicBarSeconds(music)) * pxPerBar}px)` }
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [preview, music, pxPerBar])

  if (editorMode !== 'music' || !asset || !music || !map) return null
  const pxPerSec = pxPerBar / musicBarSeconds(music)
  const { secondsAtBar, barAtSeconds } = barClock(map)
  const lastBar = Math.max(16, ...music.sections.map(s => s.startBar - 1 + s.bars)) + 4
  const end = secondsAtBar(lastBar + 1)
  const width = end * pxPerSec
  const snapBar = (t: number) => secondsAtBar(Math.max(1, Math.round(barAtSeconds(t))))
  const snapNote = (t: number) => map.secondsAtBeat(snapBeat(map.beatAtSeconds(Math.max(0, t)), snap))
  const sampleName = (id: string) => soundSamples.find(s => s.id === id)?.name ?? 'missing sample'

  const regions = music.sections.map((s, i) => ({
    id: s.id, label: s.loop ? `${s.name} ↻` : s.name,
    start: sectionStart(music, s), end: sectionStart(music, s) + sectionLength(music, s),
    color: SECTION_COLORS[i % SECTION_COLORS.length],
    selected: selection?.kind === 'section' && selection.id === s.id,
  }))
  const setSection = (id: string, startBar: number, bars: number, final: boolean) => edit(
    (m: MusicData) => ({ ...m, sections: m.sections.map(s => (s.id === id ? { ...s, startBar, bars } : s)) }),
    { label: 'Move section', ...(final ? {} : { coalesce: `section:${id}` }) })

  // The chart's notes in seconds, for the note lanes; selected ones by their keys.
  const selectedKeys = new Set(selection?.kind === 'note' ? selection.keys : [])
  const laneNotes = (chart?.notes ?? []).map(n => {
    const t = map.secondsAtBeat(n.beat)
    return { id: noteKey(n), t, lane: n.lane, length: n.length ? map.secondsAtBeat(n.beat + n.length) - t : 0, selected: selectedKeys.has(noteKey(n)) }
  })
  const beatOfTime = (t: number) => snapBeat(map.beatAtSeconds(Math.max(0, t)), snap)
  // The event tracks' events in seconds, a lane per track; selected ones by their keys.
  const tracks = music.eventTracks ?? []
  const selectedEvents = new Set(selection?.kind === 'event' ? selection.keys : [])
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
  const rulerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    preview.playFrom(Math.max(0, (e.clientX - r.left) / pxPerSec))
  }
  const toggle = (on: boolean) => cn('px-2 py-1', on ? 'bg-primary/20 text-highlight' : 'text-dim hover:text-fg')

  return (
    <DocScope page='studio/music'>
      <div className='absolute inset-0 flex flex-col bg-surface-sunken text-fg'>
        {/* Toolbar: the transport, the sections and stingers to play, the chart and its tools, the intensity, the zoom. */}
        <div className='flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-2 py-1.5'>
          <input className='w-36 rounded border border-border bg-control px-1.5 py-0.5 text-ui-sm' value={asset.name}
            onChange={e => rename(e.target.value)} title='The song’s name, which its events carry' />
          <div className={JOINED_GROUP_CLASS}>
            <button type='button' className='px-2 py-1 text-dim hover:text-fg' title='Play from the song’s start section (or click the ruler to play from there)'
              onClick={() => preview.play()}><span className='block h-3.5 w-3.5'><PlayIcon /></span></button>
            <button type='button' className={cn(JOINED_DIVIDER_CLASS, 'px-2 py-1 text-dim hover:text-fg')} title='Stop, fading out'
              onClick={() => preview.stop()}><span className='block h-3.5 w-3.5'><StopIcon /></span></button>
          </div>
          <span className='text-ui-xs tabular-nums text-dim' title='Tempo and meter at the start (Properties ▸ Song)'>{music.tempo} bpm · {music.beatsPerBar}/4</span>
          {/* Each section: click to move there by the song's rules (play from it when silent). */}
          <div className='flex flex-wrap gap-1'>
            {music.sections.map((s, i) => (
              <button key={s.id} type='button' className='rounded border px-1.5 py-0.5 text-ui-xs hover:text-fg'
                style={{ borderColor: SECTION_COLORS[i % SECTION_COLORS.length], color: preview.section() === s.name ? SECTION_COLORS[i % SECTION_COLORS.length] : undefined }}
                title={`Move to ${s.name}, as the song's rules say (or play from it)`} onClick={() => preview.goTo(s.id)}>{s.name}</button>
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
          {/* The chart being edited, the grid its notes snap to, and the tools for it. */}
          <Select className='w-28' value={chartId ?? ''} title='The chart being edited (Properties ▸ Charts adds one)'
            onChange={e => setChartId(e.target.value || null)} disabled={!(music.charts?.length)}>
            {(music.charts ?? []).length === 0 && <option value=''>No chart</option>}
            {(music.charts ?? []).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
          <Select className='w-24' value={String(snap)} title='Notes snap to this much of a beat'
            onChange={e => setSnap(Number(e.target.value))}>
            {SNAP_DIVISIONS.map(d => <option key={d} value={d}>{SNAP_LABEL[d]}</option>)}
          </Select>
          <div className={JOINED_GROUP_CLASS}>
            <button type='button' className={toggle(preview.recording)} disabled={!chart}
              title='Record: while it plays, keys 1 to 9 add notes to the chart’s lanes where you hear them (held: a hold)'
              onClick={() => preview.setRecording(!preview.recording)}><span className='block h-3.5 w-3.5'><RecordIcon /></span></button>
            <button type='button' className={cn(JOINED_DIVIDER_CLASS, toggle(preview.metronome))}
              title='Metronome: a tick on every beat while it plays' onClick={() => preview.setMetronome(!preview.metronome)}>
              <span className='block h-3.5 w-3.5'><MetronomeIcon /></span></button>
            <button type='button' className={cn(JOINED_DIVIDER_CLASS, toggle(preview.assist))} disabled={!chart}
              title='Assist: a tick on every note of the chart while it plays' onClick={() => preview.setAssist(!preview.assist)}>
              <span className='block h-3.5 w-3.5'><NoteTickIcon /></span></button>
            <button type='button' className={cn(JOINED_DIVIDER_CLASS, toggle(showOnsets))}
              title='Onsets: mark where each sound in the stems starts' onClick={() => setShowOnsets(v => !v)}>
              <span className='block h-3.5 w-3.5'><OnsetIcon /></span></button>
          </div>
          <div className='ml-auto flex items-center gap-2'>
            <div className='w-48'>
              <Slider label='Intensity' min={0} max={1} step={0.01} value={preview.intensity} onChange={preview.setIntensity} readoutClassName='w-[40px]' />
            </div>
            <div className={JOINED_GROUP_CLASS}>
              <button type='button' className='px-2 py-0.5 text-dim hover:text-fg' title='Zoom out' onClick={() => setPxPerBar(p => Math.max(12, p / 1.5))}>−</button>
              <button type='button' className={cn(JOINED_DIVIDER_CLASS, 'px-2 py-0.5 text-dim hover:text-fg')} title='Zoom in' onClick={() => setPxPerBar(p => Math.min(800, p * 1.5))}>+</button>
            </div>
          </div>
        </div>

        <div className='flex min-h-0 flex-1'>
          {/* Row headers. */}
          <div className='shrink-0 border-r border-border' style={{ width: HEADER }}>
            <div style={{ height: RULER }} />
            <div className='flex items-center px-2 text-ui-xs text-dim' style={{ height: LANE }} title='The song’s sections: drag across the lane to add one'>Sections</div>
            {chart ? chart.lanes.map((lane, i) => (
              <div key={lane.id} className='flex items-center border-t border-border/60 px-2 text-ui-xs' style={{ height: NOTE_LANE }}
                title={`${chart.name}: ${lane.name}. Click for a tap, drag for a hold${i < 9 ? `; key ${i + 1} records into it` : ''}`}>
                <span className='truncate'>{lane.name}</span>
              </div>
            )) : (
              <button type='button' className='flex w-full items-center border-t border-border/60 px-2 text-left text-ui-xs text-dim hover:text-fg' style={{ height: NOTE_LANE }}
                title='Add a rhythm chart to the song' onClick={() => {
                  let made = ''
                  edit(m => { const r = addChart(m); made = r.id; return r.music }, { label: 'Add chart' })
                  if (made) setChartId(made)
                }}>+</button>
            )}
            {tracks.map((track, i) => (
              <div key={track.id} className='flex items-center gap-1 border-t border-border/60 px-2 text-ui-xs' style={{ height: EVENT_LANE }}
                title={`${track.name}: its events fire on the ${track.channel || 'Music node’s'} channel. Click for an event, drag for one that lasts`}>
                <span className='block h-2 w-2 shrink-0 rounded-full' style={{ background: TRACK_COLORS[i % TRACK_COLORS.length] }} />
                <span className='truncate'>{track.name}</span>
                <span className='ml-auto truncate text-ui-2xs text-dim'>{track.channel}</span>
              </div>
            ))}
            <button type='button' className='flex w-full items-center border-t border-border/60 px-2 text-left text-ui-xs text-dim hover:text-fg' style={{ height: EVENT_LANE }}
              title='Add an event track: a lane of events the song fires on one channel' onClick={() => newTrack()}>+</button>
            {music.stems.map(stem => (
              <button key={stem.id} type='button' style={{ height: STEM }}
                className={cn('flex w-full flex-col justify-center border-t border-border px-2 text-left',
                  selection?.kind === 'stem' && selection.id === stem.id ? 'bg-primary/15' : 'hover:bg-control-hover')}
                onClick={() => select({ kind: 'stem', id: stem.id })} title={`${stem.name}: ${sampleName(stem.sampleId)}`}>
                <span className='truncate text-ui-sm'>{stem.name}</span>
                <span className='truncate text-ui-2xs text-dim'>{sampleName(stem.sampleId)}{stem.intensity ? ` · ${Math.round(stem.intensity[0] * 100)}–${Math.round(stem.intensity[1] * 100)}%` : ''}</span>
              </button>
            ))}
          </div>
          {/* The arrangement, scrolled along the bars. */}
          <div ref={scrollRef} className='relative min-w-0 flex-1 overflow-auto'>
            <div className='relative' style={{ width }}>
              {/* The ruler draws itself over its box (absolute): this is its box. A click plays from there. */}
              <div className='relative' style={{ height: RULER }}>
                <TimeRuler from={0} to={end} pxPerSec={pxPerSec} height={RULER} grid={{ mode: 'beats', clock: map }}
                  onPointerDown={rulerDown} />
              </div>
              <RegionLane regions={regions} pxPerSec={pxPerSec} height={LANE}
                limits={{ min: 0, minLength: secondsAtBar(2) - secondsAtBar(1), snap: snapBar }}
                onSelect={id => select(id ? { kind: 'section', id } : null)}
                onChange={(id, r, final) => {
                  const startBar = Math.max(1, Math.round(barAtSeconds(r.start)))
                  setSection(id, startBar, Math.max(1, Math.round(barAtSeconds(r.end)) - startBar), final)
                }}
                onCreate={r => {
                  const id = musicPartId('section')
                  const startBar = Math.max(1, Math.round(barAtSeconds(r.start)))
                  const bars = Math.max(1, Math.round(barAtSeconds(r.end)) - startBar)
                  edit(m => ({ ...m, sections: [...m.sections, { id, name: `Section ${m.sections.length + 1}`, startBar, bars, loop: true, next: null }] }), { label: 'Add section' })
                  select({ kind: 'section', id })
                }}
                onRename={(id, label) => edit(m => ({ ...m, sections: m.sections.map(s => (s.id === id ? { ...s, name: label.replace(/ ↻$/, '') || s.name } : s)) }), { label: 'Rename section' })}
                regionTitle={r => `${r.label.replace(/ ↻$/, '')}: bars ${Math.round(barAtSeconds(r.start))}–${Math.round(barAtSeconds(r.end)) - 1}`} />
              {chart ? (
                <NoteLanes lanes={chart.lanes} notes={laneNotes} pxPerSec={pxPerSec} laneHeight={NOTE_LANE} width={width} snap={snapNote}
                  onAdd={(t, lane, length) => {
                    const beat = beatOfTime(t)
                    const beats = length > 0 ? beatOfTime(t + length) - beat : 0
                    edit(m => addNote(m, chart.id, { beat, lane, ...(beats > 0 ? { length: beats } : {}) }), { label: 'Add note' })
                    select({ kind: 'note', keys: [noteKey({ beat, lane })] })
                  }}
                  onMove={(ids, dt, dLane) => {
                    const first = laneNotes.find(n => ids.includes(n.id))
                    if (!first) return
                    const beats = beatOfTime(first.t + dt) - map.beatAtSeconds(first.t)
                    let moved: string[] = []
                    edit(m => { const r = moveNotes(m, chart.id, ids, beats, dLane); moved = r.keys; return r.music }, { label: 'Move notes' })
                    select({ kind: 'note', keys: moved })
                  }}
                  onResize={(id, length) => {
                    const n = laneNotes.find(x => x.id === id)
                    if (!n) return
                    const beats = length > 0 ? beatOfTime(n.t + length) - map.beatAtSeconds(n.t) : 0
                    edit(m => setNoteLength(m, chart.id, id, beats), { label: 'Note length' })
                  }}
                  onSelect={ids => select(ids.length ? { kind: 'note', keys: [...ids] } : null)}
                  onDelete={ids => { edit(m => removeNotes(m, chart.id, ids), { label: 'Delete notes' }); select(null) }} />
              ) : <div className='border-t border-border/60' style={{ height: NOTE_LANE, width }} />}
              {tracks.length > 0 && (
                <NoteLanes lanes={trackLanes} notes={trackEvents} pxPerSec={pxPerSec} laneHeight={EVENT_LANE} width={width} snap={snapNote}
                  colors={TRACK_COLORS}
                  onAdd={(t, lane, length) => {
                    const track = tracks[lane]
                    if (!track) return
                    const beat = beatOfTime(t)
                    const beats = length > 0 ? beatOfTime(t + length) - beat : 0
                    let key = ''
                    edit(m => { const r = addEvent(m, track.id, { beat, name: nextEventName(track), ...(beats > 0 ? { length: beats } : {}) }); key = r.key; return r.music }, { label: 'Add event' })
                    select({ kind: 'event', keys: [key] })
                  }}
                  onMove={(ids, dt, dLane) => {
                    const first = trackEvents.find(n => ids.includes(n.id))
                    if (!first) return
                    const beats = beatOfTime(first.t + dt) - map.beatAtSeconds(first.t)
                    let moved: string[] = []
                    edit(m => { const r = moveEvents(m, ids, beats, dLane); moved = r.keys; return r.music }, { label: 'Move events' })
                    select({ kind: 'event', keys: moved })
                  }}
                  onResize={(id, length) => {
                    const n = trackEvents.find(x => x.id === id)
                    if (!n) return
                    const beats = length > 0 ? beatOfTime(n.t + length) - map.beatAtSeconds(n.t) : 0
                    edit(m => setEventLength(m, id, beats), { label: 'Event length' })
                  }}
                  onSelect={ids => select(ids.length ? { kind: 'event', keys: [...ids] } : null)}
                  onDelete={ids => { edit(m => removeEvents(m, ids), { label: 'Delete events' }); select(null) }} />
              )}
              <div className='border-t border-border/60' style={{ height: EVENT_LANE, width }} />
              {music.stems.map(stem => (
                <StemLane key={stem.id} sampleId={stem.sampleId} offset={-music.offset} pxPerSec={pxPerSec} width={width} onsets={showOnsets}
                  selected={selection?.kind === 'stem' && selection.id === stem.id} onSelect={() => select({ kind: 'stem', id: stem.id })} />
              ))}
              <div ref={headRef} className='pointer-events-none absolute top-0 bottom-0 left-0 w-px bg-highlight' style={{ display: 'none' }} />
            </div>
            {music.stems.length === 0 && (
              <div className='pointer-events-none p-4 text-ui-sm text-dim'>Add stems in Properties ▸ Stems: each a sample playing along the whole song.</div>
            )}
          </div>
        </div>
      </div>
    </DocScope>
  )
}

/**
 * One stem's lane: its sample's waveform on the song's clock (shifted by the song's offset into the audio), and with
 * `onsets` a tick where each sound in it starts.
 */
function StemLane(props: { sampleId: string; offset: number; pxPerSec: number; width: number; selected: boolean; onsets: boolean; onSelect: () => void }) {
  const peaks = useSamplePeaks(props.sampleId)
  const onsets = useMemo(() => (props.onsets && peaks ? detectOnsets(peaks.rms, peaks.rmsWindow) : []), [props.onsets, peaks])
  return (
    <div className={cn('relative border-t border-border', props.selected && 'bg-primary/10')} style={{ height: STEM, width: props.width }}
      onPointerDown={props.onSelect}>
      <WaveformView pyramid={peaks?.pyramid ?? null} viewStart={0} pxPerSec={props.pxPerSec} offset={props.offset} height={STEM - 2}
        colorToken={props.selected ? '--highlight' : '--accent'} />
      {onsets.map(t => (
        <div key={t} className='pointer-events-none absolute top-0 bottom-0 w-px bg-warning/70' style={{ left: (t + props.offset) * props.pxPerSec }} />
      ))}
    </div>
  )
}
