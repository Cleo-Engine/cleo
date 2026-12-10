import { useRef, useState } from 'react'
import { NumberInput, CloseIcon, MetronomeIcon, OnsetIcon } from '@cleo/app-kit/ui'
import type { MusicData } from 'cleo'
import { useMusic } from './MusicEditorContext'
import { bpmFromTaps } from './tapTempo'
import { useSamplePeaks } from '../sound/samplePeaks'
import { detectOnsets } from '../sound/sliceDetect'

// The Clock card's tempo tools, under its tempo and meter: tap tempo, the first stem's first sound as bar 1 (Fit
// offset), and the tempo and meter changes along the music. Every edit is an undo step; documented in music.md.

const sortedBy = <T,>(list: T[], key: (x: T) => number) => [...list].sort((a, b) => key(a) - key(b))

export default function TempoFields() {
  const { music, edit } = useMusic()
  const taps = useRef<number[]>([])
  const [tapped, setTapped] = useState<number | null>(null)
  const firstStem = music?.stems[0] ?? null
  const peaks = useSamplePeaks(firstStem?.sampleId ?? null)
  if (!music) return null
  const set = (change: (m: MusicData) => MusicData, label: string, coalesce?: string) => edit(change, { label, ...(coalesce ? { coalesce } : {}) })
  const tempoChanges = music.tempoChanges ?? []
  const meterChanges = music.meterChanges ?? []

  const tap = (e: React.PointerEvent) => {
    taps.current = [...taps.current, e.timeStamp].slice(-32)
    const bpm = bpmFromTaps(taps.current)
    setTapped(bpm)
    if (bpm !== null) set(m => ({ ...m, tempo: Math.round(bpm * 10) / 10 }), 'Tap tempo', 'tempo')
  }
  const fitOffset = () => {
    if (!peaks) return
    const [first] = detectOnsets(peaks.rms, peaks.rmsWindow)
    if (first !== undefined) set(m => ({ ...m, offset: Math.round(first * 1000) / 1000 }), 'Fit offset')
  }

  return (
    <div className='flex flex-col gap-1'>
      <div className='flex items-center gap-1'>
        <button type='button' className='flex items-center gap-1 rounded border border-border px-2 py-0.5 text-ui-xs text-dim hover:text-fg'
          title='Tap tempo: tap along with the beat; the tempo follows your taps' onPointerDown={tap}>
          <span className='block h-3 w-3'><MetronomeIcon /></span>
          {tapped !== null && <span className='tabular-nums'>{tapped}</span>}
        </button>
        <button type='button' className='flex items-center gap-1 rounded border border-border px-2 py-0.5 text-ui-xs text-dim hover:text-fg disabled:opacity-40'
          title='Fit offset: put bar 1 on the first sound of the first stem' disabled={!peaks} onClick={fitOffset}>
          <span className='block h-3 w-3'><OnsetIcon /></span>
        </button>
      </div>

      <div className='mt-1 flex items-center text-ui-xs text-dim'>
        <span className='flex-1' title='From a beat, another tempo'>Tempo changes</span>
        <button type='button' className='px-1 text-ui-sm hover:text-fg' title='Add a tempo change'
          onClick={() => set(m => {
            const last = (m.tempoChanges ?? []).at(-1)
            const beat = (last?.beat ?? 0) + 16
            return { ...m, tempoChanges: [...(m.tempoChanges ?? []), { beat, bpm: last?.bpm ?? m.tempo }] }
          }, 'Add tempo change')}>+</button>
      </div>
      {tempoChanges.map((c, i) => (
        <div key={i} className='flex items-center gap-1'>
          <span className='text-ui-2xs text-dim'>Beat</span>
          <NumberInput className='w-16' value={c.beat} min={0.25} step={1} title='The music beat it starts at (from 0 at bar 1)'
            onChange={v => set(m => ({ ...m, tempoChanges: sortedBy((m.tempoChanges ?? []).map((x, j) => (j === i ? { ...x, beat: Math.max(0.25, v) } : x)), x => x.beat) }), 'Tempo change', `tc-beat:${i}`)} />
          <NumberInput className='w-16' value={c.bpm} min={20} max={400} step={1} title='Beats per minute from there'
            onChange={v => set(m => ({ ...m, tempoChanges: (m.tempoChanges ?? []).map((x, j) => (j === i ? { ...x, bpm: v } : x)) }), 'Tempo change', `tc-bpm:${i}`)} />
          <span className='text-ui-2xs text-dim'>bpm</span>
          <button type='button' className='ml-auto p-0.5 text-dim hover:text-danger-fg' title='Remove this tempo change'
            onClick={() => set(m => ({ ...m, tempoChanges: (m.tempoChanges ?? []).filter((_, j) => j !== i) }), 'Remove tempo change')}>
            <span className='block h-3 w-3'><CloseIcon /></span>
          </button>
        </div>
      ))}

      <div className='mt-1 flex items-center text-ui-xs text-dim'>
        <span className='flex-1' title='From a bar, another meter'>Meter changes</span>
        <button type='button' className='px-1 text-ui-sm hover:text-fg' title='Add a meter change'
          onClick={() => set(m => {
            const last = (m.meterChanges ?? []).at(-1)
            return { ...m, meterChanges: [...(m.meterChanges ?? []), { bar: (last?.bar ?? 1) + 4, beatsPerBar: last?.beatsPerBar ?? m.beatsPerBar }] }
          }, 'Add meter change')}>+</button>
      </div>
      {meterChanges.map((c, i) => (
        <div key={i} className='flex items-center gap-1'>
          <span className='text-ui-2xs text-dim'>Bar</span>
          <NumberInput className='w-16' value={c.bar} min={2} step={1} title='The bar it starts at'
            onChange={v => set(m => ({ ...m, meterChanges: sortedBy((m.meterChanges ?? []).map((x, j) => (j === i ? { ...x, bar: Math.max(2, Math.round(v)) } : x)), x => x.bar) }), 'Meter change', `mc-bar:${i}`)} />
          <NumberInput className='w-16' value={c.beatsPerBar} min={1} max={16} step={1} title='Beats per bar from there'
            onChange={v => set(m => ({ ...m, meterChanges: (m.meterChanges ?? []).map((x, j) => (j === i ? { ...x, beatsPerBar: Math.round(v) } : x)) }), 'Meter change', `mc-per:${i}`)} />
          <span className='text-ui-2xs text-dim'>beats</span>
          <button type='button' className='ml-auto p-0.5 text-dim hover:text-danger-fg' title='Remove this meter change'
            onClick={() => set(m => ({ ...m, meterChanges: (m.meterChanges ?? []).filter((_, j) => j !== i) }), 'Remove meter change')}>
            <span className='block h-3 w-3'><CloseIcon /></span>
          </button>
        </div>
      ))}
    </div>
  )
}
