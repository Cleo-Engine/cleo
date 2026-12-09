import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import type { AcgAsset, AcgCategory } from '../src/addons/ambientCg/api'
import {
  categoriesFrom, categoryOf, factsFor, pageUrl, repeatSizeMetres, sortParam, tagsOf, techniqueLabel, thumbnailOf, toItem,
} from '../src/addons/ambientCg/catalog'
import { imagesNamedBy, mtlForStudio } from '../src/addons/ambientCg/mtl'
import { parseAmbientCgSettings } from '../src/addons/ambientCg/settings'
import { DEFAULT_VARIANT, downloadsOf, parseVariant, pickVariant, variantsFor } from '../src/addons/ambientCg/variants'
import { readMtl } from 'cleo/graphics/utils/mtlReader'

// ambientCG's answers as the browser shows them, against answers captured from its API v3 (2026-12-09, trimmed):
// grid items, categories, orders, facts, variants and the project's remembered choice, and a model's .mtl made to
// say what Studio reads.

const fixture = (name: string) => JSON.parse(readFileSync(join(__dirname, 'fixtures', 'ambientcg', name), 'utf8'))
const materials = fixture('materials.json').assets as AcgAsset[]
const hdris = fixture('hdris.json').assets as AcgAsset[]
const models = fixture('models.json').assets as AcgAsset[]
const bricks = fixture('bricks076c.json').assets[0] as AcgAsset
const categories = fixture('categories.json') as AcgCategory[]
const facade = materials.find(a => a.id === 'Facade021A')!
const apple = models.find(a => a.id === '3DApple002')!
const night = hdris.find(a => a.id === 'NightEnvironmentHDRI011')!

describe('grid items', () => {
  it('reads an asset as a card', () => {
    const item = toItem(facade, 'material')
    expect(item).toMatchObject({ sourceId: 'ambientcg', id: 'Facade021A', kind: 'material', name: 'Facade 021 A', categories: ['Facade'] })
    expect(item.thumbnailUrl).toBe('https://acg-media.struffelproductions.com/file/ambientCG-Web/media/thumbnail/256-PNG/Facade021A.png')
    expect(item.popularity).toBe(facade.downloadStatistics!.total)
    expect(item.publishedAt).toBe(Date.UTC(2026, 11, 7))
  })

  it('takes the category from the id, as ambientCG names both', () => {
    expect(categoryOf('Bricks076C')).toBe('Bricks')
    expect(categoryOf('3DApple002')).toBe('3DApple')
    expect(categoryOf('NightEnvironmentHDRI011')).toBe('NightEnvironmentHDRI')
    expect(categoryOf('EveningSkyHDRI049B')).toBe('EveningSkyHDRI')
    expect(categoryOf('NoNumber')).toBeUndefined()
    // Every sample's category is one /categories lists.
    for (const a of [...materials, ...hdris, ...models, bricks]) expect(categories.some(c => c.id === categoryOf(a.id))).toBe(true)
  })

  it('leaves out the tags ambientCG makes of the id', () => {
    expect(tagsOf(facade)).toEqual(['facade', 'glass', 'modern', 'skyscraper', 'stone'])
    expect(tagsOf({ id: 'X', tags: undefined })).toEqual([])
  })

  it('picks the smallest render at least the size asked, else the largest', () => {
    const thumbnails = { '128-PNG': 'https://a/128', '512-JPG': 'https://a/512j', '512-PNG': 'https://a/512', '1024-PNG': 'https://a/1024' }
    expect(thumbnailOf({ thumbnails }, 256)).toBe('https://a/512')
    expect(thumbnailOf({ thumbnails }, 4096)).toBe('https://a/1024')
    expect(thumbnailOf({ thumbnails: { '256-PNG': 'http://insecure/256' } }, 256)).toBe('')
    expect(thumbnailOf({}, 256)).toBe('')
  })

  it('links each asset to its page', () => {
    expect(pageUrl('Bricks076C')).toBe('https://ambientcg.com/a/Bricks076C')
  })
})

describe('categories and orders', () => {
  it('lists the categories of one kind, most populated first', () => {
    const mats = categoriesFrom(categories, 'material')
    expect(mats[0]).toEqual({ id: 'Tiles', label: 'Tiles', count: 164 })
    expect(mats.find(c => c.id === 'PavingStones')?.label).toBe('Paving Stones')
    expect(mats).toHaveLength(categories.filter(c => c.type === 'material').length)
    expect(categoriesFrom(categories, 'hdri').map(c => c.id)).toContain('DaySkyHDRI')
    // A model is a '3d-model' to ambientCG.
    expect(categoriesFrom(categories, 'model').map(c => c.id)).toContain('3DBread')
    expect(categoriesFrom(categories, 'model').every(c => c.id.startsWith('3D'))).toBe(true)
  })

  it("sorts by ambientCG's own names", () => {
    expect(sortParam('popular')).toBe('popular')
    expect(sortParam('downloads')).toBe('downloads')
    expect(sortParam('newest')).toBe('latest')
    expect(sortParam('name')).toBe('alphabet')
    // It has no relevance order: a search keeps its own.
    expect(sortParam('relevance')).toBe('popular')
    expect(sortParam(undefined)).toBe('popular')
  })
})

describe('facts', () => {
  it("gives a material's real size, from centimetres", () => {
    expect(repeatSizeMetres(bricks)).toEqual([2, 2])
    expect(repeatSizeMetres(facade)).toBeUndefined()
    expect(factsFor(bricks, 'material')).toContainEqual({ label: 'Covers', value: '2 × 2 m' })
  })

  it('names the maps, how it was made and when', () => {
    const facts = factsFor(facade, 'material')
    expect(facts.find(f => f.label === 'Maps')?.value).toBe('Colour, Displacement, Normal, Roughness, Emission, Occlusion, Metalness')
    expect(facts).toContainEqual({ label: 'Made by', value: 'Fully procedural' })
    expect(facts).toContainEqual({ label: 'Released', value: '2026-12-07' })
    expect(facts.some(f => f.label === 'Covers')).toBe(false)
    expect(techniqueLabel('hdri-bracketed-panorama')).toBe('Bracketed panorama')
    expect(techniqueLabel('model-photogrammetry')).toBe('Photogrammetry')
  })
})

describe('variants', () => {
  it("offers a material's resolutions and formats, JPG first at each", () => {
    const v = variantsFor('material', facade.downloads)
    expect(v.map(x => x.id)).toEqual(['1K-JPG', '1K-PNG', '2K-JPG', '2K-PNG', '4K-JPG', '4K-PNG', '8K-JPG', '8K-PNG'])
    expect(v[2]).toEqual({ id: '2K-JPG', label: '2K · JPG', bytes: 14113149 })
  })

  it('stops an HDRI at 8K', () => {
    expect(variantsFor('hdri', night.downloads).map(x => x.id)).toEqual(['1K', '2K', '4K', '8K'])
    expect(downloadsOf('hdri', night.downloads).has('16K')).toBe(false)
  })

  it("offers a model's detail levels, then resolutions and formats", () => {
    const v = variantsFor('model', apple.downloads)
    expect(v).toHaveLength(18)
    expect(v[0]).toMatchObject({ id: 'LQ-1K-JPG', label: 'Low detail · 1K · JPG' })
    expect(v.findIndex(x => x.id === 'SQ-1K-JPG')).toBe(6)
    expect(v[17].id).toBe('HQ-4K-PNG')
  })

  it('reads only the ids of its kind', () => {
    expect(parseVariant('material', '2K-JPG')).toMatchObject({ k: 2, format: 'JPG' })
    expect(parseVariant('material', '2K')).toBeNull()
    expect(parseVariant('hdri', '16K')).toMatchObject({ k: 16 })
    expect(parseVariant('model', 'SQ-2K-PNG')).toMatchObject({ k: 2, format: 'PNG', quality: 'SQ' })
    expect(parseVariant('model', '2K-PNG')).toBeNull()
  })

  it('falls back to the nearest variant offered', () => {
    expect(pickVariant('material', ['1K-JPG', '4K-JPG', '2K-PNG'], '2K-JPG')).toBe('1K-JPG')
    expect(pickVariant('material', ['1K-PNG', '2K-PNG'], '2K-JPG')).toBe('2K-PNG')
    expect(pickVariant('hdri', ['1K', '2K', '4K', '8K'], '16K')).toBe('8K')
    expect(pickVariant('model', ['LQ-1K-JPG', 'HQ-1K-JPG', 'SQ-4K-JPG'], 'SQ-1K-JPG')).toBe('SQ-4K-JPG')
    expect(pickVariant('model', [], 'SQ-1K-JPG')).toBeUndefined()
    // Something unreadable stands for the kind's default.
    expect(pickVariant('material', ['1K-JPG', '2K-JPG'], 'nonsense')).toBe('2K-JPG')
  })

  it("keeps the project's choice only when it is one", () => {
    expect(parseAmbientCgSettings(undefined)).toEqual({ variant: DEFAULT_VARIANT })
    expect(parseAmbientCgSettings({ variant: { material: '4K-PNG', hdri: '4K-JPG', model: 'HQ-2K-JPG' } }))
      .toEqual({ variant: { material: '4K-PNG', hdri: DEFAULT_VARIANT.hdri, model: 'HQ-2K-JPG' } })
  })
})

describe("a model's .mtl", () => {
  // 3DApple002_LQ-1K-JPG.mtl as ambientCG ships it.
  const APPLE_MTL = [
    'newmtl 3DApple002_LQ-1K-JPG', 'Ns 50', 'Ka 1 1 1', 'Kd 1 1 1', 'Ks 0.1 0.1 0.1', 'Ke 0 0 0', 'Ni 1.45', 'd 1.000000', 'illum 2',
    'map_Kd 3DApple002_LQ-1K-JPG_Color.jpg', 'map_bump -bm 1 3DApple002_LQ-1K-JPG_NormalGL.jpg', 'map_Ns 3DApple002_LQ-1K-JPG_Roughness.jpg', '',
  ].join('\n')

  it('says its roughness map where Studio reads one', () => {
    const before = readMtl(APPLE_MTL).materials[0]
    expect(before.maps.Pr).toBeUndefined()
    const after = readMtl(mtlForStudio(APPLE_MTL)).materials[0]
    expect(after.maps).toMatchObject({
      Kd: '3DApple002_LQ-1K-JPG_Color.jpg', bump: '3DApple002_LQ-1K-JPG_NormalGL.jpg', Pr: '3DApple002_LQ-1K-JPG_Roughness.jpg',
    })
    // The map carries the roughness: its factor is 1, not the one Ns 50 would make.
    expect(after.Pr).toBe(1)
  })

  it('leaves a map_Ns that is not a roughness map, and a material with its own map_Pr', () => {
    const gloss = 'newmtl a\nmap_Ns gloss.png\n'
    expect(mtlForStudio(gloss)).toBe(gloss)
    const both = 'newmtl a\nmap_Pr r.png\nmap_Ns a_Roughness.png\n'
    expect(mtlForStudio(both)).toBe(both)
    // Per material.
    const two = mtlForStudio('newmtl a\nmap_Ns a_Roughness.png\nnewmtl b\nPr 0.3\nmap_Ns b_Roughness.png')
    expect(readMtl(two).materials.map(m => [m.Pr, m.maps.Pr])).toEqual([[1, 'a_Roughness.png'], [0.3, 'b_Roughness.png']])
  })

  it('names the images it uses', () => {
    expect([...imagesNamedBy(mtlForStudio(APPLE_MTL))].sort()).toEqual([
      '3dapple002_lq-1k-jpg_color.jpg', '3dapple002_lq-1k-jpg_normalgl.jpg', '3dapple002_lq-1k-jpg_roughness.jpg',
    ])
  })
})
