import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { PlayerSpawnNode, Scene } from 'cleo'
import { registerAssetSource } from '../src/features/assetSources/registry'
import type { AssetLicense, AssetSource, SourceItem, SourcePrefabDetails } from '../src/features/assetSources/types'
import { assetSearch, importFromSource } from '../src/features/agentBridge/sources'
import type { BridgeHost } from '../src/features/agentBridge/bridgeHost'

// Prefabs, for the agent (agentBridge/prefabs.ts): asset_search tells what a prefab places, its controls, the kits it
// brings, its docs and whether the project has it; asset_import installs it and places it in the scene in one call,
// a player through a Player Spawn, never re-pointing the scene's own unless the call says "replace".

const deps = vi.hoisted(() => ({ current: { templates: [] as any[] } }))
vi.mock('../src/features/assets/VfsContext', () => ({
  committedVfs: () => ({ depsRef: deps, externalRoots: [] }),
}))

const CC0: AssetLicense = { id: 'CC0-1.0', name: 'CC0 1.0', url: 'https://example.com/cc0', attributionRequired: false, commercialUse: true }

const PREFAB: SourcePrefabDetails = {
  version: '1.0.1',
  entries: [
    { key: 'player', label: 'TP Player', placement: 'spawn', primary: true },
    { key: 'respawn', label: 'Respawn Zone', placement: 'copy', why: 'Respawns the player when they fall off the level.' },
  ],
  requires: [{ id: 'core-kit', name: 'Core Kit', range: '^1.0.0' }],
  controls: [{ action: 'Move', keys: 'W A S D', does: 'Jog' }, { action: 'Jump', keys: 'Space', does: 'Jump' }],
  scripts: [], credits: [], docsPage: 'prefabs/a-player', official: true,
}

const item: SourceItem = {
  sourceId: 'kit-src', id: 'a-player', kind: 'prefab', name: 'A Player', thumbnailUrl: '', categories: ['player'],
  tags: ['third person'], license: CC0, version: '1.0.1',
}

function prefabSource(): AssetSource {
  return {
    id: 'kit-src', name: 'Kit Source', homepage: 'https://example.com', credit: 'Kits', kinds: ['prefab'],
    categories: async () => [],
    search: async () => ({ items: [item], total: 1 }),
    details: async () => ({
      ...item, description: 'Explore a level in third person.', pageUrl: '', license: CC0, authors: [{ name: 'Maker' }], facts: [],
      variants: [{ id: '1.0.1', label: 'Version 1.0.1', bytes: 1_000_000 }], defaultVariant: '1.0.1', prefab: PREFAB,
    }),
    download: vi.fn(),
  } as unknown as AssetSource
}

const placeResult = (placement: 'spawn' | 'copy' | 'autoload' = 'spawn') => ({
  kind: 'prefab', prefabId: 'a-player', name: 'A Player', reused: false, place: { templateId: 't-player', label: 'TP Player', placement },
})

function host(scene: Scene, ingest: any, settings: any = { autoloads: [] }) {
  const history = { transaction: vi.fn(async (_l: string, fn: (track: any) => any) => fn(async () => {})), push: vi.fn() }
  const engine: any = {
    instance: {}, isSceneReady: true, isPlayMode: false, activeTab: { kind: 'scene' }, editorMode: 'scene',
    editorScene: scene, models: [], materials: [], textures: [], scripts: new Map(),
    templates: [{ id: 't-player', name: 'TP Player' }, { id: 't-other', name: 'Other Player' }],
    eventEmitter: { emit: vi.fn() },
    projectSettings: settings,
    setProjectSettings: vi.fn((f: (prev: any) => any) => { Object.assign(settings, f(settings)) }),
  }
  const h = { engine, history, ingest } as unknown as BridgeHost
  return { h, history, engine }
}

let off: () => void = () => {}
beforeEach(() => {
  deps.current = { templates: [{ id: 't-player', name: 'TP Player' }, { id: 't-other', name: 'Other Player' }] }
  off = registerAssetSource(prefabSource())
})
afterEach(() => off())

describe('asset_search for prefabs', () => {
  it('says what a prefab places, how it plays, what it brings and where its docs are', async () => {
    const res = await assetSearch({ kind: 'prefab', query: 'third person' }, () => host(new Scene(), undefined).h)
    expect(res.text).toContain('a-player: A Player [third person] · CC0')
    expect(res.text).toContain('places: TP Player (spawn, primary; entry "player")')
    expect(res.text).toContain('companions: Respawn Zone (copy): Respawns the player')
    expect(res.text).toContain('brings: Core Kit')
    expect(res.text).toContain('controls: Move (W A S D), Jump (Space)')
    expect(res.text).toContain('docs: engine_api {doc:"prefabs/a-player.md"}')
  })

  it('marks a prefab the project has, and an update out for it', async () => {
    deps.current = { templates: [{ id: 't-player', name: 'TP Player', prefab: { id: 'a-player', name: 'A Player', version: '1.0.0', key: 'player' } }] }
    const res = await assetSearch({ kind: 'prefab' }, () => host(new Scene(), undefined).h)
    expect(res.text).toContain('installed 1.0.0; 1.0.1 is out')
  })
})

describe('asset_import of a prefab, placed', () => {
  it('makes a Player Spawn for a player when the scene has none, as one undo step', async () => {
    const scene = new Scene()
    const ingest = vi.fn(async () => placeResult())
    const { h, history } = host(scene, ingest)
    const res = await importFromSource(h, () => h, { source: { from: 'kit-src', id: 'a-player', kind: 'prefab', place: true } })
    const spawn = scene.root.children.find(n => n instanceof PlayerSpawnNode) as PlayerSpawnNode
    expect(spawn?.templateId).toBe('t-player')
    expect(history.transaction).toHaveBeenCalledOnce()
    expect(res.text).toContain('placed: a Player Spawn making "TP Player"')
    expect(res.text).toContain('controls: Move (W A S D), Jump (Space)')
    expect(res.text).toContain('docs: engine_api {doc:"prefabs/a-player.md"}')
    expect(res.text).not.toContain('()')
  })

  it('keeps the scene\'s Player Spawn on its player unless the call says replace', async () => {
    const scene = new Scene()
    const own = new PlayerSpawnNode('Player Spawn')
    own.templateId = 't-other'
    scene.root.addChild(own)
    const ingest = vi.fn(async () => placeResult())
    const { h } = host(scene, ingest)
    const kept = await importFromSource(h, () => h, { source: { from: 'kit-src', id: 'a-player', kind: 'prefab', place: true } })
    expect(own.templateId).toBe('t-other')
    expect(kept.text).toMatch(/not placed: the scene's Player Spawn makes another player\. place: "replace"/)

    const replaced = await importFromSource(h, () => h, { source: { from: 'kit-src', id: 'a-player', kind: 'prefab', place: 'replace' } })
    expect(own.templateId).toBe('t-player')
    expect(replaced.text).toContain('placed: the scene\'s Player Spawn now makes "TP Player"')
  })

  it('adds an autoload as an undo step, and says how to place when the call does not', async () => {
    const settings = { autoloads: [] as string[] }
    const { h, history } = host(new Scene(), vi.fn(async () => placeResult('autoload')), settings)
    const res = await importFromSource(h, () => h, { source: { from: 'kit-src', id: 'a-player', kind: 'prefab', place: true } })
    expect(settings.autoloads).toEqual(['t-player'])
    expect(history.push).toHaveBeenCalledOnce()
    expect(res.text).toContain('placed: "TP Player" is an autoload now')

    const { h: h2 } = host(new Scene(), vi.fn(async () => placeResult()))
    const unplaced = await importFromSource(h2, () => h2, { source: { from: 'kit-src', id: 'a-player', kind: 'prefab' } })
    expect(unplaced.text).toContain('not placed: source.place: true puts "TP Player" in the scene (a Player Spawn making it)')
  })

  it('passes the entry asked for, and refuses place on what is not a prefab', async () => {
    const ingest = vi.fn(async () => placeResult('copy'))
    const { h } = host(new Scene(), ingest)
    await importFromSource(h, () => h, { source: { from: 'kit-src', id: 'a-player', kind: 'prefab', entry: 'respawn' } })
    expect((ingest.mock.calls[0] as any[])[0].entry).toBe('respawn')
  })
})
