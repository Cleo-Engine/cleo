import { useCallback, useEffect, useState } from 'react'
import { useCleoEngine } from '../EngineContext'
import InputMapPanel from '../input/InputMapPanel'
import { Button, Field, Hint, NumberInput, Section, Select, TextInput, Toggle, cn } from '@cleo/app-kit/ui'
import { loadProjects, openable, renameProject, setStartupProject, startupProjectId } from '../../utils/projects'
import { AlertIcon } from '../topbarIcons'
import { activeProjectId } from '../../utils/projectScope'
import { OptionsPageBody, OPTION_LABEL, useMarkOptionPageShown } from '@cleo/app-kit/ui/OptionsShell'
import { OptionsDock } from '@cleo/app-kit/layout/OptionsDock'
import UIThemeOptions from './UIThemeOptions'
import UIStringsOptions from './UIStringsOptions'
import {
  BUILT_IN_COLLISION_LAYERS, COLLISION_LAYER_NAME_MAX, RENDER_LAYER_NAME_MAX, cleanSaveFolder,
  renderLayersOf, renderLayersUnnamed, resolveSaveFolder,
  type ProjectNetSyncSettings, type ProjectSaveSettings, twoDOf, type ProjectTwoDSettings,
} from './projectSettings'
import { useAssetLibrary } from '../AssetLibraryContext'
import PublishedGameOptions from './PublishedGameOptions'
import AudioOptions from './AudioOptions'
import CreditsOptions from './CreditsOptions'
import EmbedOptions from './EmbedOptions'
import DataSourcesOptions from './DataSourcesOptions'
import { useCreatorProjectLink } from '../creator/useCreatorLink'

// Options ▸ Project: what belongs to THIS application and travels with it — its name, its saves, its published
// application (the scene it starts in and the scenes it carries, what it runs on, how it presents itself), online play,
// the input map and the collision and render layers' names. Carried in project bundles.

/** The id the viewport watches to preview on-screen touch controls while the input map is on screen. */
export const INPUT_PAGE_ID = 'project.input'

/** `active`: whether the panel is on screen (its dock tab selected). Its sections are docked inside it (OptionsDock). */
export default function ProjectOptionsPanel({ active = true }: { active?: boolean } = {}) {
  return (
    <OptionsDock panel='project' visible={active} sections={[
      { value: 'general', label: 'General', doc: 'studio/options#general', render: () => <GeneralOptions /> },
      { value: 'publish', label: 'Published application', doc: 'studio/options#published-application', render: () => <PublishedGameOptions /> },
      { value: 'credits', label: 'Credits', doc: 'studio/options#credits', render: () => <CreditsOptions /> },
      { value: 'netsync', label: 'NetSync', doc: 'studio/options#netsync', render: () => <NetSyncOptions /> },
      { value: 'embed', label: 'Embedding', doc: 'studio/options#embedding', render: () => <EmbedOptions /> },
      { value: 'data', label: 'Data', doc: 'studio/options#data', render: () => <DataSourcesOptions /> },
      { value: 'input', label: 'Input', doc: 'studio/options#input', render: () => <InputPage /> },
      { value: 'layers', label: 'Layers', doc: 'studio/options#layers', render: () => <LayersPage /> },
      { value: 'audio', label: 'Audio', doc: 'studio/options#audio', render: () => <AudioOptions /> },
      { value: 'uiTheme', label: 'UI theme', doc: 'studio/options#ui-theme', render: () => <UIThemeOptions /> },
      { value: 'text', label: 'Text', doc: 'studio/options#text', render: () => <UIStringsOptions /> },
    ]} />
  )
}

// Marked as shown only while its section is on screen (useMarkOptionPageShown reads the section's visibility), so
// the viewport's touch-control preview follows the Input tab, not merely its being mounted.
function InputPage() {
  useMarkOptionPageShown(INPUT_PAGE_ID)
  return <div className='flex h-full flex-col overflow-hidden'><InputMapPanel /></div>
}

/**
 * The names of the project's 16 collision layers: one table for its 3D physics and its 2D physics alike, shown by
 * every layer picker (a Collider's or a 2D body's Layer, a camera rig's Blocked by, foot placement's Trace layers)
 * and what scripts find layers by. The engine's four are fixed. Then the 32 render layers': what a node is on and a
 * camera draws and is lit by, shown by the render layer pickers. Default is fixed.
 */
function LayersPage() {
  const { projectSettings, setProjectSettings } = useCleoEngine()
  const names = projectSettings.collisionLayers
  const rename = (i: number, name: string) =>
    setProjectSettings(prev => ({ ...prev, collisionLayers: prev.collisionLayers.map((n, k) => (k === i ? name : n)) }))
  const renderNames = renderLayersOf(projectSettings)
  // Kept absent while nothing but Default is named (ProjectSettings.renderLayers), so naming none writes nothing.
  const renameRender = (i: number, name: string) =>
    setProjectSettings(prev => {
      // As typed (the collision table is kept the same way): the names are trimmed when the settings are read.
      const next = renderLayersOf(prev).map((n, k) => (k === i ? name : n))
      const { renderLayers: _old, ...rest } = prev
      return renderLayersUnnamed(next) ? rest : { ...rest, renderLayers: next }
    })
  return (
    <OptionsPageBody>
      <Section title='Collision layers'>
        {names.map((name, i) => {
          const builtIn = i < BUILT_IN_COLLISION_LAYERS.length
          return (
            <Field key={i} label={`${i + 1}`} labelClassName='w-[28px] text-right text-muted' doc={false}>
              <TextInput value={name} disabled={builtIn} maxLength={COLLISION_LAYER_NAME_MAX}
                className={builtIn ? 'opacity-60' : undefined} placeholder={`Layer ${i + 1}`}
                onChange={v => rename(i, v)} />
            </Field>
          )
        })}
      </Section>
      <Section title='Render layers'>
        <Hint>What a node is on, and what each camera draws (Renders) and is lit by (Lit by). Apart from the collision layers: one says what a camera shows, the other what a body touches. Only lights on Default bake.</Hint>
        {renderNames.map((name, i) => (
          <Field key={i} label={`${i + 1}`} labelClassName='w-[28px] text-right text-muted' doc={false}>
            <TextInput value={name} disabled={i === 0} maxLength={RENDER_LAYER_NAME_MAX}
              className={i === 0 ? 'opacity-60' : undefined} placeholder={`Layer ${i + 1}`}
              onChange={v => renameRender(i, v)} />
          </Field>
        ))}
      </Section>
    </OptionsPageBody>
  )
}

function GeneralOptions() {
  const { sceneList, mainSceneId, setMainScene, projectSettings, setProjectSettings } = useCleoEngine()
  const setSaves = (patch: Partial<ProjectSaveSettings>) =>
    setProjectSettings(prev => ({ ...prev, saves: { ...prev.saves, ...patch } }))

  // The project's name lives on the project record (machine-local metadata), not in project storage.
  const projectId = activeProjectId()
  const [savedName, setSavedName] = useState('')
  const [name, setName] = useState('')
  useEffect(() => {
    void loadProjects().then(list => {
      const n = list.find(p => p.id === projectId)?.name ?? ''
      setSavedName(n); setName(n)
    })
  }, [projectId])
  const commitName = () => {
    const trimmed = name.trim()
    if (!projectId || !trimmed || trimmed === savedName) { setName(savedName); return }
    void renameProject(projectId, trimmed).then(() => {
      setSavedName(trimmed); setName(trimmed)
      window.dispatchEvent(new CustomEvent('cleo:project-renamed', { detail: trimmed }))
    })
  }

  return (
    <OptionsPageBody>
      {/* The explanations live in docs/studio/options.md › Project: each Field label's card is its line there. */}
      <Section title='Project'>
        <Field label='Name' labelClassName={OPTION_LABEL}>
          <TextInput value={name} onChange={setName} onBlur={commitName} disabled={!projectId}
            onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
        </Field>
        <Field label='Main scene' labelClassName={OPTION_LABEL}>
          <Select className='flex-1' value={mainSceneId} onChange={e => setMainScene(e.target.value)}
            disabled={sceneList.length === 0}>
            {!sceneList.some(s => s.id === mainSceneId) && <option value=''>—</option>}
            {sceneList.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </Field>
        <OpenAtStartupField projectId={projectId} />
        <CreatorLinkField />
      </Section>

      <Section title='Saves'>
        <Field label='Save version' labelClassName={OPTION_LABEL}>
          <NumberInput value={projectSettings.saves.version} min={0} max={1_000_000} step={1}
            onChange={v => setSaves({ version: clampInt(v, 0, 1_000_000) })} />
        </Field>
        <Field label='Save folder' labelClassName={OPTION_LABEL}>
          <TextInput value={projectSettings.saves.folder} maxLength={64}
            placeholder={resolveSaveFolder({ ...projectSettings, saves: { ...projectSettings.saves, folder: '' } }, name)}
            onChange={v => setSaves({ folder: v })}
            onBlur={() => setSaves({ folder: cleanSaveFolder(projectSettings.saves.folder) })} />
        </Field>
      </Section>

      <TwoDOptions />
    </OptionsPageBody>
  )
}

/** The project's 2D defaults: what new tilesets, sprites, cameras and tilemaps start from, and the 2D view's pixel. */
function TwoDOptions() {
  const { projectSettings, setProjectSettings } = useCleoEngine()
  const twoD = twoDOf(projectSettings)
  const set = (patch: Partial<ProjectTwoDSettings>) =>
    setProjectSettings(prev => ({ ...prev, twoD: { ...twoDOf(prev), ...patch } }))
  return (
    <Section title='2D'>
      <Field label='Pixels per unit' labelClassName={OPTION_LABEL}>
        <NumberInput value={twoD.pixelsPerUnit} min={1} max={4096} step={1}
          onChange={v => set({ pixelsPerUnit: clampInt(v, 1, 4096) })} />
      </Field>
      <Field label='Pixel art' labelClassName={OPTION_LABEL}>
        <Toggle checked={twoD.pixelArt} onChange={v => set({ pixelArt: v })} />
      </Field>
      <Field label='Sprite order' labelClassName={OPTION_LABEL}>
        <Select className='flex-1' value={twoD.spriteOrder}
          onChange={e => set({ spriteOrder: e.target.value === 'topDown' ? 'topDown' : 'side' })}>
          <option value='side'>Side view</option>
          <option value='topDown'>Top-down (by Y)</option>
        </Select>
      </Field>
    </Section>
  )
}

/** Options ▸ Project ▸ NetSync: online play (docs/design/netsync.md). The host reads these from the published application. */
function NetSyncOptions() {
  const { projectSettings, setProjectSettings } = useCleoEngine()
  const { templates } = useAssetLibrary()
  const n = projectSettings.netsync
  const set = (patch: Partial<ProjectNetSyncSettings>) =>
    setProjectSettings(prev => ({ ...prev, netsync: { ...prev.netsync, ...patch } }))
  const setSpawn = (i: number, v: number) => set({ spawn: n.spawn.map((x, j) => (j === i ? v : x)) as [number, number, number] })
  const off = !n.enabled
  return (
    <OptionsPageBody>
      {/* The explanations live in docs/studio/options.md › Project › NetSync. */}
      <Section title='Online play'>
        <Field label='Online play' labelClassName={OPTION_LABEL}>
          <span className='flex flex-1'><Toggle checked={n.enabled} onChange={v => set({ enabled: v })} /></span>
        </Field>
      </Section>
      <Section title='Host'>
        <div className={cn('flex flex-col gap-1', off && 'pointer-events-none opacity-60')}>
          <Field label='Tick rate' labelClassName={OPTION_LABEL}>
            <NumberInput value={n.tickRate} min={10} max={120} step={1} onChange={v => set({ tickRate: clampInt(v, 10, 120) })} />
          </Field>
          <Field label='Players per session' labelClassName={OPTION_LABEL}>
            <NumberInput value={n.maxPeers} min={1} max={64} step={1} onChange={v => set({ maxPeers: clampInt(v, 1, 64) })} />
          </Field>
          <Field label='Player template' labelClassName={OPTION_LABEL}>
            <Select className='flex-1' value={n.playerTemplate} onChange={e => set({ playerTemplate: e.target.value })}>
              <option value=''>None (the level's player characters only)</option>
              {n.playerTemplate && !templates.some(t => t.name === n.playerTemplate) && <option value={n.playerTemplate}>{n.playerTemplate} (missing)</option>}
              {templates.map(t => <option key={t.id} value={t.name}>{t.name}</option>)}
            </Select>
          </Field>
          <Field label='Spawn point' labelClassName={OPTION_LABEL}>
            <div className='flex flex-1 items-center gap-1.5'>
              {n.spawn.map((v, i) => <NumberInput key={i} value={v} step={0.5} onChange={x => setSpawn(i, x)} />)}
            </div>
          </Field>
          <Field label='Trust' labelClassName={OPTION_LABEL}>
            <Select className='flex-1' value={n.trust} onChange={e => set({ trust: e.target.value === 'versus' ? 'versus' : 'coop' })}>
              <option value='coop'>Co-op (loose)</option>
              <option value='versus'>Versus (strict)</option>
            </Select>
          </Field>
        </div>
      </Section>
      <Section title='Published application'>
        <div className={cn('flex flex-col gap-1', off && 'pointer-events-none opacity-60')}>
          <Field label='Allocator' labelClassName={OPTION_LABEL}>
            <TextInput value={n.allocator} placeholder='https://play.example.com' maxLength={500} onChange={v => set({ allocator: v })} />
          </Field>
          <Field label='Game mode' labelClassName={OPTION_LABEL}>
            <TextInput value={n.mode} placeholder='coop' maxLength={64} onChange={v => set({ mode: v })} />
          </Field>
        </div>
      </Section>
    </OptionsPageBody>
  )
}

/**
 * Open at startup: this project opens as soon as Studio starts, in the browser or the desktop app, instead of the
 * project selector. One project at a time: while another holds it, a warning names that one, and turning this on (or
 * Replace) makes this one the startup project in its place. The setting belongs to this install, not to the project
 * (utils/projects.ts `setStartupProject`), so a bundle or a cloned folder does not carry it.
 */
/**
 * Whether this project receives what is saved in Cleo Creator (the same switch as the Creator's Settings ▸ Studio
 * projects). Off, the Creator assets it has stay as they are.
 */
function CreatorLinkField() {
  const { linked, setLinked } = useCreatorProjectLink()
  return (
    <>
      <Field label='Cleo Creator' labelClassName={OPTION_LABEL}>
        <Toggle checked={!!linked} disabled={linked === null} label='Receives Cleo Creator assets' doc={false}
          onChange={on => { void setLinked(on) }} />
      </Field>
      <Hint className='ml-[158px]'>
        {linked === false
          ? 'Not linked: what is saved in Cleo Creator does not arrive here, and the Creator assets this project has stay as they are.'
          : 'What is saved in Cleo Creator arrives in /Creator and follows every change made there.'}
      </Hint>
    </>
  )
}

function OpenAtStartupField({ projectId }: { projectId: string }) {
  const [startup, setStartup] = useState<{ id: string | null; name: string | null }>({ id: null, name: null })
  const refresh = useCallback(async () => {
    const [id, list] = await Promise.all([startupProjectId(), loadProjects()])
    // A startup project that is gone, or that this app cannot open (a browser project on the desktop), is no one's.
    const record = id ? list.find(p => p.id === id && openable(p)) : undefined
    setStartup(record ? { id: record.id, name: record.name } : { id: null, name: null })
  }, [])
  useEffect(() => { void refresh() }, [refresh])

  const on = !!projectId && startup.id === projectId
  const other = startup.id && startup.id !== projectId ? startup.name : null
  const set = (value: boolean) => { void setStartupProject(value ? projectId : null).then(refresh) }

  return (
    <Field label='Open at startup' labelClassName={OPTION_LABEL}>
      <span className='flex flex-1 flex-wrap items-center gap-x-2 gap-y-1'>
        <Toggle checked={on} disabled={!projectId} onChange={set} />
        {other && (
          <span className='flex min-w-0 items-center gap-1.5 text-ui-sm text-warning' role='status'>
            <span className='shrink-0' aria-hidden><AlertIcon /></span>
            <span className='min-w-0 truncate' title={`${other} opens when Studio starts`}>
              <span className='font-semibold'>{other}</span> opens at startup
            </span>
            <Button size='sm' className='shrink-0' title={`Open this project at startup instead of ${other}`}
              onClick={() => set(true)}>Replace</Button>
          </span>
        )}
      </span>
    </Field>
  )
}

const clampInt = (v: number, min: number, max: number) => Math.max(min, Math.min(max, Math.round(v)))
