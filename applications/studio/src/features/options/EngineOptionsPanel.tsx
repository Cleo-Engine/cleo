import { PHYSICS_BACKENDS, featureById } from 'cleo'
import { useProjectFeatures } from '../projectFeatures/featureUi'
import { useCleoEngine } from '../EngineContext'
import RendererSettingsPanel from '@cleo/app-kit/renderer/RendererSettingsPanel'
import PerformancePanel from '@cleo/app-kit/renderer/PerformancePanel'
import { Button, Field, NumberInput, Section, Select, Slider, VectorInput } from '@cleo/app-kit/ui'
import { OptionsPageBody, OPTION_LABEL, useOptionSectionVisible } from '@cleo/app-kit/ui/OptionsShell'
import { OptionsDock } from '@cleo/app-kit/layout/OptionsDock'
import {
  DEFAULT_PROJECT_SETTINGS, DEFAULT_REACTING_BODIES, physicsWorkerOverrideSource, storePhysicsWorkerOverride,
  type EngineRuntimeSettings, type PhysicsBackendSetting, type PhysicsWorkerSetting,
} from './projectSettings'
import { editorPrefsStore, useEditorPrefs } from './editorPrefs'
import GraphicsOptions from './GraphicsOptions'

// Options ▸ Engine: how the engine renders and runs THIS application. Renderer settings are saved with the open
// scene (each scene keeps its own look); the runtime settings are project-wide and ship in the build, but for
// Runtime's Graphics, which is this machine's.

/**
 * `active`: whether the panel is on screen (its dock tab selected). Its sections are docked inside it (OptionsDock);
 * the Performance section samples only while it is on screen too.
 */
export default function EngineOptionsPanel({ active = true }: { active?: boolean } = {}) {
  // The render features the project leaves out of its applications (Project ▸ Features), for the Renderer section to
  // say so.
  const features = useProjectFeatures()
  const off = (id: string) => (features.isOn(id) ? undefined : featureById(id)?.label)
  const leftOut = { volumetricFog: off('volumetricFog'), ssil: off('ssil'), ssr: off('ssr'), gi: off('gi'), subsurface: off('subsurface') }
  return (
    <OptionsDock panel='engine' visible={active} sections={[
      { value: 'renderer', label: 'Renderer', doc: 'studio/options#renderer', render: () => <RendererSettingsPanel leftOut={leftOut} /> },
      { value: 'performance', label: 'Performance', doc: 'studio/options#performance', render: () => <PerformanceSection /> },
      { value: 'runtime', label: 'Runtime', doc: 'studio/options#runtime', render: () => <RuntimeOptions /> },
    ]} />
  )
}

/** The Performance section: it samples and profiles only while it is on screen (behind another tab it stays mounted). */
function PerformanceSection() {
  const active = useOptionSectionVisible()
  const { projectSettings } = useCleoEngine()
  const { pinPerformanceInPlay } = useEditorPrefs()
  return (
    <PerformancePanel active={active} physicsThread={{
      project: projectSettings.engine.physicsWorker,
      read: physicsWorkerOverrideSource,
      write: storePhysicsWorkerOverride,
    }} playPin={{
      pinned: pinPerformanceInPlay,
      onChange: pinned => editorPrefsStore.set({ pinPerformanceInPlay: pinned }),
    }} />
  )
}

function RuntimeOptions() {
  const { projectSettings, setProjectSettings, instance } = useCleoEngine()
  const e = projectSettings.engine
  const set = (patch: Partial<EngineRuntimeSettings>) =>
    setProjectSettings(prev => ({ ...prev, engine: { ...prev.engine, ...patch } }))
  const d = DEFAULT_PROJECT_SETTINGS.engine
  const backendLabel = (kind: string) => PHYSICS_BACKENDS.find(b => b.request === kind)?.label ?? kind
  // The backend is read when the engine starts (a world cannot change engines): say so when the running
  // one is not the project's, and why when the request could not be met.
  const physics = instance?.physics
  const backendNote = !physics ? null
    : physics.backendFallbackReason ? `Running on ${backendLabel(physics.backend)}: ${physics.backendFallbackReason}.`
    : physics.backend !== e.physicsBackend ? `Running on ${backendLabel(physics.backend)} until the project is opened again.`
    : null

  return (
    <OptionsPageBody>
      {/* The explanations live in docs/studio/options.md › Runtime: each Field label's card is its row there. */}
      <GraphicsOptions />

      <Section title='Physics'>
        <Field label='Gravity (m/s²)' labelClassName={OPTION_LABEL}>
          <VectorInput value={e.gravity} onChange={v => set({ gravity: [v[0], v[1], v[2]] })}
            step={0.1} reset={[...d.gravity]} precision={2} />
        </Field>
        <Field label='Max substeps / frame' labelClassName={OPTION_LABEL}>
          <NumberInput value={e.maxSubsteps} min={1} max={32} step={1}
            onChange={v => set({ maxSubsteps: Math.max(1, Math.min(32, Math.round(v))) })} />
        </Field>
        <Field label='Simulation range (m)' labelClassName={OPTION_LABEL}>
          <NumberInput value={e.simulationRange} min={0} max={100000} step={5}
            onChange={v => set({ simulationRange: Math.max(0, v) })} />
        </Field>
        <Field label='Reacting bodies' labelClassName={OPTION_LABEL}>
          <NumberInput value={e.maxPoweredRagdolls ?? DEFAULT_REACTING_BODIES} min={0} max={64} step={1}
            onChange={v => set({ maxPoweredRagdolls: Math.max(0, Math.min(64, Math.round(v))) })} />
        </Field>
        <Field label='Physics backend' labelClassName={OPTION_LABEL}>
          <Select value={e.physicsBackend} onChange={ev => set({ physicsBackend: ev.target.value as PhysicsBackendSetting })}>
            {PHYSICS_BACKENDS.map(b => (
              <option key={b.request} value={b.request} disabled={!b.implemented}>
                {b.implemented ? b.label : `${b.label} (not implemented yet)`}
              </option>
            ))}
          </Select>
        </Field>
        {backendNote && <div className='text-ui-xs text-warning leading-snug'>{backendNote}</div>}
        <Field label='Physics thread' labelClassName={OPTION_LABEL}>
          <Select value={e.physicsWorker} onChange={ev => set({ physicsWorker: ev.target.value as PhysicsWorkerSetting })}>
            <option value='on'>Worker</option>
            <option value='auto'>Auto</option>
            <option value='off'>Main thread</option>
          </Select>
        </Field>
      </Section>

      <Section title='Frame timing'>
        <Field label='Max frame delta (s)' labelClassName={OPTION_LABEL}>
          <NumberInput value={e.maxFrameDelta} min={1 / 240} max={0.5} step={0.01}
            onChange={v => set({ maxFrameDelta: Math.max(1 / 240, Math.min(0.5, v)) })} />
        </Field>
      </Section>

      <Section title='Audio'>
        <Slider label='Output volume' labelClassName={OPTION_LABEL} min={0} max={1} step={0.01}
          value={e.masterVolume} onChange={v => set({ masterVolume: v })}
          readout={v => `${Math.round(v * 100)}%`} />
      </Section>

      <Button size='sm' variant='ghost' onClick={() => set({ ...d, gravity: [...d.gravity] })}>
        Reset runtime options
      </Button>
    </OptionsPageBody>
  )
}
