import type {
  AssetAuthor, AssetLicense, SourceAssetKind, SourceCategory, SourceFact, SourceItem, SourceOption, SourceSort,
} from '../api'
import { AMBIENTCG_SITE, type AcgAsset, type AcgCategory, type AcgSort, type AcgType } from './api'

// ambientCG's answers as the browser shows them: grid items, categories, orders, the detail pane's facts, and the
// license every asset shares.

export const AMBIENTCG_ID = 'ambientcg'
/** How ambientCG spells itself (docs.ambientcg.com/brand). */
export const AMBIENTCG_NAME = 'ambientCG'
/** The credit ambientCG suggests (it asks for none: everything is CC0). */
export const AMBIENTCG_CREDIT = 'Created using resources from ambientCG'

/** Every ambientCG asset is CC0: no attribution required (though appreciated), any use, commercial included. */
export const CC0: AssetLicense = {
  id: 'CC0-1.0',
  name: 'CC0 1.0 Universal',
  url: 'https://docs.ambientcg.com/license/',
  attributionRequired: false,
  commercialUse: true,
}

export const AUTHORS: readonly AssetAuthor[] = [{ name: AMBIENTCG_NAME }]

export const ACG_TYPE: Record<SourceAssetKind, AcgType> = { material: 'material', hdri: 'hdri', model: '3d-model' }

/** The orders ambientCG sorts by, its own first. It has no relevance order: a search keeps its popular one. */
export const SORTS: readonly SourceOption<SourceSort>[] = [
  { id: 'popular', label: 'Popular', title: "ambientCG's own order" },
  { id: 'downloads', label: 'Most downloaded' },
  { id: 'newest', label: 'Newest' },
  { id: 'name', label: 'Name' },
]

const SORT_PARAM: Partial<Record<SourceSort, AcgSort>> = { popular: 'popular', downloads: 'downloads', newest: 'latest', name: 'alphabet' }

/** The API's `sort` for a browser order; anything it does not offer is its own (popular). */
export function sortParam(sort: SourceSort | undefined): AcgSort {
  return (sort && SORT_PARAM[sort]) || 'popular'
}

/** An asset's page on ambientcg.com. */
export function pageUrl(id: string): string {
  return `${AMBIENTCG_SITE}/a/${encodeURIComponent(id)}`
}

/** The smallest of an asset's renders at least `size` pixels square, else its largest; PNG before JPG. */
export function thumbnailOf(asset: Pick<AcgAsset, 'thumbnails'>, size: number): string {
  const renders = Object.entries(asset.thumbnails ?? {})
    .map(([key, url]) => ({ side: Number.parseInt(key, 10), png: /png$/i.test(key), url }))
    .filter(r => Number.isFinite(r.side) && typeof r.url === 'string' && r.url.startsWith('https://'))
    .sort((a, b) => a.side - b.side || Number(b.png) - Number(a.png))
  return (renders.find(r => r.side >= size) ?? renders[renders.length - 1])?.url ?? ''
}

/**
 * The category an asset belongs to: its id without the number (Bricks076C → Bricks, 3DApple002 → 3DApple), the
 * way ambientCG names both. The API lists no category per asset.
 */
export function categoryOf(id: string): string | undefined {
  return /^(.+?)\d+[A-Z]?$/i.exec(id)?.[1]
}

/** Its tags without the ones ambientCG adds of the id itself ('076', '76', 'bricks076c'). */
export function tagsOf(asset: Pick<AcgAsset, 'id' | 'tags'>): string[] {
  const id = asset.id.toLowerCase()
  return (asset.tags ?? []).filter(t => typeof t === 'string' && t && !/^\d+$/.test(t) && t.toLowerCase() !== id)
}

const dayOf = (date?: string): number | undefined => {
  const at = date ? Date.parse(`${date}T00:00:00Z`) : NaN
  return Number.isFinite(at) ? at : undefined
}

export function toItem(asset: AcgAsset, kind: SourceAssetKind): SourceItem {
  const category = categoryOf(asset.id)
  return {
    sourceId: AMBIENTCG_ID,
    id: asset.id,
    kind,
    name: asset.title || asset.id,
    thumbnailUrl: thumbnailOf(asset, 256),
    categories: category ? [category] : [],
    tags: tagsOf(asset),
    popularity: asset.downloadStatistics?.total,
    publishedAt: dayOf(asset.releaseDate),
  }
}

/** The categories of `kind`, most populated first. */
export function categoriesFrom(list: readonly AcgCategory[], kind: SourceAssetKind): SourceCategory[] {
  return list
    .filter(c => c && c.type === ACG_TYPE[kind] && typeof c.id === 'string' && c.numberOfAssets > 0)
    .sort((a, b) => b.numberOfAssets - a.numberOfAssets || a.title.localeCompare(b.title))
    .map(c => ({ id: c.id, label: c.title || c.id, count: c.numberOfAssets }))
}

const MAP_LABEL: Record<string, string> = {
  color: 'Colour', normal: 'Normal', roughness: 'Roughness', metalness: 'Metalness', 'ambient-occlusion': 'Occlusion',
  displacement: 'Displacement', emission: 'Emission', opacity: 'Opacity',
}

const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** 'surface-fully-procedural' → 'Fully procedural', 'model-photogrammetry' → 'Photogrammetry'. */
export function techniqueLabel(technique: string): string {
  const words = technique.split('-').filter(Boolean)
  if (words.length > 1 && /^(surface|hdri|model|decal|atlas|terrain)$/.test(words[0])) words.shift()
  return sentence(words.join(' '))
}

const metres = (cm: number) => {
  const m = cm / 100
  return m >= 10 ? m.toFixed(0) : m >= 1 ? m.toFixed(1).replace(/\.0$/, '') : m.toFixed(2)
}

/** A material's repeat size in metres, from its `dimensions` (cm), when ambientCG gives one. */
export function repeatSizeMetres(asset: Pick<AcgAsset, 'dimensions'>): [number, number] | undefined {
  const w = Number(asset.dimensions?.width), h = Number(asset.dimensions?.height)
  return w > 0 && h > 0 ? [w / 100, h / 100] : undefined
}

/** The detail pane's facts about an asset. */
export function factsFor(asset: AcgAsset, kind: SourceAssetKind): SourceFact[] {
  const facts: SourceFact[] = []
  const d = asset.dimensions ?? {}
  const [w, h, depth] = [Number(d.width) || 0, Number(d.height) || 0, Number(d.depth) || 0]
  if (kind === 'material' && w > 0 && h > 0) facts.push({ label: 'Covers', value: `${metres(w)} × ${metres(h)} m` })
  if (kind === 'model' && w > 0 && h > 0 && depth > 0) facts.push({ label: 'Size', value: `${metres(w)} × ${metres(h)} × ${metres(depth)} m` })
  const maps = (asset.maps ?? []).filter(m => typeof m === 'string' && m)
  if (maps.length) facts.push({ label: 'Maps', value: maps.map(m => MAP_LABEL[m] ?? sentence(m.replace(/-/g, ' '))).join(', ') })
  if (asset.technique) facts.push({ label: 'Made by', value: techniqueLabel(asset.technique) })
  if (asset.releaseDate && dayOf(asset.releaseDate) !== undefined) facts.push({ label: 'Released', value: asset.releaseDate })
  const downloads = asset.downloadStatistics?.total
  if (downloads) facts.push({ label: 'Downloads', value: downloads.toLocaleString('en-US') })
  return facts
}
