import { describe, it, expect, vi } from 'vitest'
import { buildPrefabPack } from '../src/features/prefabs/pack'
import { planPrefabInstall } from '../src/features/prefabs/installPlan'
import { LIVE, applyPrefabInstall, type InstallHost } from '../src/features/prefabs/applyInstall'
import { readPrefabPack, sha256Hex, writePrefabPack } from '../src/features/prefabs/packFile'
import { installedPrefabs, installedTemplate } from '../src/features/prefabs/installed'
import { PACK_KINDS } from '../src/features/prefabs/libraries'
import { ID, draft, project } from './support/prefabFixture'
import { createVariant, variantFromContent } from '../src/utils/templateVariants'

// The prefab file and the live install: a pack written and read back is the same prefab, and applying a plan adds
// every record through the library actions, bytes first, in order, and wires the input map and features.

describe('prefab file', () => {
  it('writes the same bytes every time and reads back the same prefab', async () => {
    const make = () => {
      const { manifest, bundle } = buildPrefabPack(project(), draft(), { createdAt: 0 })
      return writePrefabPack({ manifest, bundle, readme: '# Test Player\n\nWalk about.\n', thumbnail: new Uint8Array([137, 80, 78, 71]) })
    }
    const a = await make(), b = await make()
    expect(await sha256Hex(a)).toBe(await sha256Hex(b))

    const pack = await readPrefabPack(a)
    expect(pack.manifest.id).toBe('test.player')
    expect(pack.readme).toContain('Walk about')
    expect(pack.thumbnail?.size).toBe(4)
    expect(pack.bundle.libraries.templates.map(t => t.id).sort()).toEqual([ID.player, ID.flash].sort())
    expect(pack.bundle.textures.map(t => t.id)).toEqual([ID.tex])
    expect(new Uint8Array(pack.bundle.textures[0].bytes)).toEqual(new Uint8Array([1, 2, 3, 4]))
  })

  it('refuses what is not a prefab', async () => {
    await expect(readPrefabPack(new Uint8Array([1, 2, 3]))).rejects.toThrow(/not a ZIP/)
    const { default: JSZip } = await import('jszip')
    const zip = new JSZip()
    zip.file('manifest.json', '{}')
    await expect(readPrefabPack(await zip.generateAsync({ type: 'uint8array' }))).rejects.toThrow(/no prefab.json/)
  })
})

function mockHost() {
  const calls: string[] = []
  const deps: any = new Proxy({}, {
    get: (_t, key: string) => (...args: any[]) => { calls.push(`${key}:${key.startsWith('update') ? args[0] : args[0]?.id}`) },
  })
  const bytes = {
    putImages: vi.fn(async () => { calls.push('putImages') }),
    putAudio: vi.fn(async () => { calls.push('putAudio') }),
    registerTexture: vi.fn((id: string) => { calls.push(`registerTexture:${id}`) }),
    registerSound: vi.fn((id: string) => { calls.push(`registerSound:${id}`) }),
  }
  const host: InstallHost = {
    deps, bytes,
    setInputMap: vi.fn(() => { calls.push('setInputMap') }),
    enableFeatures: vi.fn(() => { calls.push('enableFeatures') }),
    emit: vi.fn((e: string) => { calls.push(`emit:${e}`) }),
  }
  return { host, calls, bytes }
}

describe('prefab live install', () => {
  it('has a library action for every kind a prefab can carry', () => {
    expect(Object.keys(LIVE).sort()).toEqual([...PACK_KINDS].sort())
  })

  it('stores the bytes, then adds the records in order, then registers the textures and sets the input map', async () => {
    const { manifest, bundle } = buildPrefabPack(project(), draft())
    const plan = planPrefabInstall([{ manifest, bundle }], { libraries: {}, vfs: { version: 1, folders: [], entries: [] }, inputMap: null })
    const { host, calls } = mockHost()
    await applyPrefabInstall(plan, host)
    const at = (c: string) => calls.indexOf(c)
    expect(at('putImages')).toBe(0)
    expect(at(`addImage:${ID.tex}`)).toBeGreaterThan(at('putImages'))
    expect(at(`addTextureAsset:${ID.tex}`)).toBeLessThan(at(`addMaterial:${ID.mat}`))
    expect(at(`addScriptAsset:${ID.interactable}`)).toBeLessThan(at(`addScriptAsset:${ID.interactor}`))
    expect(at(`addTemplate:${ID.player}`)).toBeGreaterThan(at(`addScriptAsset:${ID.interactor}`))
    // The texture is decoded once its record is there, so the explorer finds it recorded rather than minting one.
    expect(at(`registerTexture:${ID.tex}`)).toBeGreaterThan(at(`addTextureAsset:${ID.tex}`))
    expect(calls).toContain('setInputMap')
    expect(calls).toContain('emit:TEXTURES_CHANGED')
  })

  it('saves an updated script with the stamp of the version it installs, so the next update finds it untouched', async () => {
    const v1 = buildPrefabPack(project(), draft())
    const first = planPrefabInstall([v1], { libraries: {}, vfs: { version: 1, folders: [], entries: [] }, inputMap: null })
    const scripts = first.assets.filter(a => a.kind === 'script').map(a => a.record) as any[]
    const p = project()
    const s = p.libraries.scripts.find(x => x.id === ID.interactor)!
    s.source = s.source.replace('onUpdate()', 'onUpdate(): void')
    const v2 = buildPrefabPack(p, draft({ version: '1.1.0' }))
    const plan = planPrefabInstall([v2], { libraries: { scripts }, vfs: { version: 1, folders: [], entries: [] }, inputMap: null })
    const saved: { id: string; stamp: any }[] = []
    const { host } = mockHost()
    await applyPrefabInstall(plan, { ...host, saveScriptSource: (id, _source, stamp) => { saved.push({ id, stamp }) } })
    expect(saved).toHaveLength(1)
    expect(saved[0].id).toBe(ID.interactor)
    expect(saved[0].stamp?.version).toBe('1.1.0')
  })

  it('reads what a project has installed from the stamps', () => {
    const { manifest, bundle } = buildPrefabPack(project(), draft())
    const plan = planPrefabInstall([{ manifest, bundle }], { libraries: {}, vfs: { version: 1, folders: [], entries: [] }, inputMap: null })
    const templates = plan.assets.filter(a => a.kind === 'template').map(a => a.record) as any[]
    const scripts = plan.assets.filter(a => a.kind === 'script').map(a => a.record) as any[]
    const installed = installedPrefabs({ templates, scripts })
    expect(installed.get('test.player')?.version).toBe('1.0.0')
    expect(installedTemplate(installed, 'test.player', ID.player)).toBe(ID.player)
  })

  it('makes a variant of an installed template the project\'s own, not the prefab\'s', () => {
    const { manifest, bundle } = buildPrefabPack(project(), draft())
    const plan = planPrefabInstall([{ manifest, bundle }], { libraries: {}, vfs: { version: 1, folders: [], entries: [] }, inputMap: null })
    const player = plan.assets.find(a => a.kind === 'template' && a.record.id === ID.player)!.record as any
    expect(player.prefab?.id).toBe('test.player')
    const made = [createVariant(player, 'Shooter', 'v1'), variantFromContent(player, player, 'v2', 'Brawler')]
    for (const v of made) {
      expect((v as any).prefab).toBeUndefined()
      expect(v.variant?.baseTemplateId).toBe(ID.player)
    }
    // So a prefab made from the project packs it, and an install of the prefab's update does not count it as its own.
    const installed = installedPrefabs({ templates: [player, ...made] })
    expect([...installed.get('test.player')!.assets.values()]).toEqual([ID.player])
  })
})
