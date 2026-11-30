import type { AssetAuthor, AssetLicense, SourceAssetKind, SourceCategory, SourceFact, SourceItem, SourceSort } from '../assetSources/types'
import { POLY_HAVEN_SITE, type PhAsset, type PhType } from './api'

// Poly Haven's catalogue as the asset-source browser shows it: items, the search filter, sorting, categories and
// the detail pane's facts. Pure, over what api.ts read.

export const POLY_HAVEN_ID = 'poly-haven'
export const POLY_HAVEN_NAME = 'Poly Haven'

/** Every Poly Haven asset is CC0: no attribution required (though appreciated), any use, commercial included. */
export const CC0: AssetLicense = {
  id: 'CC0-1.0',
  name: 'CC0 1.0 Universal',
  url: 'https://polyhaven.com/license',
  attributionRequired: false,
  commercialUse: true,
}

export const PH_TYPE: Record<SourceAssetKind, PhType> = { model: 'models', material: 'textures', hdri: 'hdris' }

/** An asset's page on polyhaven.com. */
export function pageUrl(slug: string): string {
  return `${POLY_HAVEN_SITE}/a/${encodeURIComponent(slug)}`
}

/** A square thumbnail of `size` pixels, as Poly Haven's CDN serves one. */
export function thumbnailUrl(slug: string, asset: Pick<PhAsset, 'img_version'>, size = 256): string {
  const v = asset.img_version ? `&v=${encodeURIComponent(asset.img_version)}` : ''
  return `https://cdn.polyhaven.com/asset_img/thumbs/${encodeURIComponent(slug)}.png?width=${size}&height=${size}&format=webp${v}`
}

/** The larger render shown in the detail pane. */
export function previewUrl(slug: string, asset: Pick<PhAsset, 'img_version'>): string {
  return thumbnailUrl(slug, asset, 512)
}

export function authorsOf(asset: Pick<PhAsset, 'authors'>): AssetAuthor[] {
  return Object.entries(asset.authors ?? {}).map(([name, role]) => (role && role !== 'All' ? { name, role } : { name }))
}

/** The catalogue as browser items, in the order Poly Haven listed them. */
export function toItems(raw: Record<string, PhAsset>, kind: SourceAssetKind): SourceItem[] {
  return Object.entries(raw).map(([slug, a]) => ({
    sourceId: POLY_HAVEN_ID,
    id: slug,
    kind,
    name: a.name || slug,
    thumbnailUrl: thumbnailUrl(slug, a),
    categories: a.categories ?? [],
    tags: a.tags ?? [],
    popularity: a.download_count,
    publishedAt: a.date_published ? a.date_published * 1000 : undefined,
  }))
}

/**
 * The items matching `text` (every word must appear in the name, the slug, a tag or a category) and `category`.
 * Case and accents are ignored.
 */
export function filterItems(items: readonly SourceItem[], { text, category }: { text?: string; category?: string }): SourceItem[] {
  const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  const words = fold(text ?? '').split(/[\s,]+/).filter(Boolean)
  return items.filter(item => {
    if (category && !item.categories.includes(category)) return false
    if (!words.length) return true
    const hay = fold([item.name, item.id.replace(/_/g, ' '), ...item.tags, ...item.categories].join(' '))
    return words.every(w => hay.includes(w))
  })
}

/**
 * `items` in `sort` order. `relevance` follows `ranked` (Poly Haven's own search order) where it has an item, then
 * the most popular; every other order ignores it.
 */
export function sortItems(items: readonly SourceItem[], sort: SourceSort = 'popular', ranked?: readonly string[]): SourceItem[] {
  const popular = (a: SourceItem, b: SourceItem) => (b.popularity ?? 0) - (a.popularity ?? 0) || a.name.localeCompare(b.name)
  const out = [...items]
  switch (sort) {
    case 'name': return out.sort((a, b) => a.name.localeCompare(b.name))
    case 'newest': return out.sort((a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0) || popular(a, b))
    case 'relevance': {
      if (!ranked?.length) return out.sort(popular)
      const rank = new Map(ranked.map((slug, i) => [slug, i]))
      return out.sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity) || popular(a, b))
    }
    default: return out.sort(popular)
  }
}

/** 'collection: the_shed' -> 'Collection: The Shed'; 'ground cover' -> 'Ground Cover'. */
export function categoryLabel(name: string): string {
  return name.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
}

/** /categories' counts as a category list, most populated first, without its `all` total. */
export function categoriesFrom(counts: Record<string, number>): SourceCategory[] {
  return Object.entries(counts)
    .filter(([name, n]) => name !== 'all' && n > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name, count]) => ({ id: name, label: categoryLabel(name), count }))
}

const metres = (mm: number) => {
  const m = mm / 1000
  return m >= 10 ? m.toFixed(0) : m >= 1 ? m.toFixed(1) : m.toFixed(2)
}

/** The detail pane's facts about an asset. */
export function factsFor(asset: PhAsset, kind: SourceAssetKind): SourceFact[] {
  const facts: SourceFact[] = []
  const dims = (asset.dimensions ?? []).filter(n => typeof n === 'number' && n > 0)
  if (kind === 'model' && dims.length >= 3) facts.push({ label: 'Size', value: `${dims.slice(0, 3).map(metres).join(' × ')} m` })
  if (kind === 'material' && dims.length >= 2) facts.push({ label: 'Covers', value: `${dims.slice(0, 2).map(metres).join(' × ')} m` })
  if (kind === 'model' && asset.polycount) facts.push({ label: 'Polygons', value: asset.polycount.toLocaleString('en-US') })
  if (kind === 'hdri' && asset.evs_cap) facts.push({ label: 'Range', value: `${asset.evs_cap} EV` })
  if (kind === 'hdri' && asset.whitebalance) facts.push({ label: 'White balance', value: `${asset.whitebalance} K` })
  const res = asset.max_resolution
  if (res?.length === 2) facts.push({ label: 'Largest', value: `${res[0]} × ${res[1]} px` })
  if (asset.date_published) facts.push({ label: 'Published', value: new Date(asset.date_published * 1000).toISOString().slice(0, 10) })
  if (asset.download_count) facts.push({ label: 'Downloads', value: asset.download_count.toLocaleString('en-US') })
  return facts
}

/** A repeat's real-world size in metres, from a texture's `dimensions` (mm), when Poly Haven gives one. */
export function repeatSizeMetres(asset: Pick<PhAsset, 'dimensions'>): [number, number] | undefined {
  const [x, y] = asset.dimensions ?? []
  return typeof x === 'number' && x > 0 && typeof y === 'number' && y > 0 ? [x / 1000, y / 1000] : undefined
}
