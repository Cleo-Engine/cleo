import { useEffect, useRef, useState } from 'react'
import { musicBarSeconds, musicPartId, sectionStart, sectionLength } from 'cleo'
import type { MusicData } from 'cleo'
import { DocScope, Slider, cn, PlayIcon, StopIcon, StingerIcon, JOINED_GROUP_CLASS, JOINED_DIVIDER_CLASS } from '@cleo/app-kit/ui'
import { RegionLane, TimeRuler } from '@cleo/app-kit/timeline'
import { WaveformView } from '@cleo/app-kit/audio'
import { useCleoEngine } from '../EngineContext'
import { useSamplePeaks } from '../sound/samplePeaks'
import { useMusic } from './MusicEditorContext'

// The music tab's arrangement, in the viewport's place: the song along bars — its sections (drag to move and resize,
// across empty lane to make one, double-click to rename), its markers on the ruler, a lane per stem with its waveform
// placed on the song's clock — with the preview's transport, its sections and stingers to play, and its intensity.
// Its settings are in Properties.

const HEADER = 150
const RULER = 22
const LANE = 26
const STEM = 46
const SECTION_COLORS = ['#7c6cf0', '#3fa7a0', '#d0884a', '#c25b8e', '#5b8fd0', '#8fae4a']

export default function MusicTabView() {
  const { editorMode, soundSamples } = useCleoEngine()
  const { asset, music, edit, rename, selection, select, preview } = useMusic()
  const [pxPerBar, setPxPerBar] = useState(48)
  const scrollRef = useRef<HTMLDivElement>(null)
  const headRef = useRef<HTMLDivElement>(null)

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

  if (editorMode !== 'music' || !asset || !music) return null
  const bar = musicBarSeconds(music)
  const pxPerSec = pxPerBar / bar
  const lastBar = Math.max(16, ...music.sections.map(s => s.startBar - 1 + s.bars)) + 4
  const width = lastBar * pxPerBar
  const snapBar = (t: number) => Math.round(t / bar) * bar
  const grid = { mode: 'bars' as const, tempo: music.tempo, beatsPerBar: music.beatsPerBar }
  const sampleName = (id: string) => soundSamples.find(s => s.id === id)?.name ?? 'missing sample'

  const regions = music.sections.map((s, i) => ({
    id: s.id, label: s.loop ? `${s.name} ↻` : s.name,
    start: sectionStart(music, s), end: sectionStart(music, s) + sectionLength(music, s),
    color: SECTION_COLORS[i % SECTION_COLORS.length],
    selected: selection?.kind === 'section' && selection.id === s.id,
  }))
  const markers = music.markers.map(m => ({
    t: ((m.bar - 1) * music.beatsPerBar + (m.beat - 1)) * (bar / music.beatsPerBar), name: m.name,
    selected: selection?.kind === 'marker' && selection.id === m.id,
  }))
  const setSection = (id: string, startBar: number, bars: number, final: boolean) => edit(
    (m: MusicData) => ({ ...m, sections: m.sections.map(s => (s.id === id ? { ...s, startBar, bars } : s)) }),
    { label: 'Move section', ...(final ? {} : { coalesce: `section:${id}` }) })

  return (
    <DocScope page='studio/music'>
      <div className='absolute inset-0 flex flex-col bg-surface-sunken text-fg'>
        {/* Toolbar: the transport, the sections and stingers to play, the intensity, the zoom. */}
        <div className='flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-2 py-1.5'>
          <input className='w-36 rounded border border-border bg-control px-1.5 py-0.5 text-ui-sm' value={asset.name}
            onChange={e => rename(e.target.value)} title='The song’s name, which its events carry' />
          <div className={JOINED_GROUP_CLASS}>
            <button type='button' className='px-2 py-1 text-dim hover:text-fg' title='Play from the song’s start section'
              onClick={() => preview.play()}><span className='block h-3.5 w-3.5'><PlayIcon /></span></button>
            <button type='button' className={cn(JOINED_DIVIDER_CLASS, 'px-2 py-1 text-dim hover:text-fg')} title='Stop, fading out'
              onClick={() => preview.stop()}><span className='block h-3.5 w-3.5'><StopIcon /></span></button>
          </div>
          <span className='text-ui-xs tabular-nums text-dim' title='Tempo and meter (Properties ▸ Song)'>{music.tempo} bpm · {music.beatsPerBar}/4</span>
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
          <div className='ml-auto flex items-center gap-2'>
            <div className='w-48'>
              <Slider label='Intensity' min={0} max={1} step={0.01} value={preview.intensity} onChange={preview.setIntensity} readoutClassName='w-[40px]' />
            </div>
            <div className={JOINED_GROUP_CLASS}>
              <button type='button' className='px-2 py-0.5 text-dim hover:text-fg' title='Zoom out' onClick={() => setPxPerBar(p => Math.max(12, p / 1.5))}>−</button>
              <button type='button' className={cn(JOINED_DIVIDER_CLASS, 'px-2 py-0.5 text-dim hover:text-fg')} title='Zoom in' onClick={() => setPxPerBar(p => Math.min(400, p * 1.5))}>+</button>
            </div>
          </div>
        </div>

        <div className='flex min-h-0 flex-1'>
          {/* Row headers. */}
          <div className='shrink-0 border-r border-border' style={{ width: HEADER }}>
            <div style={{ height: RULER }} />
            <div className='flex items-center px-2 text-ui-xs text-dim' style={{ height: LANE }} title='The song’s sections: drag across the lane to add one'>Sections</div>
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
              {/* The ruler draws itself over its box (absolute): this is its box. */}
              <div className='relative' style={{ height: RULER }}>
                <TimeRuler from={0} to={lastBar * bar} pxPerSec={pxPerSec} height={RULER} grid={grid} markers={markers}
                  onMarkerPointerDown={i => select({ kind: 'marker', id: music.markers[i].id })} />
              </div>
              <RegionLane regions={regions} pxPerSec={pxPerSec} height={LANE}
                limits={{ min: 0, minLength: bar, snap: snapBar }}
                onSelect={id => select(id ? { kind: 'section', id } : null)}
                onChange={(id, r, final) => setSection(id, Math.round(r.start / bar) + 1, Math.max(1, Math.round((r.end - r.start) / bar)), final)}
                onCreate={r => {
                  const id = musicPartId('section')
                  edit(m => ({ ...m, sections: [...m.sections, { id, name: `Section ${m.sections.length + 1}`, startBar: Math.round(r.start / bar) + 1, bars: Math.max(1, Math.round((r.end - r.start) / bar)), loop: true, next: null }] }), { label: 'Add section' })
                  select({ kind: 'section', id })
                }}
                onRename={(id, label) => edit(m => ({ ...m, sections: m.sections.map(s => (s.id === id ? { ...s, name: label.replace(/ ↻$/, '') || s.name } : s)) }), { label: 'Rename section' })}
                regionTitle={r => `${r.label.replace(/ ↻$/, '')}: bars ${Math.round(r.start / bar) + 1}–${Math.round(r.end / bar)}`} />
              {music.stems.map(stem => (
                <StemLane key={stem.id} sampleId={stem.sampleId} offset={-music.offset} pxPerSec={pxPerSec} width={width}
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

/** One stem's lane: its sample's waveform on the song's clock (shifted by the song's offset into the audio). */
function StemLane(props: { sampleId: string; offset: number; pxPerSec: number; width: number; selected: boolean; onSelect: () => void }) {
  const peaks = useSamplePeaks(props.sampleId)
  return (
    <div className={cn('border-t border-border', props.selected && 'bg-primary/10')} style={{ height: STEM, width: props.width }}
      onPointerDown={props.onSelect}>
      <WaveformView pyramid={peaks?.pyramid ?? null} viewStart={0} pxPerSec={props.pxPerSec} offset={props.offset} height={STEM - 2}
        colorToken={props.selected ? '--highlight' : '--accent'} />
    </div>
  )
}
