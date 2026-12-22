import { useEffect, useState } from 'react'
import { PHYSICS_BACKENDS } from 'cleo'
import { useCleoEngine } from '../EngineContext'
import { Button, Field, Hint, NumberInput, Section, Select, TextInput, Toggle, cn } from '@cleo/app-kit/ui'
import { readBackendPreference } from '@cleo/app-kit/renderer/backendPreference'
import { CloseIcon, Glyph } from '@cleo/app-kit/ui/icons'
import { OptionsPageBody, OPTION_LABEL } from '@cleo/app-kit/ui/OptionsShell'
import { loadProjects } from '../../utils/projects'
import { activeProjectId } from '../../utils/projectScope'
import {
  DEFAULT_PROJECT_SETTINGS, excludedScenesOf, publishGraphicsOf,
  type PhysicsBackendSetting, type PublishGraphicsSetting, type PublishWindowSettings,
} from './projectSettings'
import { useAssetLibrary } from '../AssetLibraryContext'
import AppIdentityRows from './AppIdentityRows'
import SplashOptions from './SplashOptions'
import EmbedOptions from './EmbedOptions'
import type { PublishTarget } from '../publish/publishChecks'

// Options ▸ Project ▸ Publishing, on its own so the publish window (publish/PublishSettingsModal.tsx) shows the same
// page the Options panel does: one set of controls over the one project settings store. For a desktop publish the window
// leaves Embedding out, which only a web application has a use for.

/** The project's name, as the project record has it (machine-local metadata, not project storage). */
export function useProjectName(): string {
  const projectId = activeProjectId()
  const [name, setName] = useState('')
  useEffect(() => {
    void loadProjects().then(list => setName(list.find(p => p.id === projectId)?.name ?? ''))
    const renamed = (e: Event) => setName(String((e as CustomEvent).detail ?? ''))
    window.addEventListener('cleo:project-renamed', renamed)
    return () => window.removeEventListener('cleo:project-renamed', renamed)
  }, [projectId])
  return name
}

/**
 * Options ▸ Project ▸ Publishing: everything a publish (web, desktop, desktop installer) makes the application from
 * that is not its content. The scene it starts in and the scenes it carries; the graphics API and the physics it runs
 * on; how its window and its installer present it; whether a web page may embed it and drive it. `target` is what the
 * publish window is about to publish; without one (the Options panel) every section shows.
 */
export default function PublishingOptions({ target }: { target?: PublishTarget }) {
  const { sceneList, mainSceneId, setMainScene, projectSettings, setProjectSettings, instance } = useCleoEngine()
  const { templates } = useAssetLibrary()
  const autoloads = projectSettings.autoloads ?? []
  const setAutoloads = (next: string[]) => setProjectSettings(prev => ({ ...prev, autoloads: next }))
  const name = useProjectName()
  const w = projectSettings.publish
  const setWindow = (patch: Partial<PublishWindowSettings>) =>
    setProjectSettings(prev => ({ ...prev, publish: { ...prev.publish, ...patch } }))
  const d = DEFAULT_PROJECT_SETTINGS.publish
  const excluded = new Set(excludedScenesOf(w))
  const startId = sceneList.some(s => s.id === mainSceneId) ? mainSceneId : sceneList[0]?.id
  const include = (id: string, on: boolean) => setProjectSettings(prev => {
    const rest = excludedScenesOf(prev.publish).filter(x => x !== id)
    return { ...prev, publish: { ...prev.publish, excludedScenes: on ? rest : [...rest, id] } }
  })
  const shipped = sceneList.filter(s => s.id === startId || !excluded.has(s.id)).length
  const leftOut = sceneList.length - shipped
  // Studio's own graphics API, which "same as Studio" publishes with.
  const editorBackend = readBackendPreference()
  const apiName = (b: 'webgpu' | 'webgl2') => (b === 'webgpu' ? 'WebGPU' : 'WebGL 2')
  const runsOn = publishGraphicsOf(w) === 'editor' ? editorBackend : publishGraphicsOf(w)
  const physicsBackend = projectSettings.engine.physicsBackend
  const setPhysics = (b: PhysicsBackendSetting) =>
    setProjectSettings(prev => ({ ...prev, engine: { ...prev.engine, physicsBackend: b } }))
  const physics = instance?.physics
  const physicsNote = physics && physics.backend !== physicsBackend
    ? `Studio runs on ${PHYSICS_BACKENDS.find(b => b.request === physics.backend)?.label ?? physics.backend} until the project is opened again; a publish uses this.`
    : null

  return (
    <OptionsPageBody>
      {/* The explanations live in docs/studio/options.md › Project › Publishing: each Field label's card is its line there. */}
      <Section title='Start'>
        <Field label='Start scene' labelClassName={OPTION_LABEL}>
          <Select className='flex-1' value={mainSceneId} onChange={e => setMainScene(e.target.value)}
            disabled={sceneList.length === 0}>
            {!sceneList.some(s => s.id === mainSceneId) && <option value=''>—</option>}
            {sceneList.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </Field>
        <Field label='Scenes' labelClassName={OPTION_LABEL} as='div'>
          <span className='flex-1 text-ui-xs text-muted'>{shipped} of {sceneList.length} ship</span>
        </Field>
        <div className='flex flex-col gap-0.5 pl-2'>
          {sceneList.map(s => {
            const start = s.id === startId
            return (
              <div key={s.id} className={cn('flex items-center gap-2 text-ui-sm', start && 'opacity-70')}
                title={start ? 'The start scene always ships' : excluded.has(s.id) ? 'Left out of the published application' : 'Ships in the published application'}>
                <span className={cn('flex', start && 'pointer-events-none')}>
                  <Toggle checked={start || !excluded.has(s.id)} onChange={v => include(s.id, v)} />
                </span>
                <span className='truncate'>{s.name}</span>
                {start && <span className='text-ui-xs text-dim'>start</span>}
              </div>
            )
          })}
        </div>
        {leftOut > 0 && <Hint>A script that loads a scene left out (App.loadScene) does not find it in the published application.</Hint>}
        <Field label='Autoloads' labelClassName={OPTION_LABEL}>
          <Select className='flex-1' value='' onChange={e => { if (e.target.value) setAutoloads([...autoloads, e.target.value]) }}
            disabled={!templates.some(t => !autoloads.includes(t.id))}>
            <option value=''>{autoloads.length ? `${autoloads.length} — add a template…` : 'None — add a template…'}</option>
            {templates.filter(t => !autoloads.includes(t.id)).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
          </Select>
        </Field>
        {autoloads.length > 0 && <div className='flex flex-col gap-0.5 pl-2'>
          {autoloads.map((id, i) => {
            const template = templates.find(t => t.id === id)
            return (
              <div key={id} className='flex items-center gap-2 text-ui-sm'
                title={template ? `Made once when the application starts, and carried into every scene: App.autoload('${template.name}')` : 'Its template is gone: the application skips it'}>
                <span className='text-ui-xs text-dim w-4 text-right'>{i + 1}</span>
                <span className={cn('truncate flex-1', !template && 'text-warning')}>{template?.name ?? 'Missing template'}</span>
                <Button variant='ghost' size='icon' title='Earlier: made before the ones after it' disabled={i === 0}
                  onClick={() => { const next = [...autoloads]; [next[i - 1], next[i]] = [next[i], next[i - 1]]; setAutoloads(next) }}>
                  <span className='block w-4 h-4'><Glyph><path d='M5 15l7-7 7 7' /></Glyph></span>
                </Button>
                <Button variant='ghost' size='icon' title='No longer an autoload'
                  onClick={() => setAutoloads(autoloads.filter(x => x !== id))}>
                  <span className='block w-4 h-4'><CloseIcon /></span>
                </Button>
              </div>
            )
          })}
        </div>}
      </Section>

      <Section title='Rendering and physics'>
        <Field label='Graphics API' labelClassName={OPTION_LABEL}>
          <Select className='flex-1' value={publishGraphicsOf(w)}
            onChange={e => setWindow({ graphicsBackend: e.target.value as PublishGraphicsSetting })}>
            <option value='editor'>Same as Studio ({apiName(editorBackend)})</option>
            <option value='webgpu'>WebGPU</option>
            <option value='webgl2'>WebGL 2</option>
          </Select>
        </Field>
        <Field label='WebGL 2 fallback' labelClassName={OPTION_LABEL}>
          <span className={cn('flex flex-1', runsOn === 'webgl2' && 'pointer-events-none opacity-60')}>
            <Toggle checked={runsOn === 'webgl2' || w.webgl2Fallback} onChange={v => setWindow({ webgl2Fallback: v })} />
          </span>
        </Field>
        <Field label='Only used shaders' labelClassName={OPTION_LABEL}>
          <span className='flex flex-1'><Toggle checked={w.onlyUsedShaders} onChange={v => setWindow({ onlyUsedShaders: v })} /></span>
        </Field>
        <Field label='Load everything at start' labelClassName={OPTION_LABEL}
          hint={'Off: each scene\'s textures, sounds and animations load with it, and what the next scene does not use is let go of. ' +
            'On: every scene\'s load as the application starts and stay, for scripts that name assets no scene uses.'}>
          <span className='flex flex-1'><Toggle checked={!!w.loadEverythingAtStart} onChange={v => setWindow({ loadEverythingAtStart: v })} /></span>
        </Field>
        <Field label='Physics backend' labelClassName={OPTION_LABEL}>
          <Select className='flex-1' value={physicsBackend} onChange={e => setPhysics(e.target.value as PhysicsBackendSetting)}>
            {PHYSICS_BACKENDS.map(b => (
              <option key={b.request} value={b.request} disabled={!b.implemented}>
                {b.implemented ? b.label : `${b.label} (not implemented yet)`}
              </option>
            ))}
          </Select>
        </Field>
        {physicsNote && <div className='text-ui-xs text-warning leading-snug'>{physicsNote}</div>}
      </Section>

      <Section title='Window and identity'>
        <Field label='Title' labelClassName={OPTION_LABEL}>
          <TextInput value={w.title} placeholder={name || 'Project name'} maxLength={120}
            onChange={v => setWindow({ title: v })} />
        </Field>
        <AppIdentityRows projectName={name} />
        <Field label='Window size' labelClassName={OPTION_LABEL}>
          <div className='flex flex-1 items-center gap-1.5'>
            <NumberInput value={w.width} min={320} max={7680} step={1}
              onChange={v => setWindow({ width: clampInt(v, 320, 7680) })} />
            <span className='text-ui-sm text-dim'>×</span>
            <NumberInput value={w.height} min={240} max={4320} step={1}
              onChange={v => setWindow({ height: clampInt(v, 240, 4320) })} />
          </div>
        </Field>
        <Field label='Start fullscreen' labelClassName={OPTION_LABEL}>
          <span className='flex flex-1'><Toggle checked={w.fullscreen} onChange={v => setWindow({ fullscreen: v })} /></span>
        </Field>
        <Field label='Resizable window' labelClassName={OPTION_LABEL}>
          <span className={cn('flex flex-1', w.fullscreen && 'opacity-60')}>
            <Toggle checked={w.resizable} onChange={v => setWindow({ resizable: v })} />
          </span>
        </Field>
      </Section>

      <SplashOptions projectName={name} />

      {(!target || target === 'web') && <EmbedOptions />}

      <Button size='sm' variant='ghost' onClick={() => setWindow({ ...d })}>
        Reset publish options
      </Button>
    </OptionsPageBody>
  )
}

const clampInt = (v: number, min: number, max: number) => Math.max(min, Math.min(max, Math.round(v)))
