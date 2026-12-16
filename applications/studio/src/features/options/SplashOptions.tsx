import { useState } from 'react'
import { CLEO_LOOK_DEFAULTS, Splash, gameSubtitle, openScreen, startCards } from 'cleo'
import { Button, ColorInput, Field, Hint, NumberInput, Section, Select, TextInput, Toggle, colorToHex, cn } from '@cleo/app-kit/ui'
import { OPTION_LABEL } from '@cleo/app-kit/ui/OptionsShell'
import { CloseIcon, Glyph, PlayIcon } from '@cleo/app-kit/ui/icons'
import { useCleoEngine } from '../EngineContext'
import TextureSlotPicker from '../texture/TextureSlotPicker'
import { installGameScreens } from '../loading/gameScreens'
import {
  resolveGameName, splashOf, type ProjectSplashSettings, type SplashCardSetting,
} from './projectSettings'

// Options ▸ Project ▸ Published application ▸ Splash and loading: how the application's loading screens look (the
// start-up splash and App.loadScene's), the intro cards it plays as it starts, and its startup script. Empty is Cleo's
// own: Studio's splash with the application's name and version. The explanations are docs/studio/options.md's rows.

const PlusIcon = () => <Glyph><path d='M12 5v14M5 12h14' /></Glyph>
const MAX_CARDS = 16

export default function SplashOptions({ projectName }: { projectName: string }) {
  const { projectSettings, setProjectSettings, scriptAssets, scriptPaths, textures, isPlayMode } = useCleoEngine()
  const sp = splashOf(projectSettings)
  const set = (patch: Partial<ProjectSplashSettings>) =>
    setProjectSettings(prev => ({ ...prev, splash: { ...splashOf(prev), ...patch } }))
  const setCard = (i: number, patch: Partial<SplashCardSetting>) => setProjectSettings(prev => {
    const current = splashOf(prev)
    return { ...prev, splash: { ...current, cards: current.cards.map((c, k) => (k === i ? { ...c, ...patch } : c)) } }
  })
  const game = { name: resolveGameName(projectSettings, projectName) || 'Cleo Game', version: projectSettings.identity.version }

  // The startup script: any script of the project's with a path (an import needs one), by that path.
  const scripts = scriptAssets
    .map(a => ({ id: a.id, path: scriptPaths.get(a.id)?.replace(/\.script$/, '') }))
    .filter((s): s is { id: string; path: string } => !!s.path)
    .sort((a, b) => a.path.localeCompare(b.path))

  const [previewing, setPreviewing] = useState(false)
  const preview = async () => {
    if (previewing) return
    setPreviewing(true)
    try {
      installGameScreens(projectSettings, game, textures)
      const view = openScreen('startup', {}, document.body)
      const stages = ['Loading the engine', 'Compiling shaders', 'Loading textures', 'Building the scene', 'Starting']
      const from = performance.now()
      await new Promise<void>(resolve => {
        const tick = () => {
          const t = Math.min(1, (performance.now() - from) / 3000)
          view.update(t, stages[Math.min(stages.length - 1, Math.floor(t * stages.length))])
          if (t < 1) requestAnimationFrame(tick)
          else resolve()
        }
        requestAnimationFrame(tick)
      })
      await Splash.play(startCards())
      await view.close()
    } finally {
      setPreviewing(false)
    }
  }

  return (
    <Section title='Splash and loading'>
      <Field label='Heading' labelClassName={OPTION_LABEL}>
        <TextInput value={sp.title} placeholder={CLEO_LOOK_DEFAULTS.title} maxLength={80} onChange={v => set({ title: v })} />
      </Field>
      <Field label='Subtitle' labelClassName={OPTION_LABEL}>
        <TextInput value={sp.subtitle} placeholder={gameSubtitle(game)} maxLength={120} onChange={v => set({ subtitle: v })} />
      </Field>
      <Field label='Background' labelClassName={OPTION_LABEL} as='div'>
        <ColorSetting value={sp.background} fallback={CLEO_LOOK_DEFAULTS.background} onChange={v => set({ background: v })} />
      </Field>
      <Field label='Text colour' labelClassName={OPTION_LABEL} as='div'>
        <ColorSetting value={sp.textColor} fallback={CLEO_LOOK_DEFAULTS.textColor} onChange={v => set({ textColor: v })} />
      </Field>
      <Field label='Accent colour' labelClassName={OPTION_LABEL} as='div'>
        <ColorSetting value={sp.accent} fallback={CLEO_LOOK_DEFAULTS.accent} onChange={v => set({ accent: v })} />
      </Field>
      <Field label='Background image' labelClassName={OPTION_LABEL} as='div'>
        <div className='flex flex-1 items-center gap-2'>
          <TextureSlotPicker value={sp.backgroundImage || null} onChange={id => set({ backgroundImage: id ?? '' })} />
        </div>
      </Field>
      <Field label='Logo' labelClassName={OPTION_LABEL} as='div'>
        <div className='flex flex-1 items-center gap-2'>
          <Select className='flex-1' value={sp.logo} onChange={e => set({ logo: e.target.value as ProjectSplashSettings['logo'] })}>
            <option value='cleo'>Cleo's</option>
            <option value='image'>An image</option>
            <option value='none'>None (a bar)</option>
          </Select>
          {sp.logo === 'image' && (
            <TextureSlotPicker value={sp.logoImage || null} fit='contain' onChange={id => set({ logoImage: id ?? '' })} />
          )}
        </div>
      </Field>
      <Field label='Intro cards' labelClassName={OPTION_LABEL} as='div'>
        <div className='flex flex-1 items-center gap-2'>
          <span className='flex-1 text-ui-xs text-muted'>{sp.cards.length ? `${sp.cards.length} played as the application starts` : 'None'}</span>
          <Button variant='ghost' size='icon' title='Add a card' disabled={sp.cards.length >= MAX_CARDS}
            onClick={() => set({ cards: [...sp.cards, { image: '', text: '', seconds: 2.5 }] })}>
            <span className='block w-4 h-4'><PlusIcon /></span>
          </Button>
        </div>
      </Field>
      {sp.cards.length > 0 && (
        <div className='flex flex-col gap-1 pl-2'>
          {sp.cards.map((card, i) => (
            <div key={i} className='flex items-center gap-1.5'>
              <TextureSlotPicker value={card.image || null} fit='contain' onChange={id => setCard(i, { image: id ?? '' })} />
              <TextInput value={card.text} placeholder='Text (optional)' maxLength={200} onChange={v => setCard(i, { text: v })} />
              <span className='w-[64px] shrink-0' title='Seconds the card stays fully shown'>
                <NumberInput value={card.seconds} min={0.5} max={30} step={0.5}
                  onChange={v => setCard(i, { seconds: Math.min(30, Math.max(0.5, v)) })} />
              </span>
              <Button variant='ghost' size='icon' title='Remove this card'
                onClick={() => set({ cards: sp.cards.filter((_, k) => k !== i) })}>
                <span className='block w-4 h-4'><CloseIcon /></span>
              </Button>
            </div>
          ))}
        </div>
      )}
      <Field label='Made with Cleo' labelClassName={OPTION_LABEL}>
        <span className='flex flex-1'><Toggle checked={sp.madeWithCleo} onChange={v => set({ madeWithCleo: v })} /></span>
      </Field>
      <Field label='Startup script' labelClassName={OPTION_LABEL}>
        <Select className='flex-1' value={sp.startupScript} onChange={e => set({ startupScript: e.target.value })}>
          <option value=''>None</option>
          {sp.startupScript && !scripts.some(s => s.id === sp.startupScript) && <option value={sp.startupScript}>(missing)</option>}
          {scripts.map(s => <option key={s.id} value={s.id}>{s.path}</option>)}
        </Select>
      </Field>
      <div className='flex items-center gap-2'>
        <Button size='sm' variant='subtle' disabled={previewing || isPlayMode}
          title={isPlayMode ? 'Stop the application to preview its splash' : 'Show the start-up screen with made-up progress, then the intro cards'}
          onClick={() => void preview()}>
          <span className='block w-3.5 h-3.5'><PlayIcon /></span>Preview
        </Button>
        <Button size='sm' variant='ghost' disabled={!projectSettings.splash}
          onClick={() => setProjectSettings(prev => { const next = { ...prev }; delete next.splash; return next })}>
          Reset splash
        </Button>
      </div>
      {sp.startupScript && <Hint>The startup script runs before anything of the application has loaded: it can restyle or replace the loading screens (LoadingScreen) and choose the intro cards (Splash.atStart).</Hint>}
    </Section>
  )
}

/** A colour that is Cleo's until one is picked: the swatch, and a way back to Cleo's. */
function ColorSetting({ value, fallback, onChange }: { value: string; fallback: string; onChange: (hex: string) => void }) {
  return (
    <div className='flex flex-1 items-center gap-1.5'>
      <ColorInput color={value || fallback} onChange={c => onChange(colorToHex(c))} />
      <span className={cn('flex-1 text-ui-xs', value ? 'text-muted' : 'text-dim')}>{value || 'Cleo’s'}</span>
      {value && (
        <Button variant='ghost' size='icon' title={'Back to Cleo’s colour'} onClick={() => onChange('')}>
          <span className='block w-3.5 h-3.5'><CloseIcon /></span>
        </Button>
      )}
    </div>
  )
}
