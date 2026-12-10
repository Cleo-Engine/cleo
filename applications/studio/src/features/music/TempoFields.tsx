import { useRef, useState } from 'react'
import { Field, NumberInput, CloseIcon, MetronomeIcon, OnsetIcon, cn, hintClass } from '@cleo/app-kit/ui'
import type { MusicData } from 'cleo'
import { useMusic } from './MusicEditorContext'
import { bpmFromTaps } from './tapTempo'
import { useSamplePeaks } from '../sound/samplePeaks'
import { detectOnsets } from '../sound/sliceDetect'
import { FIRST_TEMPO_BEAT, moveMeterChange, moveTempoChange, removeMeterChange, removeTempoChange, setMeterAt, setTempoAt } from './tempoEdit'

// The Clock card's tempo and meter: only the one selected in the music tab's tempo lane (a click on it), or, with none
// selected, the opening tempo and meter; then the tempo tools, tap tempo and the first stem's first sound as bar 1 (Fit
// offset). The changes themselves are added, moved and deleted in the lane. Every edit is an undo step; documented in
// music.md.

const tool = 'flex items-center gap-1 rounded border border-border px-2 py-0.5 text-ui-xs text-dim hover:text-fg disabled:opacity-40'

/** The tempo or meter selected in the tempo lane, or the opening ones with none selected. */
export function ClockChange() {
  const { music, edit, selection, select } = useMusic()
  if (!music) return null
  const set = (change: (m: MusicData) => MusicData, label: string, coalesce?: string) => edit(change, { label, ...(coalesce ? { coalesce } : {}) })
  const tempoField = (beat: number, bpm: number) => (
    <Field label='Tempo'>
      <NumberInput value={bpm} min={20} max={400} step={1}
        onChange={v => set(m => setTempoAt(m, beat, Math.min(400, Math.max(20, v))), beat > 0 ? 'Tempo change' : 'Tempo', `tempo:${beat}`)} />
    </Field>
  )
  const meterField = (bar: number, beatsPerBar: number) => (
    <Field label='Beats per bar'>
      <NumberInput value={beatsPerBar} min={1} max={16} step={1}
        onChange={v => set(m => setMeterAt(m, bar, Math.min(16, Math.max(1, Math.round(v)))), bar > 1 ? 'Meter change' : 'Beats per bar', `meter:${bar}`)} />
    </Field>
  )
  const remove = (title: string, onClick: () => void) => (
    <button type='button' className={cn(tool, 'self-start hover:text-danger-fg')} title={title} onClick={onClick}>
      <span className='block h-3 w-3'><CloseIcon /></span>
    </button>
  )

  if (selection?.kind === 'tempo') {
    const change = selection.beat > 0 ? (music.tempoChanges ?? []).find(c => c.beat === selection.beat) : undefined
    if (selection.beat <= 0 || !change) return tempoField(0, music.tempo)
    return (
      <>
        <Field label='From beat'>
          <NumberInput value={change.beat} min={FIRST_TEMPO_BEAT} step={1} title='The music beat it starts at (from 0 at bar 1)'
            onChange={v => {
              const to = Math.round(Math.max(FIRST_TEMPO_BEAT, v) * 1e6) / 1e6
              if (to === change.beat) return
              set(m => moveTempoChange(m, change.beat, to), 'Move tempo change')
              select({ kind: 'tempo', beat: to })
            }} />
        </Field>
        {tempoField(change.beat, change.bpm)}
        {remove('Delete this tempo change: the tempo before it runs on', () => { set(m => removeTempoChange(m, change.beat), 'Delete tempo change'); select(null) })}
      </>
    )
  }
  if (selection?.kind === 'meter') {
    const change = selection.bar > 1 ? (music.meterChanges ?? []).find(c => c.bar === selection.bar) : undefined
    if (selection.bar <= 1 || !change) return meterField(1, music.beatsPerBar)
    return (
      <>
        <Field label='From bar'>
          <NumberInput value={change.bar} min={2} step={1} title='The bar it starts at'
            onChange={v => {
              const to = Math.max(2, Math.round(v))
              if (to === change.bar) return
              set(m => moveMeterChange(m, change.bar, to), 'Move meter change')
              select({ kind: 'meter', bar: to })
            }} />
        </Field>
        {meterField(change.bar, change.beatsPerBar)}
        {remove('Delete this meter change: the meter before it runs on', () => { set(m => removeMeterChange(m, change.bar), 'Delete meter change'); select(null) })}
      </>
    )
  }
  return (
    <>
      {tempoField(0, music.tempo)}
      {meterField(1, music.beatsPerBar)}
      <span className={hintClass}>Click a tempo or meter change in the tempo lane to set it here; click the lane to add one.</span>
    </>
  )
}

/** Tap tempo and Fit offset. */
export default function TempoFields() {
  const { music, edit } = useMusic()
  const taps = useRef<number[]>([])
  const [tapped, setTapped] = useState<number | null>(null)
  const firstStem = music?.stems[0] ?? null
  const peaks = useSamplePeaks(firstStem?.sampleId ?? null)
  if (!music) return null
  const set = (change: (m: MusicData) => MusicData, label: string, coalesce?: string) => edit(change, { label, ...(coalesce ? { coalesce } : {}) })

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
    <div className='flex items-center gap-1'>
      <button type='button' className={tool} title='Tap tempo: tap along with the beat; the opening tempo follows your taps' onPointerDown={tap}>
        <span className='block h-3 w-3'><MetronomeIcon /></span>
        {tapped !== null && <span className='tabular-nums'>{tapped}</span>}
      </button>
      <button type='button' className={tool} title='Fit offset: put bar 1 on the first sound of the first stem' disabled={!peaks} onClick={fitOffset}>
        <span className='block h-3 w-3'><OnsetIcon /></span>
      </button>
    </div>
  )
}
