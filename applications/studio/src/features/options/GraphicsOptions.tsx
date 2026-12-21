import { useState } from 'react'
import { readHardwareInfo, webgpuAvailableInBrowser, type BackendKind, type DeviceCapabilities } from 'cleo'
import { readBackendPreference, writeBackendPreference } from '@cleo/app-kit/renderer/backendPreference'
import { Button, Field, Section, Select } from '@cleo/app-kit/ui'
import { OPTION_LABEL } from '@cleo/app-kit/ui/OptionsShell'
import { useCleoEngine } from '../EngineContext'
import { confirmDiscard, reloadDiscarding } from '../unloadGuard'

// Options ▸ Engine ▸ Runtime ▸ Graphics: the API Studio renders with on this machine, and the hardware it got.
// The choice is a request, read when the engine builds its device: a live context cannot change API underneath the
// buffers, textures and programs built on it, so it is stored here and applies on the next reload.

const API_LABEL: Record<BackendKind, string> = { webgpu: 'WebGPU', webgl2: 'WebGL 2' }
const TYPE_LABEL = { discrete: 'Discrete', integrated: 'Integrated', software: 'Software (no GPU)' } as const

/** One line of what is running: a fact to read and copy, not a control. */
function Fact({ label, children }: { label: string; children: string }) {
  return (
    <Field as='div' label={label} labelClassName={OPTION_LABEL}>
      <span className='min-w-0 flex-1 select-text truncate text-ui-sm text-fg' title={children}>{children}</span>
    </Field>
  )
}

export default function GraphicsOptions() {
  const { instance } = useCleoEngine()
  const [preference, setPreference] = useState<BackendKind>(readBackendPreference)
  const renderer = instance?.renderer ?? null
  // Read before the device is ready, `capabilities` throws: the section then shows the choice alone.
  let caps: DeviceCapabilities | null = null
  try { caps = renderer?.capabilities ?? null } catch { /* still starting */ }

  const running = caps ? renderer!.backend : null
  const fallback = renderer?.backendFallbackReason ?? null
  const choose = (backend: BackendKind) => {
    writeBackendPreference(backend)
    setPreference(backend)
  }
  const reload = async () => { if (await confirmDiscard('Reloading Studio')) reloadDiscarding() }

  return (
    <Section title='Graphics'>
      <Field label='Render API' labelClassName={OPTION_LABEL}>
        <Select value={preference} onChange={ev => choose(ev.target.value as BackendKind)}>
          <option value='webgpu' disabled={!webgpuAvailableInBrowser()}>{API_LABEL.webgpu}</option>
          <option value='webgl2'>{API_LABEL.webgl2}</option>
        </Select>
      </Field>
      {running && preference !== running && (fallback
        ? <div className='text-ui-xs text-warning leading-snug'>Running on {API_LABEL[running]}: {fallback}.</div>
        : (
          <div className='flex items-center justify-between gap-2 text-ui-xs text-warning leading-snug'>
            <span>Running on {API_LABEL[running]} until Studio reloads.</span>
            <Button size='sm' onClick={() => void reload()}>Reload now</Button>
          </div>
        ))}
      {caps && running && <Hardware caps={caps} running={running} />}
    </Section>
  )
}

function Hardware({ caps, running }: { caps: DeviceCapabilities; running: BackendKind }) {
  const hw = readHardwareInfo(caps)
  return (
    <>
      <Fact label='Running on'>{API_LABEL[running]}</Fact>
      <Fact label='Native API'>{hw.nativeApiReported ? hw.nativeApi : `${hw.nativeApi} (expected, not reported)`}</Fact>
      <Fact label='GPU'>{hw.gpu}</Fact>
      {hw.type && <Fact label='GPU type'>{TYPE_LABEL[hw.type]}</Fact>}
      {hw.architecture && <Fact label='Architecture'>{hw.architecture}</Fact>}
      {hw.driver && <Fact label='Driver'>{hw.driver}</Fact>}
      <Fact label='Compute shaders'>{caps.hasCompute ? 'Yes' : 'No'}</Fact>
      <Fact label='GPU timing'>{caps.hasTimestampQuery ? 'Yes' : 'No'}</Fact>
      <Fact label='Largest texture'>{`${caps.maxTextureSize} × ${caps.maxTextureSize}`}</Fact>
    </>
  )
}
