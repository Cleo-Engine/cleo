import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { registerAssetSource } from '../src/features/assetSources/registry'
import { resetSourceAccountsForTests, withSourceCredentials } from '../src/features/assetSources/sourceAccounts'
import { currentSignInPrompt } from '../src/features/assetSources/signInStore'
import { SignInRequiredError, type AssetLicense, type AssetSource, type SourceAssetKind, type SourceItem } from '../src/features/assetSources/types'
import { AGENT_DOWNLOAD_CAP, assetSearch, importFromSource, resolveSource } from '../src/features/agentBridge/sources'
import type { BridgeHost } from '../src/features/agentBridge/bridgeHost'

// The asset-source addons, for the agent (agentBridge/sources.ts): asset_search lists and searches the sources the
// project has on, several at once, keeping to licences an application may be sold with; asset_import's `source`
// downloads one through the browser's own ingest without a window, never asking the user to sign in.

class MemoryStorage {
  data = new Map<string, string>()
  getItem(k: string) { return this.data.get(k) ?? null }
  setItem(k: string, v: string) { this.data.set(k, v) }
  removeItem(k: string) { this.data.delete(k) }
}

const CC0: AssetLicense = { id: 'CC0-1.0', name: 'CC0 1.0', url: 'https://example.com/cc0', attributionRequired: false, commercialUse: true }
const BY: AssetLicense = { id: 'CC-BY-4.0', name: 'CC Attribution', url: 'https://example.com/by', attributionRequired: true, commercialUse: true }
const NC: AssetLicense = { id: 'CC-BY-NC-4.0', name: 'CC Attribution-NonCommercial', url: 'https://example.com/nc', attributionRequired: true, commercialUse: false }

const item = (sourceId: string, id: string, kind: SourceAssetKind, license?: AssetLicense): SourceItem =>
  ({ sourceId, id, kind, name: id.replace(/-/g, ' '), thumbnailUrl: '', categories: [], tags: ['stone'], ...(license ? { license } : {}) })

interface Fake { source: AssetSource; search: ReturnType<typeof vi.fn>; details: ReturnType<typeof vi.fn> }

function fakeSource(id: string, name: string, kinds: SourceAssetKind[], items: SourceItem[], extra: Partial<AssetSource> = {}): Fake {
  const search = vi.fn(async (q: { kind: SourceAssetKind }) => ({ items: items.filter(i => i.kind === q.kind), total: items.length }))
  const details = vi.fn(async (_kind: SourceAssetKind, itemId: string) => {
    const it = items.find(i => i.id === itemId)!
    return {
      ...it, pageUrl: `https://example.com/${itemId}`, license: it.license ?? CC0, authors: [{ name: 'Maker' }], facts: [],
      variants: [{ id: '1k', label: '1K', bytes: 2_000_000 }, { id: '8k', label: '8K', bytes: AGENT_DOWNLOAD_CAP + 1 }],
      defaultVariant: '1k',
    }
  })
  const source = {
    id, name, homepage: 'https://example.com', credit: `From ${name}`, kinds,
    categories: async () => [], search, details, download: vi.fn(), ...extra,
  } as unknown as AssetSource
  return { source, search, details }
}

function host(over: { ingest?: BridgeHost['ingest']; materials?: unknown[] } = {}): BridgeHost {
  return {
    engine: {
      instance: {}, isSceneReady: true, isPlayMode: false, activeTab: { kind: 'scene' },
      models: [], materials: over.materials ?? [], textures: [],
    },
    history: {},
    ingest: over.ingest,
  } as unknown as BridgeHost
}

const stony = () => fakeSource('stone-src', 'Stone Library', ['material', 'model'], [
  item('stone-src', 'castle-wall', 'material', CC0),
  item('stone-src', 'chapel-floor', 'material', NC),
  item('stone-src', 'gargoyle', 'model', BY),
])
const skies = () => fakeSource('sky-src', 'Sky Shop', ['hdri', 'material'], [
  item('sky-src', 'dusk-moor', 'hdri', CC0),
  item('sky-src', 'old-bricks', 'material', CC0),
])

let unregister: (() => void)[] = []
const on = (...fakes: Fake[]) => { for (const f of fakes) unregister.push(registerAssetSource(f.source)) }

beforeEach(() => {
  vi.stubGlobal('localStorage', new MemoryStorage())
  resetSourceAccountsForTests()
})
afterEach(() => {
  for (const u of unregister) u()
  unregister = []
  vi.unstubAllGlobals()
})

describe('which sources the agent sees', () => {
  it('lists the sources on in the project, their kinds and sign-in, and never offers to turn one on', async () => {
    const signed = fakeSource('acct-src', 'Account Source', ['model'], [], {
      account: { tokenLabel: 'API token', tokenPageUrl: 'https://example.com/token', verify: async () => ({ name: 'u' }) },
    })
    on(stony(), signed)
    const res = await assetSearch({}, () => host())
    expect(res.text).toContain('stone-src (Stone Library): material, model')
    expect(res.text).toMatch(/acct-src .*need the user to sign in/)
    expect(res.text).toContain('turned on by the user in Project ▸ Addons')
  })

  it('says so when none is on', async () => {
    const res = await assetSearch({}, () => host())
    expect(res.text).toMatch(/No asset-source addon is on/)
  })

  it('flags a source that needs the desktop app, in a browser', async () => {
    on(fakeSource('ambientcg', 'ambientCG', ['material'], []))
    const res = await assetSearch({}, () => host())
    expect(res.text).toMatch(/ambientcg .*desktop app only/)
  })

  it('finds a source by id or name, loosely', () => {
    on(stony())
    expect(resolveSource('stonesrc').id).toBe('stone-src')
    expect(resolveSource('Stone Library').id).toBe('stone-src')
    expect(resolveSource('stone library').id).toBe('stone-src')
    expect(resolveSource('library').id).toBe('stone-src')
    expect(() => resolveSource('elsewhere')).toThrow(/No asset source "elsewhere" is on.*stone-src \(Stone Library\)/)
  })
})

describe('asset_search', () => {
  it('searches every source with the kind at once, and keeps to licences a game may be sold with', async () => {
    const a = stony(), b = skies()
    on(a, b)
    const res = await assetSearch({ query: 'stone', kind: 'material' }, () => host())
    expect(a.search).toHaveBeenCalledWith(expect.objectContaining({ kind: 'material', text: 'stone', offset: 0, limit: 8 }), expect.anything())
    expect(b.search).toHaveBeenCalledOnce()
    expect(res.text).toContain('castle-wall: castle wall [stone] · CC0')
    expect(res.text).toContain('old-bricks')
    expect(res.text).not.toContain('chapel-floor')
    expect(res.text).toMatch(/1 hidden for a non-commercial, no-derivatives or editorial licence/)

    const all = await assetSearch({ query: 'stone', kind: 'material', restricted: true }, () => host())
    expect(all.text).toMatch(/chapel-floor: .*\(Not for commercial use\)/)
  })

  it('reports a source that fails on its own line and keeps the others', async () => {
    const broken = fakeSource('broken-src', 'Broken', ['material'], [])
    broken.search.mockRejectedValue(new Error('service down'))
    on(stony(), broken)
    const res = await assetSearch({ query: 'wall', kind: 'material' }, () => host())
    expect(res.text).toContain('Broken materials: failed, service down')
    expect(res.text).toContain('castle-wall')
  })

  it('searches every kind of each source when no kind is given, and one source with from', async () => {
    const a = stony(), b = skies()
    on(a, b)
    await assetSearch({ query: 'old' }, () => host())
    expect(a.search.mock.calls.map(c => c[0].kind).sort()).toEqual(['material', 'model'])
    expect(b.search.mock.calls.map(c => c[0].kind).sort()).toEqual(['hdri', 'material'])

    a.search.mockClear(); b.search.mockClear()
    await assetSearch({ query: 'moor', kind: 'hdri', from: 'skysrc', offset: 12 }, () => host())
    expect(a.search).not.toHaveBeenCalled()
    expect(b.search).toHaveBeenCalledWith(expect.objectContaining({ kind: 'hdri', offset: 12, limit: 12 }), expect.anything())
  })

  it('marks what the project already holds', async () => {
    on(stony())
    const materials = [{ id: 'm1', name: 'Castle Wall', provenance: { sourceId: 'stone-src', kind: 'material', assetId: 'castle-wall', variant: '1k' } }]
    const res = await assetSearch({ query: 'wall', kind: 'material' }, () => host({ materials }))
    expect(res.text).toContain('castle-wall: castle wall [stone] · CC0 · in project as "Castle Wall"')
  })

  it('says when no source on has the kind', async () => {
    on(stony())
    const res = await assetSearch({ query: 'x', kind: 'prefab' }, () => host())
    expect(res.text).toMatch(/No asset source on in this project has prefabs/)
  })
})

describe('asset_import source', () => {
  const modelResult = { kind: 'model', models: [{ id: 'g1', name: 'Gargoyle' }], materials: [{ id: 'mat1', name: 'Stone' }], reused: false }

  it('imports a model with no review window: the call answers it, and no sign-in is asked for', async () => {
    on(stony())
    const ingest = vi.fn(async () => modelResult)
    const res = await importFromSource(host({ ingest: ingest as any }), () => host(), { source: { from: 'stone library', id: 'gargoyle' }, normalize: 3, merge: true })
    const [payload, options] = ingest.mock.calls[0] as any[]
    expect(payload).toEqual({ sourceId: 'stone-src', kind: 'model', itemId: 'gargoyle', variant: '1k', name: 'gargoyle' })
    expect(options.decision).toEqual({ normalize: true, targetSize: 3, separate: false, merge: true })
    expect(options.prompt).toBe(false)
    expect(options.throwErrors).toBe(true)
    expect(res.text).toContain('model "Gargoyle" (id g1): scene_edit {op:"create", model:"Gargoyle"} places it')
    expect(res.text).toMatch(/Licence: CC Attribution by Maker \(https:\/\/example.com\/gargoyle\)/)
  })

  it('lands a download in its source\'s own folder, whatever folder the call names, and says so', async () => {
    on(stony())
    const ingest = vi.fn(async () => modelResult)
    const res = await importFromSource(host({ ingest: ingest as any }), () => host(), { source: { from: 'stone-src', id: 'gargoyle' }, folder: '/Props' })
    expect((ingest.mock.calls[0] as any[])[1].folder).toBeUndefined()
    expect(res.text).toMatch(/left in Stone Library's own folder, as downloads are/)
    expect(res.text).toMatch(/asset_files \{action:"move"\}/)
    const plain = await importFromSource(host({ ingest: ingest as any }), () => host(), { source: { from: 'stone-src', id: 'gargoyle' } })
    expect(plain.text).not.toMatch(/left in/)
    // Where it was filed, from the explorer's index (none here: Studio's VfsProvider is not mounted).
    expect(plain.text).toMatch(/filed \(the explorer indexes it in a moment\)/)
  })

  it('reports the download\'s progress to the agent\'s server as it moves', async () => {
    on(stony())
    const progress = vi.fn()
    const ingest = vi.fn(async (_payload: unknown, options: any) => {
      options.onProgress({ stage: 'Downloading', loaded: 1048576, total: 4194304 })
      options.onProgress({ stage: 'Importing' })
      return modelResult
    })
    await importFromSource(host({ ingest: ingest as any }), () => host(), { source: { from: 'stone-src', id: 'gargoyle' } }, undefined, progress)
    expect(progress.mock.calls.map(c => c[0])).toEqual([
      { message: 'Downloading: 1.0 MB of 4.0 MB', progress: 1048576, total: 4194304 },
      { message: 'Importing', progress: undefined, total: undefined },
    ])
  })

  it('refuses a model while a review window waits in Studio, unless the project has it already', async () => {
    on(stony())
    const ingest = vi.fn(async () => modelResult)
    const waiting = () => { const h = host({ ingest: ingest as any }); (h.engine as any).pendingModelImport = { files: [] }; return h }
    await expect(importFromSource(waiting(), () => waiting(), { source: { from: 'stone-src', id: 'gargoyle' } }))
      .rejects.toThrow(/waiting for its review in Studio/)
    expect(ingest).not.toHaveBeenCalled()
    // A material needs no model import.
    await importFromSource(waiting(), () => waiting(), { source: { from: 'stone-src', id: 'castle-wall', kind: 'material' } })
    expect(ingest).toHaveBeenCalledOnce()
  })

  it('leaves normalize to the source when the call does not say', async () => {
    on(stony())
    const ingest = vi.fn(async () => modelResult)
    await importFromSource(host({ ingest: ingest as any }), () => host(), { source: { from: 'stone-src', id: 'gargoyle', kind: 'model' } })
    expect((ingest.mock.calls[0] as any[])[1].decision).toEqual({ separate: false, merge: false })
  })

  it('refuses a licence that limits the game unless the user asked', async () => {
    on(stony())
    const ingest = vi.fn(async () => ({ kind: 'material', material: { id: 'm', name: 'Chapel' }, reused: false }))
    await expect(importFromSource(host({ ingest: ingest as any }), () => host(), { source: { from: 'stone-src', id: 'chapel-floor', kind: 'material' } }))
      .rejects.toThrow(/Not for commercial use.*restricted: true only when the user asked/)
    expect(ingest).not.toHaveBeenCalled()
    await importFromSource(host({ ingest: ingest as any }), () => host(), { source: { from: 'stone-src', id: 'chapel-floor', kind: 'material', restricted: true } })
    expect(ingest).toHaveBeenCalledOnce()
  })

  it('refuses a download over the cap, naming the smaller ones', async () => {
    on(stony())
    const ingest = vi.fn()
    await expect(importFromSource(host({ ingest }), () => host(), { source: { from: 'stone-src', id: 'castle-wall', kind: 'material', variant: '8k' } }))
      .rejects.toThrow(/over the agent's 200 MB: pick a smaller variant \(1k \(1.9 MB\), 8k/)
    expect(ingest).not.toHaveBeenCalled()
  })

  it('asks the agent to have the user sign in, rather than opening the sign-in itself', async () => {
    const acct = fakeSource('acct-src', 'Account Source', ['model'], [item('acct-src', 'statue', 'model', CC0)], {
      account: { tokenLabel: 'API token', tokenPageUrl: 'https://example.com/token', verify: async () => ({ name: 'u' }) },
    })
    on(acct)
    const ingest = vi.fn()
    await expect(importFromSource(host({ ingest }), () => host(), { source: { from: 'acct-src', id: 'statue' } }))
      .rejects.toThrow(/need the user's own sign-in.*sign in from Account Source's tab/)
    expect(ingest).not.toHaveBeenCalled()
    expect(currentSignInPrompt()).toBeNull()
  })

  it('reports why a download failed, and stops when the agent cancels', async () => {
    on(stony())
    const failing = vi.fn(async () => { throw new Error('archive damaged') })
    await expect(importFromSource(host({ ingest: failing as any }), () => host(), { source: { from: 'stone-src', id: 'castle-wall', kind: 'material' } }))
      .rejects.toThrow(/castle wall" from Stone Library failed: archive damaged/)

    const ctl = new AbortController()
    const waiting = vi.fn((_p: unknown, o: { signal: AbortSignal }) => new Promise((_r, reject) => {
      o.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
    }))
    const run = importFromSource(host({ ingest: waiting as any }), () => host(), { source: { from: 'stone-src', id: 'castle-wall', kind: 'material' } }, ctl.signal)
    await vi.waitFor(() => expect(waiting).toHaveBeenCalled())
    ctl.abort()
    await expect(run).rejects.toThrow(/cancelled by the agent/)
  })

  it('wants an id, and sky only on an hdri', async () => {
    on(stony())
    await expect(importFromSource(host({ ingest: vi.fn() }), () => host(), { source: { from: 'stone-src', kind: 'material' } }))
      .rejects.toThrow(/asset_search finds ids/)
    await expect(importFromSource(host({ ingest: vi.fn() }), () => host(), { source: { from: 'stone-src', id: 'castle-wall', kind: 'material', sky: true } }))
      .rejects.toThrow(/sky is for an hdri/)
  })
})

describe('withSourceCredentials without a prompt', () => {
  it('rejects with SignInRequiredError and shows no sign-in', async () => {
    const acct = fakeSource('acct-src', 'Account Source', ['model'], [], {
      account: { tokenLabel: 'API token', tokenPageUrl: 'https://example.com/token', verify: async () => ({ name: 'u' }) },
    }).source
    const run = vi.fn()
    await expect(withSourceCredentials(acct, run, undefined, { prompt: false })).rejects.toBeInstanceOf(SignInRequiredError)
    expect(run).not.toHaveBeenCalled()
    expect(currentSignInPrompt()).toBeNull()
  })
})
