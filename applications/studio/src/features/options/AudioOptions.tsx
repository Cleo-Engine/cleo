import { REVERB_PRESETS, environmentOf, parseEnvironmentParams, CAPTION_SIZES } from 'cleo'
import type { EnvironmentParams, CaptionSettings, CaptionSize } from 'cleo'
import { Field, NumberInput, Section, Select, Slider, Toggle } from '@cleo/app-kit/ui'
import { OptionsPageBody, OPTION_LABEL } from '@cleo/app-kit/ui/OptionsShell'
import { useCleoEngine } from '../EngineContext'
import SurfacePicker from '../surfaces/SurfacePicker'

// Options ▸ Project ▸ Audio: the place's reverb where no reverb zone reaches the listener, and how the 3D voices are
// spent. Kept in ProjectSettings/audio.json with the mixer; the rows' cards are docs/studio/options.md › Audio.

export default function AudioOptions() {
  const { audioSettings, setAudioSettings } = useCleoEngine()
  const env = audioSettings.environment
  const params = environmentOf(env)
  const setPreset = (preset: string) => setAudioSettings(prev => ({
    ...prev, environment: preset === 'custom' ? { preset, params: { ...environmentOf(prev.environment) } } : { preset },
  }))
  const setParam = (patch: Partial<EnvironmentParams>) => setAudioSettings(prev => ({
    ...prev, environment: { preset: 'custom', params: parseEnvironmentParams({ ...environmentOf(prev.environment), ...patch }) },
  }))
  const setCaptions = (patch: Partial<CaptionSettings>) =>
    setAudioSettings(prev => ({ ...prev, captions: { ...prev.captions, ...patch } }))
  const setRhythm = (patch: Partial<typeof audioSettings.rhythm>) =>
    setAudioSettings(prev => ({ ...prev, rhythm: { ...prev.rhythm, ...patch } }))
  const setSpatial = (patch: Partial<typeof audioSettings.spatial>) =>
    setAudioSettings(prev => ({ ...prev, spatial: { ...prev.spatial, ...patch } }))

  return (
    <OptionsPageBody>
      <Section title='Environment'>
        <Field label='Place' labelClassName={OPTION_LABEL}>
          <Select className='flex-1' value={env.preset} onChange={e => setPreset(e.target.value)}>
            {REVERB_PRESETS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
            <option value='custom'>Custom</option>
          </Select>
        </Field>
        {env.preset !== 'none' && (
          <>
            <Slider label='Decay' labelClassName={OPTION_LABEL} min={0.1} max={12} step={0.05} scale='log' unit='s'
              readoutClassName='w-[62px]' value={params.decay} onChange={decay => setParam({ decay })} />
            <Slider label='Pre-delay' labelClassName={OPTION_LABEL} min={0} max={0.3} step={0.001} unit='s'
              readoutClassName='w-[62px]' value={params.preDelay} onChange={preDelay => setParam({ preDelay })} />
            <Slider label='Damping' labelClassName={OPTION_LABEL} min={200} max={20000} step={10} scale='log' unit='hz'
              readoutClassName='w-[62px]' value={params.damping} onChange={damping => setParam({ damping })} />
            <Slider label='Level' labelClassName={OPTION_LABEL} min={-60} max={6} step={0.5} unit='db'
              readoutClassName='w-[62px]' value={params.wet} onChange={wet => setParam({ wet })} />
          </>
        )}
      </Section>
      <Section title='Surfaces'>
        <Field label='Default surface' labelClassName={OPTION_LABEL}>
          <div className='flex-1 min-w-0'>
            <SurfacePicker value={audioSettings.defaultSurface}
              onChange={id => setAudioSettings(prev => ({ ...prev, defaultSurface: id || null }))} />
          </div>
        </Field>
      </Section>
      <Section title='Captions'>
        <Field label='Captions' labelClassName={OPTION_LABEL}>
          <Toggle checked={audioSettings.captions.enabled} onChange={enabled => setCaptions({ enabled })} />
        </Field>
        <Field label='Sound captions' labelClassName={OPTION_LABEL}>
          <Toggle checked={audioSettings.captions.sfx} onChange={sfx => setCaptions({ sfx })} />
        </Field>
        <Field label='Size' labelClassName={OPTION_LABEL}>
          <Select className='flex-1' value={audioSettings.captions.size} onChange={e => setCaptions({ size: e.target.value as CaptionSize })}>
            {CAPTION_SIZES.map(size => <option key={size} value={size}>{size[0].toUpperCase() + size.slice(1)}</option>)}
          </Select>
        </Field>
        <Slider label='Background' labelClassName={OPTION_LABEL} min={0} max={1} step={0.05} unit='%'
          readoutClassName='w-[62px]' value={audioSettings.captions.background} onChange={background => setCaptions({ background })} />
        <Field label='Speaker names' labelClassName={OPTION_LABEL}>
          <Toggle checked={audioSettings.captions.speakerNames} onChange={speakerNames => setCaptions({ speakerNames })} />
        </Field>
        <Field label='Max lines' labelClassName={OPTION_LABEL}>
          <NumberInput value={audioSettings.captions.maxLines} min={1} max={8} step={1}
            onChange={v => setCaptions({ maxLines: Math.max(1, Math.min(8, Math.round(v))) })} />
        </Field>
      </Section>
      <Section title='Rhythm'>
        <Field label='Audio offset' labelClassName={OPTION_LABEL}>
          <NumberInput value={audioSettings.rhythm.audioOffset} min={-500} max={500} step={1}
            onChange={v => setRhythm({ audioOffset: Math.max(-500, Math.min(500, Math.round(v))) })} />
        </Field>
        <Field label='Visual offset' labelClassName={OPTION_LABEL}>
          <NumberInput value={audioSettings.rhythm.visualOffset} min={-500} max={500} step={1}
            onChange={v => setRhythm({ visualOffset: Math.max(-500, Math.min(500, Math.round(v))) })} />
        </Field>
      </Section>
      <Section title='Spatial voices'>
        <Field label='HRTF voices' labelClassName={OPTION_LABEL}>
          <NumberInput value={audioSettings.spatial.maxHrtfVoices} min={0} max={128} step={1}
            onChange={v => setSpatial({ maxHrtfVoices: Math.max(0, Math.min(128, Math.round(v))) })} />
        </Field>
        <Field label='Occlusion rays' labelClassName={OPTION_LABEL}>
          <NumberInput value={audioSettings.spatial.occlusionRaysPerFrame} min={0} max={64} step={1}
            onChange={v => setSpatial({ occlusionRaysPerFrame: Math.max(0, Math.min(64, Math.round(v))) })} />
        </Field>
      </Section>
    </OptionsPageBody>
  )
}
