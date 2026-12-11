import { describe, it, expect, vi } from 'vitest'
import { createCleoPrefabsSource } from '../src/addons/cleoPrefabs/source'
import { categoriesOf, filterRows, parsePrefabIndex, sortRows, type PrefabRow } from '../src/addons/cleoPrefabs/catalog'
import { resolveCatalogBase } from '../src/features/prefabs/catalogBase'
import { sha256Hex } from '../src/features/prefabs/packFile'
import { parseSourcePayload } from '../src/features/assetSources/dragPayload'

// The Cleo Prefabs addon's source: the catalogue it reads (index.json from tools/prefabs/pack.ts), how it searches
// it, what the detail pane gets, and a download checked against the catalogue's checksum and kept for next time.

const CC0 = { id: 'CC0-1.0', name: 'CC0 1.0 Universal', url: 'https://creativecommons.org/publicdomain/zero/1.0/', attributionRequired: false, commercialUse: true }

const row = (over: Partial<PrefabRow>): PrefabRow => ({
  id: 'cleo.first-person', name: 'First Person', summary: 'Walk a level in first person.', category: 'player',
  tags: ['first person', 'explore'], version: '1.0.0', author: { name: 'Cleo' }, license: CC0,
  zip: 'first-person-1.0.0-abcdef01.cleoprefab', sha256: 'a'.repeat(64), bytes: 4, thumbnail: 'first-person-11111111.png', order: 1,
  requires: [{ id: 'cleo.gameplay-core', name: '', range: '^1.0.0' }],
  entries: [{ key: 'k-player', label: 'FP Player', placement: 'spawn', primary: true }],
  controls: [{ action: 'Jump', keys: 'Space, A', does: 'Jump' }], scripts: [{ name: 'Interactor', path: '/Prefabs/x', lines: 40 }],
  credits: [], docsPage: 'prefabs/first-person', publishedAt: 2,
  ...over,
})

const core = row({ id: 'cleo.gameplay-core', name: 'Gameplay Core', category: 'kit', tags: ['interact', 'health'], order: 10, requires: [], zip: 'core.cleoprefab' })
const tps = row({ id: 'cleo.third-person-shooter', name: 'Third Person Shooter', tags: ['shooter'], order: 4, publishedAt: 9 })

describe('the Cleo Prefabs catalogue', () => {
  it('reads only whole rows of an index it knows', () => {
    expect(parsePrefabIndex({ version: 2, prefabs: [row({})] })).toEqual([])
    const rows = parsePrefabIndex({ version: 1, prefabs: [row({}), { id: 'broken' }, row({ category: 'nope' as any })] })
    expect(rows.map(r => r.id)).toEqual(['cleo.first-person'])
  })

  it('searches every word, narrows by category, counts the categories', () => {
    const rows = [row({}), core, tps]
    expect(filterRows(rows, 'first explore').map(r => r.id)).toEqual(['cleo.first-person'])
    expect(filterRows(rows, '', 'kit').map(r => r.id)).toEqual(['cleo.gameplay-core'])
    expect(categoriesOf(rows)).toEqual([{ id: 'player', label: 'Players', count: 2 }, { id: 'kit', label: 'Kits', count: 1 }])
    expect(sortRows(rows, 'popular').map(r => r.order)).toEqual([1, 4, 10])
    expect(sortRows(rows, 'newest')[0].id).toBe('cleo.third-person-shooter')
  })

  it('reads its catalogue where the build puts it', () => {
    expect(resolveCatalogBase('prefabs', { dev: true, desktop: false, url: 'https://w.example' })).toBe('prefabs/')
    expect(resolveCatalogBase('prefabs', { dev: false, desktop: false, url: 'https://w.example' })).toBe('https://w.example/prefabs/')
  })
})

describe('the Cleo Prefabs source', () => {
  async function source(packBytes = new Uint8Array([1, 2, 3, 4])) {
    const sha = await sha256Hex(packBytes)
    const index = { version: 1, prefabs: [row({ sha256: sha }), { ...core, sha256: sha }] }
    const fetch = vi.fn(async (url: string) => url.endsWith('index.json')
      ? new Response(JSON.stringify(index), { headers: { 'content-type': 'application/json' } })
      : new Response(packBytes, { headers: { 'content-type': 'application/zip', 'content-length': String(packBytes.length) } }))
    const kept = new Map<string, ArrayBuffer>()
    const cache = { get: vi.fn(async (s: string) => kept.get(s) ?? null), put: vi.fn(async (s: string, b: ArrayBuffer) => { kept.set(s, b) }) }
    return { src: createCleoPrefabsSource({ base: 'https://cat/', fetch, cache }), fetch, cache, sha }
  }

  it('reads its catalogue once a session, or each time it lists it when the catalogue is a dev server\'s own', async () => {
    const indexReads = (f: ReturnType<typeof vi.fn>) => f.mock.calls.filter(c => String(c[0]).endsWith('index.json')).length
    const { fetch } = await source()
    const once = createCleoPrefabsSource({ base: 'https://cat/', fetch, cache: { get: async () => null, put: async () => {} } })
    await once.search({ kind: 'prefab', text: '' }); await once.search({ kind: 'prefab', text: 'first' }); await once.details('prefab', 'cleo.first-person')
    expect(indexReads(fetch)).toBe(1)
    fetch.mockClear()
    const live = createCleoPrefabsSource({ base: 'https://cat/', fetch, cache: { get: async () => null, put: async () => {} }, live: true })
    await live.search({ kind: 'prefab', text: '' }); await live.search({ kind: 'prefab', text: 'first' })
    // A listing reads it again (a repack lands while Studio runs); the details of what was listed do not.
    expect(indexReads(fetch)).toBe(2)
    await live.details('prefab', 'cleo.first-person')
    expect(indexReads(fetch)).toBe(2)
  })

  it('lists and details prefabs, naming the kits they build on', async () => {
    const { src } = await source()
    const page = await src.search({ kind: 'prefab', text: '' })
    expect(page.items.map(i => [i.id, i.version])).toEqual([['cleo.first-person', '1.0.0'], ['cleo.gameplay-core', '1.0.0']])
    expect(page.items[0].thumbnailUrl).toBe('https://cat/first-person-11111111.png')
    const d = await src.details('prefab', 'cleo.first-person')
    expect(d.prefab?.official).toBe(true)
    expect(d.prefab?.requires).toEqual([{ id: 'cleo.gameplay-core', name: 'Gameplay Core', range: '^1.0.0' }])
    expect(d.prefab?.docsPage).toBe('prefabs/first-person')
    expect(d.defaultVariant).toBe('1.0.0')
  })

  it('downloads a pack once, checks it, and keeps it', async () => {
    const { src, fetch, cache, sha } = await source()
    const progress = vi.fn()
    const got = await src.download({ kind: 'prefab', itemId: 'cleo.first-person', variant: 'latest' }, progress, new AbortController().signal)
    expect(got.kind).toBe('prefab')
    expect(cache.put).toHaveBeenCalledWith(sha, expect.any(ArrayBuffer))
    const calls = fetch.mock.calls.length
    await src.download({ kind: 'prefab', itemId: 'cleo.first-person', variant: '1.0.0' }, progress, new AbortController().signal)
    expect(fetch.mock.calls.length).toBe(calls)
    await expect(src.download({ kind: 'prefab', itemId: 'cleo.first-person', variant: '0.9.0' }, progress, new AbortController().signal))
      .rejects.toThrow(/no longer offered/)
  })

  it('refuses a download whose checksum does not match', async () => {
    const { src } = await source()
    const bad = createCleoPrefabsSource({
      base: 'https://cat/', cache: { get: async () => null, put: async () => {} },
      fetch: async (url: string) => url.endsWith('index.json')
        ? new Response(JSON.stringify({ version: 1, prefabs: [row({ sha256: 'f'.repeat(64) })] }))
        : new Response(new Uint8Array([9, 9, 9, 9])),
    })
    await expect(bad.download({ kind: 'prefab', itemId: 'cleo.first-person', variant: 'latest' }, () => {}, new AbortController().signal))
      .rejects.toThrow(/checksum/)
    expect(src).toBeTruthy()
  })
})

describe('a prefab drag', () => {
  it('may name the template to place, and only for a prefab', () => {
    const p = { sourceId: 'cleo-prefabs', kind: 'prefab', itemId: 'cleo.fps', variant: 'latest', name: 'FPS: Target', entry: 'k-target' }
    expect(parseSourcePayload(JSON.stringify(p))?.entry).toBe('k-target')
    expect(parseSourcePayload(JSON.stringify({ ...p, kind: 'model' }))).toBeNull()
  })
})
