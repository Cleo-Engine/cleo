import { useMemo, useState } from 'react'
import type { SoundSlice } from 'cleo'
import {
  Button, Collapsable, ComboSelect, DocScope, Field, FileButton, NumberInput, Popover, Slider, TextInput, Toggle, PlayIcon,
  BusIcon, CloseIcon, hintClass,
} from '@cleo/app-kit/ui'
import { GainSlider, formatSeconds, gainToDb, dbToGain, semitonesToRate, rateToSemitones } from '@cleo/app-kit/audio'
import { useCleoEngine } from '../EngineContext'
import { formatDuration } from '../../utils/audioSources'
import { useSound } from './SoundContext'
import { EffectStack } from './EffectStack'
import { detectSlices, nextSliceName, normalizeSlices } from './sliceDetect'

// The sound-sample inspector, hosted in Properties: one card per concern, each with its rows' docs under
// audio.md › Sound samples. Levels read in dB, pitch in semitones, times in seconds; every edit is an undo step.

const card = 'w-full p-2 flex flex-col gap-1'

export default function SoundProperties() {
  const { asset, source, patch, peaks, replaceFile, selection, cursor, duration } = useSound()
  const { audioSettings, eventEmitter } = useCleoEngine()
  // The project's buses a sample can play on (an aux is fed by sends only).
  const buses = useMemo(() => audioSettings.mixer.buses.filter(b => b.kind === 'bus').map(b => ({ value: b.id, label: b.name })),
    [audioSettings.mixer.buses])

  if (!asset) return null
  const s = asset.settings
  const drag = { coalesce: true }

  return (
    <DocScope page='studio/audio' section='sound-samples'>
      <div className='flex flex-col'>
        <Collapsable title='Sample' persistKey='sound.sample'>
          <div className={card}>
            <div className='text-ui-sm'>
              {asset.source.kind === 'audio'
                ? source
                  ? `${source.name} · ${formatDuration(source.duration || peaks?.duration || 0)} · ${(source.byteSize / 1024).toFixed(0)} KB`
                  : 'The audio file this sample reads is missing. Its settings are intact.'
                : 'Registered at runtime: there is no file in the project behind this sample.'}
            </div>
            {asset.source.kind === 'audio' && (
              <FileButton accept='.wav,.mp3,.ogg,.m4a,.flac,.aac,.opus,.webm,audio/*' size='sm' variant='ghost' className='self-start'
                title='Play another audio file with these settings, keeping the sample (and every node playing it)'
                onFiles={files => { if (files[0]) void replaceFile(files[0]) }}>
                Replace file
              </FileButton>
            )}
          </div>
        </Collapsable>

        <Collapsable title='Playback' persistKey='sound.playback'>
          <div className={card}>
            <GainSlider label='Volume' value={gainToDb(s.volume)} maxDb={0}
              onChange={db => patch({ volume: Math.min(1, dbToGain(db)) }, { label: 'Volume', ...drag })} />
            <Slider label='Pitch' min={-12} max={24} step={0.1} value={Number(rateToSemitones(s.rate).toFixed(2))} unit='st'
              readoutClassName='w-[62px]' onReset={() => patch({ rate: 1 }, { label: 'Pitch' })}
              onChange={st => patch({ rate: Math.min(4, Math.max(0.5, semitonesToRate(st))) }, { label: 'Pitch', ...drag })} />
            <Slider label='Pan' min={-1} max={1} step={0.01} value={s.pan} readoutClassName='w-[62px]'
              readout={v => (Math.abs(v) < 0.005 ? 'C' : v < 0 ? `L ${Math.round(-v * 100)}` : `R ${Math.round(v * 100)}`)}
              onReset={() => patch({ pan: 0 }, { label: 'Pan' })}
              onChange={pan => patch({ pan }, { label: 'Pan', ...drag })} />
            <Toggle label='Preload' checked={s.preload} onChange={preload => patch({ preload }, { label: 'Preload' })} />
          </div>
        </Collapsable>

        <Collapsable title='Loop' persistKey='sound.loop'>
          <div className={card}>
            <Toggle label='Loop' checked={s.loop} onChange={loop => patch({ loop }, { label: loop ? 'Loop on' : 'Loop off' })} />
            {s.loop && (
              <>
                <Field label='Start'>
                  <NumberInput value={s.loopStart} min={0} step={0.001} onChange={loopStart => patch({ loopStart }, { label: 'Loop start', ...drag })} />
                </Field>
                <Field label='End'>
                  <NumberInput value={s.loopEnd} min={0} step={0.001} onChange={loopEnd => patch({ loopEnd }, { label: 'Loop end', ...drag })} />
                </Field>
                {selection && (
                  <Button size='sm' variant='ghost' className='self-start' title='Make the selection on the timeline the loop region (L)'
                    onClick={() => patch({ loopStart: selection.start, loopEnd: selection.end }, { label: 'Loop region' })}>
                    From selection
                  </Button>
                )}
              </>
            )}
          </div>
        </Collapsable>

        <Collapsable title='Fades' persistKey='sound.fades'>
          <div className={card}>
            <Slider label='In' min={0} max={10} step={0.005} scale={{ toPosition: v => Math.sqrt(v / 10), fromPosition: p => p * p * 10 }}
              unit='s' readoutClassName='w-[62px]' value={s.fadeIn} onReset={() => patch({ fadeIn: 0 }, { label: 'Fade in' })}
              onChange={fadeIn => patch({ fadeIn }, { label: 'Fade in', ...drag })} />
            <Slider label='Out' min={0} max={10} step={0.005} scale={{ toPosition: v => Math.sqrt(v / 10), fromPosition: p => p * p * 10 }}
              unit='s' readoutClassName='w-[62px]' value={s.fadeOut} onReset={() => patch({ fadeOut: 0 }, { label: 'Fade out' })}
              onChange={fadeOut => patch({ fadeOut }, { label: 'Fade out', ...drag })} />
          </div>
        </Collapsable>

        <Collapsable title='Routing' persistKey='sound.routing'>
          <div className={card}>
            <Field label='Bus'>
              <div className='flex items-center gap-1'>
                <div className='min-w-0 flex-1'>
                  <ComboSelect value={s.bus} onChange={bus => patch({ bus }, { label: 'Bus' })} choices={buses} noun='bus'
                    allowEmpty={false} allowCustom={false} />
                </div>
                <Button size='icon' variant='ghost' title='Open the Mixer' onClick={() => eventEmitter.emit('FOCUS_BOTTOM_TAB', 'Mixer')}>
                  <span className='block h-3.5 w-3.5'><BusIcon /></span>
                </Button>
              </div>
            </Field>
          </div>
        </Collapsable>

        {/* A sound caption: written on screen when one of its voices starts near the listener (and captions are on). */}
        <Collapsable title='Caption' persistKey='sound.caption'>
          <div className={card}>
            <Field label='Text'>
              <TextInput value={s.caption?.text ?? ''}
                onChange={text => patch({ caption: text.trim() ? { text, range: s.caption?.range ?? 20 } : undefined }, { label: 'Caption', coalesce: true })} />
            </Field>
            {s.caption && (
              <Slider label='Range' min={1} max={200} step={1} value={s.caption.range} readoutClassName='w-[62px]' readout={v => `${Math.round(v)} m`}
                onChange={range => patch({ caption: { ...s.caption!, range } }, { label: 'Caption range', ...drag })} />
            )}
          </div>
        </Collapsable>

        <Collapsable title='Slices' persistKey='sound.slices'>
          <div className={card}><SlicesTable cursor={cursor} duration={duration} /></div>
        </Collapsable>

        <Collapsable title='Effects' persistKey='sound.effects'>
          <div className={card}>
            <EffectStack effects={s.effects} onChange={(effects, final) => patch({ effects }, { label: 'Effects', coalesce: !final })} />
          </div>
        </Collapsable>
      </div>
    </DocScope>
  )
}

/** The slices as a table: name, start, end, length, level, play and remove; Add, Detect (in a popover), Normalize. */
function SlicesTable({ cursor, duration }: { cursor: number; duration: number }) {
  const { asset, patch, peaks, playSlice, chooseSlice, chosenSlices, chooseSlices, selection } = useSound()
  const [sensitivity, setSensitivity] = useState(0.35)
  const [prefix, setPrefix] = useState('Slice')
  if (!asset) return null
  const slices = asset.settings.slices ?? []
  // None is no list at all, as a sample that never had slices (so its file stays as it was).
  const write = (next: SoundSlice[], label: string, coalesce = false) => patch({ slices: next.length ? next : undefined }, { label, coalesce })
  const update = (i: number, p: Partial<SoundSlice>, label: string) => write(slices.map((s, k) => (k === i ? { ...s, ...p } : s)), label, true)
  const rename = (i: number, name: string) => {
    const clean = name.trim()
    if (!clean || slices.some((s, k) => k !== i && s.name === clean)) return
    if (chosenSlices.includes(slices[i].name)) chooseSlices(chosenSlices.map(n => (n === slices[i].name ? clean : n)))
    update(i, { name: clean }, 'Rename slice')
  }
  const add = () => {
    const range = selection ?? { start: Math.min(cursor, Math.max(0, duration - 0.05)), end: Math.min(duration, cursor + 0.5) }
    const name = nextSliceName(slices, prefix)
    write([...slices, { name, start: round(range.start), end: round(Math.max(range.end, range.start + 0.05)) }].sort((a, b) => a.start - b.start), 'Add slice')
    chooseSlice(name)
  }
  const head = 'text-ui-2xs text-dim'
  return (
    <>
      {slices.length > 0 && (
        <div className='grid items-center gap-x-1 gap-y-0.5' style={{ gridTemplateColumns: 'minmax(0,1fr) 58px 58px 44px 46px 20px 20px' }}>
          <span className={head}>Name</span><span className={head}>Start</span><span className={head}>End</span>
          <span className={head}>Length</span><span className={head}>Level</span><span /><span />
          {slices.map((s, i) => (
            <div key={s.name} className='contents' onClick={() => chooseSlice(s.name)}>
              <TextInput className={chosenSlices.includes(s.name) ? 'border-highlight' : ''} value={s.name} onChange={v => rename(i, v)} title="The slice's name, what a Sound node plays it by" />
              <NumberInput value={s.start} min={0} step={0.001} onChange={v => update(i, { start: Math.min(v, s.end - 0.001) }, 'Slice start')} title='Start, in seconds' />
              <NumberInput value={s.end} min={0} step={0.001} onChange={v => update(i, { end: Math.max(v, s.start + 0.001) }, 'Slice end')} title='End, in seconds' />
              <span className='text-ui-xs tabular-nums text-muted'>{formatSeconds(s.end - s.start)}</span>
              <NumberInput value={s.gain ?? 0} min={-24} max={24} step={0.5} title='Level, in dB: this slice louder or quieter than the sample'
                onChange={v => update(i, { gain: Math.abs(v) < 0.05 ? undefined : Math.max(-24, Math.min(24, v)) }, 'Slice level')} />
              <button type='button' className='rounded p-0.5 text-dim hover:text-fg' title={`Play ${s.name}`}
                onClick={e => { e.stopPropagation(); chooseSlice(s.name); playSlice(s.name) }}><span className='block h-3 w-3'><PlayIcon /></span></button>
              <button type='button' className='rounded p-0.5 text-dim hover:text-danger-fg' title={`Delete ${s.name}`}
                onClick={e => { e.stopPropagation(); write(slices.filter((_, k) => k !== i), 'Delete slice') }}><span className='block h-3 w-3'><CloseIcon /></span></button>
            </div>
          ))}
        </div>
      )}
      {slices.length === 0 && <div className={hintClass}>No slices: drag across the slices lane, or select and press S.</div>}
      <div className='mt-1 flex items-center gap-1'>
        <Button size='sm' variant='ghost' onClick={add} title='A new slice from the selection, or half a second at the cursor (S)'>Add</Button>
        <Popover title='Find the sounds in the recording' trigger={<span className='text-ui-sm'>Detect</span>} triggerClassName='rounded px-2 py-0.5 hover:bg-control-hover'>
          {close => (
            <div className='flex w-[240px] flex-col gap-1 p-1'>
              <Slider label='Sensitivity' min={0.05} max={0.9} step={0.01} value={sensitivity} onChange={setSensitivity}
                title='How loud a sound must rise to be found: lower finds quieter ones' />
              <Field label='Name prefix'>
                <TextInput value={prefix} onChange={setPrefix} title='Detected and added slices are named this and a number' />
              </Field>
              <Button size='sm' disabled={!peaks} title={peaks ? 'Make a slice of each sound found (replaces the slices)' : 'The waveform is still decoding'}
                onClick={() => {
                  if (!peaks) return
                  const found = detectSlices(peaks.rms, peaks.rmsWindow, { sensitivity, prefix })
                  write(found, 'Detect slices')
                  chooseSlice(found[0]?.name ?? null)
                  close()
                }}>Detect</Button>
            </div>
          )}
        </Popover>
        {slices.length > 0 && peaks && (
          <Button size='sm' variant='ghost' onClick={() => write(normalizeSlices(slices, peaks), 'Normalize slices')}
            title="Set every slice's level so its loudest moment is at -3 dB: the variations play evenly">Normalize</Button>
        )}
        {slices.length > 0 && (
          <Button size='sm' variant='ghost' onClick={() => { write([], 'Clear slices'); chooseSlice(null) }} title='Delete every slice'>Clear</Button>
        )}
      </div>
    </>
  )
}

const round = (v: number) => Math.round(v * 1000) / 1000
