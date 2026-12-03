import { useMemo } from 'react'
import { impactLevel, RANDOM_SLICE } from 'cleo'
import type { SoundChoice } from 'cleo'
import {
  Collapsable, ColorInput, ComboSelect, DocScope, Field, FunctionPlot, SegmentedControl, Slider, TextInput, Toggle, PlayIcon,
  colorToHex,
} from '@cleo/app-kit/ui'
import { useCleoEngine } from '../EngineContext'
import { useSurface } from './SurfaceEditorContext'

// The surface inspector, hosted in Properties: the surface itself, then one card per sound it makes. Its rows are
// documented in surfaces.md; every edit is an undo step.

const card = 'w-full p-2 flex flex-col gap-1'
const drag = { coalesce: true }

export default function SurfaceProperties() {
  const { asset, patch, patchChoice, audition } = useSurface()
  const { audioSettings, setAudioSettings } = useCleoEngine()
  if (!asset) return null
  const isDefault = audioSettings.defaultSurface === asset.id
  const playButton = (which: 'footsteps' | 'impacts') => (
    <button type='button' className='p-0.5 text-dim hover:text-fg disabled:opacity-40' disabled={!asset[which]}
      title={which === 'footsteps' ? 'Hear a step at the audition pace' : 'Hear a hit at the audition speed'}
      onClick={e => { e.stopPropagation(); audition(which) }}>
      <span className='block h-3.5 w-3.5'><PlayIcon /></span>
    </button>
  )

  return (
    <DocScope page='studio/surfaces'>
      <div className='flex flex-col'>
        <Collapsable title='Surface' persistKey='surface.main'>
          <div className={card}>
            <Field label='Name'>
              <TextInput value={asset.name} onChange={name => patch({ name: name || 'Surface' }, { label: 'Rename', ...drag })} />
            </Field>
            <Field label='Colour'>
              <ColorInput color={asset.color ?? '#c8a46a'} onChange={rgb => patch({ color: colorToHex(rgb) }, { label: 'Colour', ...drag })} />
            </Field>
            <Field label='Default'>
              <Toggle checked={isDefault}
                onChange={on => setAudioSettings(prev => ({ ...prev, defaultSurface: on ? asset.id : (prev.defaultSurface === asset.id ? null : prev.defaultSurface) }))} />
            </Field>
          </div>
        </Collapsable>

        <Collapsable title='Footsteps' persistKey='surface.footsteps' right={playButton('footsteps')}>
          <div className={card}>
            <SoundChoiceRows choice={asset.footsteps} onChange={(p, o) => patchChoice('footsteps', p, o)} />
          </div>
        </Collapsable>

        <Collapsable title='Impacts' persistKey='surface.impacts' right={playButton('impacts')}>
          <div className={card}>
            <SoundChoiceRows choice={asset.impacts} onChange={(p, o) => patchChoice('impacts', p, o)} />
            <Slider label='Min speed' min={0} max={10} step={0.1} value={asset.impactMinSpeed} readoutClassName='w-[62px]'
              readout={v => `${v.toFixed(1)} m/s`}
              onChange={v => patch({ impactMinSpeed: v, impactFullSpeed: Math.max(asset.impactFullSpeed, v + 0.1) }, { label: 'Min speed', ...drag })} />
            <Slider label='Full speed' min={0.5} max={30} step={0.1} value={asset.impactFullSpeed} readoutClassName='w-[62px]'
              readout={v => `${v.toFixed(1)} m/s`}
              onChange={v => patch({ impactFullSpeed: Math.max(asset.impactMinSpeed + 0.1, v) }, { label: 'Full speed', ...drag })} />
            {/* How loud a hit is against how fast it struck: drag the two speeds on the curve. */}
            <FunctionPlot height={64}
              x={{ min: 0, max: Math.max(10, asset.impactFullSpeed * 1.25), ticks: [0, asset.impactMinSpeed, asset.impactFullSpeed], format: v => `${+v.toFixed(1)}` }}
              y={{ min: 0, max: 1, ticks: [0, 0.5, 1], format: v => `${Math.round(v * 100)}%` }}
              series={[{ fn: s => impactLevel(s, asset.impactMinSpeed, asset.impactFullSpeed), fill: true, colorToken: '--highlight' }]}
              handles={[
                { x: asset.impactMinSpeed, label: 'Min speed', min: 0, max: asset.impactFullSpeed - 0.1,
                  onChange: (x, final) => patch({ impactMinSpeed: Math.max(0, x) }, { label: 'Min speed', coalesce: !final }) },
                { x: asset.impactFullSpeed, label: 'Full speed', min: asset.impactMinSpeed + 0.1, max: 30,
                  onChange: (x, final) => patch({ impactFullSpeed: x }, { label: 'Full speed', coalesce: !final }) },
              ]} />
          </div>
        </Collapsable>
      </div>
    </DocScope>
  )
}

/** A sound choice's rows: the sample, which part of it plays, its level and how much each play varies. */
function SoundChoiceRows(props: {
  choice: SoundChoice | undefined
  onChange: (p: Partial<SoundChoice> | null, opts?: { label?: string; coalesce?: boolean }) => void
}) {
  const { soundSamples } = useCleoEngine()
  const { choice, onChange } = props
  const samples = useMemo(() => soundSamples.map(s => ({ value: s.id, label: s.name })), [soundSamples])
  const sample = choice ? soundSamples.find(s => s.id === choice.sampleId) : undefined
  const slices = (sample?.settings.slices ?? []).map(s => s.name)
  const plays = !choice?.slice ? 'whole' : choice.slice === RANDOM_SLICE ? 'random' : 'one'
  return (
    <>
      <Field label='Sample'>
        <ComboSelect value={choice?.sampleId ?? ''} choices={samples} noun='sound sample' allowCustom={false}
          onChange={id => onChange(id ? { sampleId: id, slice: choice?.sampleId === id ? choice.slice : '' } : null, { label: 'Sample' })} />
      </Field>
      {choice && slices.length > 0 && (
        <Field label='Plays'>
          <SegmentedControl size='sm' grow value={plays}
            options={[{ value: 'whole', label: 'Whole' }, { value: 'one', label: 'One slice' }, { value: 'random', label: 'Random' }]}
            onChange={v => onChange({ slice: v === 'whole' ? '' : v === 'random' ? RANDOM_SLICE : (slices.includes(choice.slice) ? choice.slice : slices[0]) }, { label: 'Plays' })} />
        </Field>
      )}
      {choice && plays === 'one' && (
        <Field label='Slice'>
          <ComboSelect value={choice.slice} choices={slices.map(value => ({ value }))} noun='slice' allowEmpty={false} allowCustom={false}
            onChange={slice => onChange({ slice }, { label: 'Slice' })} />
        </Field>
      )}
      {choice && (
        <>
          <Slider label='Volume' min={-60} max={12} step={0.5} unit='db' value={choice.volume} readoutClassName='w-[62px]'
            onReset={() => onChange({ volume: 0 }, { label: 'Volume' })} onChange={volume => onChange({ volume }, { label: 'Volume', ...drag })} />
          <Slider label='Pitch ±' min={0} max={12} step={0.1} unit='st' value={choice.pitchVariation} readoutClassName='w-[62px]'
            onChange={pitchVariation => onChange({ pitchVariation }, { label: 'Pitch ±', ...drag })} />
          <Slider label='Volume ±' min={0} max={1} step={0.01} unit='%' value={choice.volumeVariation} readoutClassName='w-[62px]'
            onChange={volumeVariation => onChange({ volumeVariation }, { label: 'Volume ±', ...drag })} />
        </>
      )}
    </>
  )
}

