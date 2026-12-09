import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { searchUrl, type SfLicense, type SfModel } from '../src/features/sketchfab/api'
import {
  FILTERS, LICENSES, SORTS, archivesOf, authorsOf, categoriesFrom, factsFor, gltfArchive, itemLicenseOf, licenseOf,
  licenseSlug, pickThumbnail, toItem,
} from '../src/features/sketchfab/catalog'
import { capNote, capSide, pickVariant, variantsFor } from '../src/features/sketchfab/variants'
import { DEFAULT_SKETCHFAB_SETTINGS, parseSketchfabSettings } from '../src/features/sketchfab/settings'
import { licenseLimits, licenseRestricts } from '../src/features/assetSources/licenseText'

// Sketchfab's catalogue as the browser shows it. The fixtures are trimmed answers of the live API (2026-12-08):
// a search with every archive version listed, its last page, a model's details, the licenses and the categories.

const fixture = (name: string) => JSON.parse(readFileSync(join(__dirname, 'fixtures', 'sketchfab', name), 'utf8'))
const search = fixture('search.json') as { results: SfModel[]; next: string | null }
const model = fixture('model.json') as SfModel
const licenses = fixture('licenses.json').results as SfLicense[]
const categories = fixture('categories.json').results

describe("Sketchfab's licenses", () => {
  it('knows every license Sketchfab lists, by slug and by the uid a search names it with', () => {
    expect(licenses.map(l => l.slug).sort()).toEqual(Object.keys(LICENSES).sort())
    for (const l of licenses) {
      expect(licenseSlug({ uri: l.uri })).toBe(l.slug)
      expect(licenseSlug({ label: l.label })).toBe(l.slug)
    }
    // A search result's license: its uid and label only.
    expect(licenseSlug(search.results[0].license)).toBe('by-sa')
    expect(licenseSlug(search.results[1].license)).toBe('by')
  })

  it('maps each to an SPDX id and what it allows', () => {
    const by = licenseOf({ slug: 'by' })
    expect(by).toMatchObject({ id: 'CC-BY-4.0', attributionRequired: true, commercialUse: true, url: 'https://creativecommons.org/licenses/by/4.0/' })
    expect(by.noDerivatives).toBeUndefined()
    expect(licenseOf({ slug: 'by-nc-nd' })).toMatchObject({ id: 'CC-BY-NC-ND-4.0', commercialUse: false, noDerivatives: true })
    expect(licenseOf({ slug: 'by-nc-sa' })).toMatchObject({ commercialUse: false, shareAlike: true })
    expect(licenseOf({ slug: 'cc0' })).toMatchObject({ id: 'CC0-1.0', attributionRequired: false, commercialUse: true })
    expect(licenseOf({ slug: 'ed' })).toMatchObject({ editorialOnly: true, commercialUse: false })
    expect(licenseOf({ slug: 'free-st' }).id).toBe('LicenseRef-Sketchfab-Free-Standard')
  })

  it("takes the label and requirements Sketchfab gives, and a model's own", () => {
    const full = licenseOf(model.license)
    expect(full.name).toBe('CC Attribution')
    expect(full.fullName).toBe('Creative Commons Attribution 4.0')
    expect(full.requirements).toBe('Author must be credited. Commercial use is allowed.')
    const live = licenseOf({ uid: '34b725081a6a4184957efaec2cb84ed3' }, licenses)
    expect(live.requirements).toMatch(/No commercial use/)
  })

  it('reads a license it does not know as asking credit and allowing nothing else', () => {
    const odd = licenseOf({ uid: 'ffffffffffffffffffffffffffffffff', label: 'Something new' })
    expect(odd).toMatchObject({ id: 'LicenseRef-Sketchfab-Unknown', name: 'Something new', attributionRequired: true, commercialUse: false })
    expect(itemLicenseOf(null)).toBeUndefined()
  })

  it('says what each asks, and which limit a game', () => {
    expect(licenseLimits(licenseOf({ slug: 'by-nd' }))).toEqual([
      'Credit the authors where you use it.', 'Commercial use allowed.', 'A changed version may not be shared.',
    ])
    expect(licenseRestricts(licenseOf({ slug: 'by' }))).toBe(false)
    expect(licenseRestricts(licenseOf({ slug: 'by-sa' }))).toBe(false)
    expect(licenseRestricts(licenseOf({ slug: 'by-nc' }))).toBe(true)
    expect(licenseRestricts(licenseOf({ slug: 'by-nd' }))).toBe(true)
    expect(licenseRestricts(licenseOf({ slug: 'ed' }))).toBe(true)
  })
})

describe('a search result as a card', () => {
  it('names, license, author, thumbnail and tags', () => {
    const item = toItem(search.results[1])
    expect(item).toMatchObject({
      sourceId: 'sketchfab', id: 'f49ef941f78b47d4b401a4191d0d7fdc', kind: 'model', name: 'Wooden Chair - 9MB',
      author: 'Mehdi Shahsavan', license: { id: 'CC-BY-4.0', commercialUse: true },
    })
    expect(item.thumbnailUrl).toMatch(/^https:\/\/media\.sketchfab\.com\//)
    expect(item.popularity).toBe(search.results[1].likeCount)
    expect(item.publishedAt).toBeGreaterThan(0)
  })

  it('picks the smallest thumbnail at least as wide as asked, else the widest', () => {
    const images = [{ url: 'a', width: 64, height: 36 }, { url: 'b', width: 256, height: 144 }, { url: 'c', width: 720, height: 405 }]
    expect(pickThumbnail(images, 200)).toBe('b')
    expect(pickThumbnail(images, 300)).toBe('c')
    expect(pickThumbnail(images, 4000)).toBe('c')
    expect(pickThumbnail([], 200)).toBe('')
  })

  it("credits the author by name and username, with their page", () => {
    expect(authorsOf(model.user)).toEqual([{ name: 'Mehdi Shahsavan (ahmagh2e)', url: 'https://sketchfab.com/ahmagh2e' }])
    expect(authorsOf({ username: 'solo' })).toEqual([{ name: 'solo' }])
    expect(authorsOf(undefined)).toEqual([])
  })

  it('lists the categories by name', () => {
    const list = categoriesFrom(categories)
    expect(list).toHaveLength(18)
    expect(list[0]).toEqual({ id: 'animals-pets', label: 'Animals & Pets' })
  })
})

describe('the details', () => {
  it('reads the glTF download a search listed, of the versions it listed', () => {
    const archives = search.results[0].archives
    expect(archivesOf(archives, 'glb')).toHaveLength(2)
    expect(gltfArchive(archives)).toMatchObject({ type: 'gltf', textureMaxResolution: 4096 })
    expect(gltfArchive(undefined)).toBeUndefined()
  })

  it('lists the facts that matter for a game', () => {
    const facts = Object.fromEntries(factsFor({ ...search.results[1], ...model }, gltfArchive(search.results[1].archives)).map(f => [f.label, f.value]))
    expect(facts.Triangles).toBe('73,302')
    expect(facts.Textures).toBe('2 (largest 2048 px)')
    expect(facts.Download).toBe('8.4 MB')
    expect(facts.Published).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })
})

describe('the texture sizes to download', () => {
  it('offers the original, and every cap below its largest texture', () => {
    const four = variantsFor({ size: 111873643, textureMaxResolution: 4096 })
    expect(four.map(v => v.id)).toEqual(['original', '2k', '1k'])
    expect(four[0]).toMatchObject({ label: 'Original textures (4K)', bytes: 111873643 })
    expect(variantsFor({ textureMaxResolution: 8192 }).map(v => v.id)).toEqual(['original', '4k', '2k', '1k'])
    expect(variantsFor({ textureMaxResolution: 1024 }).map(v => v.id)).toEqual(['original'])
    // No textures at all: nothing to cap.
    expect(variantsFor({ textureMaxResolution: 0 }).map(v => v.id)).toEqual(['original'])
    // Not seen in a search: every cap.
    expect(variantsFor(undefined).map(v => v.id)).toEqual(['original', '4k', '2k', '1k'])
  })

  it("starts on the project's size where offered, else the original (the textures are within it already)", () => {
    const variants = variantsFor({ textureMaxResolution: 2048 })
    expect(pickVariant(variants, '1k')).toBe('1k')
    expect(pickVariant(variants, '2k')).toBe('original')
    expect(pickVariant(variants, 'original')).toBe('original')
  })

  it('caps at the size it names, and notes it for the credits', () => {
    expect(capSide('2k')).toBe(2048)
    expect(capSide('original')).toBeUndefined()
    expect(capNote('2k', 3)).toBe('Textures reduced to at most 2K by Cleo Studio')
    expect(capNote('2k', 0)).toBeUndefined()
    expect(capNote('original', 3)).toBeUndefined()
  })

  it('keeps the size picked in the project, refusing anything else', () => {
    expect(parseSketchfabSettings(undefined)).toEqual(DEFAULT_SKETCHFAB_SETTINGS)
    expect(parseSketchfabSettings({ textures: '1k' })).toEqual({ textures: '1k' })
    expect(parseSketchfabSettings({ textures: 'original' })).toEqual({ textures: 'original' })
    expect(parseSketchfabSettings({ textures: '16k', token: 'x' })).toEqual(DEFAULT_SKETCHFAB_SETTINGS)
  })
})

describe('the search', () => {
  it('asks for downloadable models with every archive version', () => {
    const url = new URL(searchUrl({ q: ' chair ', category: 'furniture-home', license: 'cc0', sortBy: '-likeCount', maxFaceCount: 50000, animated: false, cursor: 24, count: 24 }))
    expect(url.origin + url.pathname).toBe('https://api.sketchfab.com/v3/search')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      type: 'models', downloadable: 'true', archives_flavours: 'true', q: 'chair', categories: 'furniture-home', license: 'cc0',
      sort_by: '-likeCount', max_face_count: '50000', animated: 'false', count: '24', cursor: '24',
    })
    // Sketchfab gives 24 at most; no cursor for the first page.
    const first = new URL(searchUrl({ cursor: 0, count: 100 }))
    expect(first.searchParams.get('count')).toBe('24')
    expect(first.searchParams.has('cursor')).toBe(false)
    expect(first.searchParams.has('q')).toBe(false)
  })

  it('offers its sorts and filters', () => {
    expect(SORTS.map(s => s.id)).toEqual(['popular', 'viewed', 'newest', 'relevance'])
    expect(FILTERS.map(f => f.id)).toEqual(['license', 'faces', 'animated'])
    expect(FILTERS[0].options.map(o => o.id)).toHaveLength(10)
  })
})
