import { describe, it, expect, vi } from 'vitest'
import {
  CC0, POLY_HAVEN_ID, authorsOf, categoriesFrom, categoryLabel, factsFor, filterItems, pageUrl, repeatSizeMetres,
  sortItems, thumbnailUrl, toItems,
} from '../src/features/polyHaven/catalog'
import { DEFAULT_POLY_HAVEN_SETTINGS, parsePolyHavenSettings } from '../src/features/polyHaven/settings'
import { PolyHavenApi, type PhAsset } from '../src/features/polyHaven/api'
import { createPolyHavenSource } from '../src/features/polyHaven/source'

// Poly Haven's catalogue as the asset-source browser shows it (features/polyHaven/catalog.ts), the addon's settings,
// and the source's search over an API answered here rather than over the network.

const catalogue: Record<string, PhAsset> = {
  wooden_stool_02: { name: 'Wooden Stool 02', type: 2, categories: ['seating', 'furniture'], tags: ['old', 'wooden'], authors: { 'Kuutti Siitonen': 'All' },
    date_published: 1722556800, download_count: 18748, polycount: 11146, dimensions: [265.2, 183.1, 181.9], img_version: '947892d3' },
  modern_arm_chair_01: { name: 'Modern Arm Chair 01', type: 2, categories: ['seating', 'furniture'], tags: ['chair', 'fabric'], authors: { A: 'Modelling', B: 'Texturing' },
    date_published: 1600000000, download_count: 50000 },
  rock_moss_set_01: { name: 'Rock Moss Set 01', type: 2, categories: ['nature', 'rocks'], tags: ['moss', 'stone', 'Café'],
    date_published: 1700000000, download_count: 3000 },
}

describe('the catalogue', () => {
  const items = toItems(catalogue, 'model')

  it('becomes browser items with Poly Haven thumbnails and pages', () => {
    const stool = items.find(i => i.id === 'wooden_stool_02')!
    expect(stool).toMatchObject({ sourceId: POLY_HAVEN_ID, kind: 'model', name: 'Wooden Stool 02', popularity: 18748, publishedAt: 1722556800000 })
    expect(stool.thumbnailUrl).toBe(thumbnailUrl('wooden_stool_02', { img_version: '947892d3' }))
    expect(stool.thumbnailUrl).toContain('cdn.polyhaven.com/asset_img/thumbs/wooden_stool_02.png?width=256&height=256&format=webp&v=947892d3')
    expect(pageUrl('wooden_stool_02')).toBe('https://polyhaven.com/a/wooden_stool_02')
  })

  it('filters by every word, over name, slug, tags and categories, ignoring case and accents', () => {
    expect(filterItems(items, { text: 'wooden' }).map(i => i.id)).toEqual(['wooden_stool_02'])
    expect(filterItems(items, { text: 'SEATING chair' }).map(i => i.id)).toEqual(['modern_arm_chair_01'])
    expect(filterItems(items, { text: 'cafe' }).map(i => i.id)).toEqual(['rock_moss_set_01'])
    expect(filterItems(items, { text: 'stool_02' })).toHaveLength(0)
    expect(filterItems(items, { text: 'stool 02' }).map(i => i.id)).toEqual(['wooden_stool_02'])
    expect(filterItems(items, { category: 'rocks' }).map(i => i.id)).toEqual(['rock_moss_set_01'])
    expect(filterItems(items, {})).toHaveLength(3)
  })

  it('sorts by downloads, date, name, or Poly Haven\'s own ranking', () => {
    expect(sortItems(items, 'popular').map(i => i.id)).toEqual(['modern_arm_chair_01', 'wooden_stool_02', 'rock_moss_set_01'])
    expect(sortItems(items, 'newest')[0].id).toBe('wooden_stool_02')
    expect(sortItems(items, 'name')[0].id).toBe('modern_arm_chair_01')
    expect(sortItems(items, 'relevance', ['rock_moss_set_01', 'wooden_stool_02']).map(i => i.id))
      .toEqual(['rock_moss_set_01', 'wooden_stool_02', 'modern_arm_chair_01'])
  })

  it('lists categories by size without the total, and names them readably', () => {
    expect(categoriesFrom({ all: 10, props: 4, 'collection: the_shed': 6, empty: 0 }))
      .toEqual([{ id: 'collection: the_shed', label: 'Collection: The Shed', count: 6 }, { id: 'props', label: 'Props', count: 4 }])
    expect(categoryLabel('ground cover')).toBe('Ground Cover')
  })

  it('gives the facts, authors and size a detail pane shows', () => {
    const facts = Object.fromEntries(factsFor(catalogue.wooden_stool_02, 'model').map(f => [f.label, f.value]))
    expect(facts.Size).toBe('0.27 × 0.18 × 0.18 m')
    expect(facts.Polygons).toBe('11,146')
    expect(facts.Published).toBe('2024-08-02')
    expect(authorsOf(catalogue.modern_arm_chair_01)).toEqual([{ name: 'A', role: 'Modelling' }, { name: 'B', role: 'Texturing' }])
    expect(authorsOf(catalogue.wooden_stool_02)).toEqual([{ name: 'Kuutti Siitonen' }])
    expect(repeatSizeMetres({ dimensions: [2000, 1000] })).toEqual([2, 1])
    expect(repeatSizeMetres({})).toBeUndefined()
    expect(CC0).toMatchObject({ id: 'CC0-1.0', attributionRequired: false, commercialUse: true })
  })
})

describe('the addon settings', () => {
  it('keep only what they understand', () => {
    expect(parsePolyHavenSettings(undefined)).toEqual(DEFAULT_POLY_HAVEN_SETTINGS)
    expect(parsePolyHavenSettings({ resolution: { model: '4k', material: 'huge', hdri: 3 }, other: 1 }))
      .toEqual({ resolution: { model: '4k', material: '2k', hdri: '2k' } })
  })
})

describe('the source', () => {
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
  const fetchFn = vi.fn(async (url: string) => {
    if (url.includes('/assets?type=models')) return json(catalogue)
    if (url.includes('/search?')) return json({ results: [{ slug: 'rock_moss_set_01' }, { slug: 'wooden_stool_02' }] })
    if (url.includes('/categories/models')) return json({ all: 3, seating: 2, rocks: 1 })
    return new Response('nope', { status: 404 })
  })

  it('reads the catalogue once and pages, filters and ranks it locally', async () => {
    let settings: unknown = undefined
    const source = createPolyHavenSource({ get settings() { return settings }, saveSettings: next => { settings = next } }, new PolyHavenApi(fetchFn))
    const all = await source.search({ kind: 'model', offset: 0, limit: 2 })
    expect(all.total).toBe(3)
    expect(all.items.map(i => i.id)).toEqual(['modern_arm_chair_01', 'wooden_stool_02'])
    const ranked = await source.search({ kind: 'model', text: 'o' })
    expect(ranked.items[0].id).toBe('rock_moss_set_01')
    expect(fetchFn.mock.calls.filter(([u]) => u.includes('/assets?')).length).toBe(1)
    expect((await source.categories('model')).map(c => c.id)).toEqual(['seating', 'rocks'])
    // No custom header: a cross-origin GET with none needs no CORS preflight.
    for (const [, init] of fetchFn.mock.calls) expect((init as RequestInit | undefined)?.headers).toBeUndefined()

    expect(source.preferredVariant!('model')).toBe('1k')
    source.rememberVariant!('model', '2k')
    expect(source.preferredVariant!('model')).toBe('2k')
    expect(source.credit).toBe('Powered by Poly Haven')
  })
})
