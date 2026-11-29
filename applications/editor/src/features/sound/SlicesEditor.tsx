import { useState } from 'react'
import type { SoundSlice } from 'cleo'
import { Button, Field, NumberInput, Section, Slider, TextInput, hintClass } from '@cleo/app-kit/ui'
import { PlayIcon } from '@cleo/app-kit/ui'
import { useSound } from './SoundContext'
import { detectSlices, nextSliceName, normalizeSlices } from './sliceDetect'

// The sample's SLICES in its Properties: named portions of the one file, each played on its own by a Sound node
// (its Plays row), so every variation of a footstep can live in one recording. Rows here; bands on the waveform,
// whose edges drag and which play when clicked. Detect finds them from the recording's loudness.

export default function SlicesEditor() {
  const { asset, patch, peaks, position, playSlice, duration, chosenSlice, chooseSlice } = useSound()
  const props = { chosen: chosenSlice, onChoose: chooseSlice }
  const [sensitivity, setSensitivity] = useState(0.35)
  const [prefix, setPrefix] = useState('Slice')
  if (!asset) return null
  const slices = asset.settings.slices ?? []

  // None is no list at all, as a sample that never had slices (so its file stays as it was).
  const write = (next: SoundSlice[]) => patch({ slices: next.length ? next : undefined })
  const update = (i: number, p: Partial<SoundSlice>) => write(slices.map((s, k) => (k === i ? { ...s, ...p } : s)))

  const add = () => {
    // At the playhead, half a second long (or to the end of the file).
    const start = Math.min(Math.max(0, position), Math.max(0, duration - 0.05))
    const end = Math.min(duration || start + 0.5, start + 0.5)
    const name = nextSliceName(slices, prefix)
    write([...slices, { name, start: round(start), end: round(Math.max(end, start + 0.05)) }].sort((a, b) => a.start - b.start))
    props.onChoose(name)
  }

  const detect = () => {
    if (!peaks) return
    const found = detectSlices(peaks.rms, peaks.rmsWindow, { sensitivity, prefix })
    write(found)
    props.onChoose(found[0]?.name ?? null)
  }

  const rename = (i: number, name: string) => {
    const clean = name.trim()
    if (!clean || slices.some((s, k) => k !== i && s.name === clean)) return
    if (props.chosen === slices[i].name) props.onChoose(clean)
    update(i, { name: clean })
  }

  return (
    <Section title='Slices' className='mb-0 flex flex-col gap-1'>
      <div className={hintClass}>
        Named parts of this one file, each played on its own: a Sound node plays one, or a random one each time.
        Click a band on the waveform to hear it; drag its edges.
      </div>
      {slices.map((s, i) => (
        <div key={i} className={`flex items-center gap-1 rounded px-1 ${props.chosen === s.name ? 'bg-primary/20' : ''}`}
          onClick={() => props.onChoose(s.name)}>
          <TextInput className='flex-1 min-w-0' value={s.name} onChange={v => rename(i, v)} title='The slice&apos;s name, what a Sound node plays it by' />
          <NumberInput className='w-[64px]' value={s.start} min={0} step={0.01} onChange={v => update(i, { start: Math.min(v, s.end - 0.001) })} title='Start, in seconds' />
          <NumberInput className='w-[64px]' value={s.end} min={0} step={0.01} onChange={v => update(i, { end: Math.max(v, s.start + 0.001) })} title='End, in seconds' />
          <NumberInput className='w-[52px]' value={s.gain ?? 0} min={-24} max={24} step={0.5}
            onChange={v => update(i, { gain: Math.abs(v) < 0.05 ? undefined : Math.max(-24, Math.min(24, v)) })} title='Level, in dB: this slice louder or quieter than the sample' />
          <Button size='icon' variant='ghost' title={`Play ${s.name}`} onClick={e => { e.stopPropagation(); props.onChoose(s.name); playSlice(s.name) }}>
            <span className='inline-flex w-3.5 h-3.5'><PlayIcon /></span>
          </Button>
          <Button size='sm' variant='remove' title={`Delete ${s.name}`} onClick={e => { e.stopPropagation(); write(slices.filter((_, k) => k !== i)) }}>✕</Button>
        </div>
      ))}
      <div className='flex items-center gap-1 mt-1'>
        <Button size='sm' onClick={add} title='A new slice at the playhead, half a second long'>Add</Button>
        <Button size='sm' onClick={detect} disabled={!peaks}
          title={peaks ? 'Find the sounds in the recording and make a slice of each (replaces these)' : 'The waveform is still decoding'}>
          Detect
        </Button>
        {slices.length > 0 && peaks &&
          <Button size='sm' onClick={() => write(normalizeSlices(slices, peaks))}
            title='Set every slice&apos;s level so its loudest moment is at -3 dB: the variations play evenly'>Normalize</Button>}
        {slices.length > 0 &&
          <Button size='sm' variant='ghost' onClick={() => { write([]); props.onChoose(null) }} title='Delete every slice'>Clear</Button>}
      </div>
      <Slider label='Sensitivity' min={0.05} max={0.9} step={0.01} value={sensitivity} onChange={setSensitivity}
        title='How loud a sound must rise to be found: lower finds quieter ones' />
      <Field label='Name prefix'>
        <TextInput value={prefix} onChange={setPrefix} title='Detected and added slices are named this and a number' />
      </Field>
    </Section>
  )
}

const round = (v: number) => Math.round(v * 1000) / 1000
