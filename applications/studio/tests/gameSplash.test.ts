import { describe, expect, it } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { hasSplashRegions } from 'cleo'
import {
  DEFAULT_SPLASH_SETTINGS, isDefaultProjectSettings, parseProjectSettings, parseSplashSettings, splashOf,
  splashScreenSpec, splashTextureIds,
} from '../src/features/options/projectSettings'
import { packGameBin, PLAYER_CONTRACT } from '../src/features/publish/pack'
import { unpackGameBin } from '../src/player/unpack'
import { startupModule } from '../src/features/publish/buildMultiSceneGameData'
import { extractScripts, buildScriptsSource } from '../src/features/publish/extractScripts'
import { BOOT_PHASES, bootFraction } from '../src/player/pageStatus'
import type { ScriptAsset } from '../src/utils/scripts'

// An application's splash and loading screens (Options ▸ Project ▸ Published application ▸ Splash and loading): the
// settings, what a build carries of them (the pack's `splash`, its startup script and the module it needs), the page
// the player opens with, and the start-up's one progress bar. The engine's half is tests/loadingScreens.test.ts at the
// root.

const read = (...parts: string[]) => readFileSync(join(__dirname, '..', ...parts), 'utf8')

const script = (id: string, source: string): ScriptAsset => ({ id, name: id, baseType: 'node', source, variables: [], kind: 'module' })

describe('splash settings', () => {
  it('are absent until set, so a project from before them writes nothing new', () => {
    const s = parseProjectSettings({ publish: { title: 'Keep' } })
    expect(s.splash).toBeUndefined()
    expect(splashOf(s)).toEqual(DEFAULT_SPLASH_SETTINGS)
    expect(isDefaultProjectSettings(parseProjectSettings(null))).toBe(true)
  })

  it('read tolerantly: anything malformed is Cleo\'s default', () => {
    const sp = parseSplashSettings({
      title: 'MY STUDIO', subtitle: 3, background: 'red', textColor: '#AABBCC', accent: '#12345', backgroundImage: 'a b',
      logo: 'giant', logoImage: 'logo-1', madeWithCleo: 'yes', startupScript: 'boot.1',
      cards: [{ image: 'card-1', text: 'Presents', seconds: 99 }, { seconds: 'x' }, ...Array.from({ length: 20 }, () => ({}))],
    })
    expect(sp).toMatchObject({
      title: 'MY STUDIO', subtitle: '', background: '', textColor: '#aabbcc', accent: '', backgroundImage: '',
      logo: 'cleo', logoImage: 'logo-1', madeWithCleo: false, startupScript: 'boot.1',
    })
    expect(sp.cards).toHaveLength(16)
    expect(sp.cards[0]).toEqual({ image: 'card-1', text: 'Presents', seconds: 30 })
    expect(sp.cards[1]).toEqual({ image: '', text: '', seconds: 2.5 })
    // Round trip: what is stored reads back the same.
    expect(parseProjectSettings({ splash: sp }).splash).toEqual(sp)
  })

  it('become the engine\'s style and cards with only what differs from Cleo\'s', () => {
    expect(splashScreenSpec(DEFAULT_SPLASH_SETTINGS)).toEqual({ style: {}, cards: [], madeWithCleo: false })
    const sp = {
      ...DEFAULT_SPLASH_SETTINGS, subtitle: 'Chapter One', accent: '#ff0000', backgroundImage: 'bg', logo: 'image' as const,
      logoImage: 'logo', madeWithCleo: true,
      cards: [{ image: 'studio', text: '', seconds: 2 }, { image: '', text: '  ', seconds: 1 }, { image: '', text: ' A game by us ', seconds: 3 }],
    }
    expect(splashScreenSpec(sp, id => `splash/${id}.png`)).toEqual({
      style: { subtitle: 'Chapter One', accent: '#ff0000', backgroundImage: 'splash/bg.png', logo: 'splash/logo.png' },
      cards: [{ image: 'splash/studio.png', seconds: 2 }, { text: 'A game by us', seconds: 3 }],
      madeWithCleo: true,
    })
    expect(splashScreenSpec({ ...DEFAULT_SPLASH_SETTINGS, logo: 'none', logoImage: 'logo' }).style).toEqual({ logo: null })
    expect(splashTextureIds(sp)).toEqual(['bg', 'logo', 'studio'])
    expect(splashTextureIds({ ...sp, logo: 'cleo' })).toEqual(['bg', 'studio'])
  })
})

describe('what a build carries', () => {
  it('packs the splash and the startup script for the player (contract 59)', () => {
    expect(PLAYER_CONTRACT).toBeGreaterThanOrEqual(59)
    const spec = { style: { title: 'X' }, cards: [{ image: 'tex', seconds: 2 }], madeWithCleo: true }
    const { buffer } = packGameBin({
      version: 2, entry: 'main', scenes: { main: { name: 'Main', scene: { name: 'root', children: [] } } },
      textureBytes: [], game: { name: 'Duskwell', version: '1.0.2', appId: '' }, splash: spec, startupScript: '/Boot/Start',
    })
    const { manifest } = unpackGameBin(buffer)
    expect(manifest.splash).toEqual(spec)
    expect(manifest.startupScript).toBe('/Boot/Start')
    expect(manifest.game).toMatchObject({ name: 'Duskwell', version: '1.0.2' })
    const plain = unpackGameBin(packGameBin({ version: 2, entry: 'main', scenes: {}, textureBytes: [] }).buffer).manifest
    expect('splash' in plain || 'startupScript' in plain).toBe(false)
  })

  it('ships the startup script as a module, with what it imports', () => {
    const assets = [
      script('s1', "import { look } from '@/Shared/Look'\nLoadingScreen.style(look)"),
      script('s2', "import { brand } from './Brand'\nexport const look = { accent: brand }"),
      script('s3', "export const brand = '#ff0000'"),
      script('s4', 'export const unused = 1'),
    ]
    const paths = new Map([['s1', '/Boot/Start.script'], ['s2', '/Shared/Look.script'], ['s3', '/Shared/Brand.script'], ['s4', '/Other.script']])
    const startup = startupModule('s1', assets, paths)!
    expect(startup.id).toBe('/Boot/Start')
    expect(Object.keys(startup.modules).sort()).toEqual(['/Boot/Start', '/Shared/Brand', '/Shared/Look'])
    expect(startupModule('gone', assets, paths)).toBeUndefined()
    expect(startupModule('s1', assets, new Map())).toBeUndefined()
  })

  it('moves the startup module into game.scripts.js with the others, its id staying in the data', () => {
    const data: any = { modules: { '/Boot/Start': 'export const x = 1' }, startupScript: '/Boot/Start', scenes: {} }
    const { modules } = extractScripts(data)
    expect(data.modules).toBeUndefined()
    expect(data.startupScript).toBe('/Boot/Start')
    expect(buildScriptsSource({}, {}, modules)).toContain('window.CLEO_GAME_MODULES["/Boot/Start"]')
  })

  it('publishes the page with its splash and the images it shows', () => {
    const client = read('src', 'features', 'publish', 'publishClient.ts')
    expect(client).toContain('fillGamePage(withGameHead(')
    expect(client).toContain('images: splash.images')
    const jobs = read('src', 'workers', 'projectJobs.ts')
    expect(jobs).toMatch(/for \(const \[file, bytes\] of Object\.entries\(job\.images \?\? \{\}\)\) archive\.file\(file, bytes, zipOptionsFor\(file\)\)/)
    const menu = read('src', 'features', 'MenuBar.tsx')
    expect(menu).toContain('await splashFiles(projectSettings, game, textures)')
    const shell = read('..', 'app-kit', 'desktop', 'main.js')
    expect(shell).toContain('splashImageFiles(files.images)')
  })
})

describe('the player page', () => {
  it('marks where a publish writes the splash, before the scripts load', () => {
    const html = read('src', 'player', 'index.html')
    expect(hasSplashRegions(html)).toBe(true)
    expect(html.indexOf('<!--/CLEO_SPLASH_HEAD-->')).toBeLessThan(html.indexOf('game.scripts.js'))
    expect(html).toContain('id="cleo-loading"')
  })

  it('weighs one progress bar across the start-up, end to end', () => {
    const phases = Object.values(BOOT_PHASES)
    expect(phases[0][0]).toBe(0)
    expect(phases[phases.length - 1][1]).toBe(1)
    for (let i = 1; i < phases.length; i++) expect(phases[i][0]).toBe(phases[i - 1][1])
    expect(bootFraction('device', 0.5)).toBeCloseTo(0.4)
    expect(bootFraction('textures', 2)).toBe(BOOT_PHASES.textures[1])
    expect(bootFraction('scene', Number.NaN)).toBe(BOOT_PHASES.scene[0])
  })

  it('runs the startup script before the start-up screen opens, and the first scene after the cards', () => {
    const boot = read('src', 'player', 'boot.tsx')
    const run = boot.indexOf('resolveScriptModule(startupScript)')
    expect(run).toBeGreaterThan(0)
    expect(run).toBeLessThan(boot.indexOf("openScreen('startup'"))
    expect(boot).toContain('if (first) await introCards;')
  })
})
