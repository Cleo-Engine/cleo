import {
  PREFAB_CATEGORIES,
  type AssetAuthor, type AssetLicense, type PrefabCategory, type SourceCategory, type SourceFact, type SourceItem,
  type SourceItemDetails, type SourcePrefabDetails, type SourcePrefabEntry,
} from '../api'

// Cleo's own prefabs as a catalogue: the `index.json` the repo's build tool writes beside the packs
// (tools/prefabs/pack.ts), one row per prefab, read once and searched here. Pure, so the tests drive it with rows.

export const CLEO_PREFABS_ID = 'cleo-prefabs'
export const CLEO_PREFABS_NAME = 'Cleo Prefabs'
export const CLEO_SITE = 'https://cleoengine.com'

/** One prefab of the catalogue. */
export interface PrefabRow {
  readonly id: string
  readonly name: string
  readonly summary: string
  readonly category: PrefabCategory
  readonly tags: readonly string[]
  readonly version: string
  readonly author: { readonly name: string; readonly url?: string }
  readonly license: AssetLicense
  /** The pack, relative to the catalogue: `<slug>-<version>-<sha8>.cleoprefab`. */
  readonly zip: string
  readonly sha256: string
  readonly bytes: number
  /** Its picture, relative to the catalogue. */
  readonly thumbnail?: string
  readonly order?: number
  readonly requires: readonly { readonly id: string; readonly name: string; readonly range: string }[]
  readonly entries: readonly SourcePrefabEntry[]
  readonly controls: readonly { readonly action: string; readonly keys: string; readonly does: string }[]
  readonly scripts: readonly { readonly name: string; readonly path: string; readonly lines?: number }[]
  readonly credits: readonly { readonly title: string; readonly authors: readonly AssetAuthor[]; readonly license: AssetLicense; readonly url: string }[]
  /** Its page in Studio's docs. */
  readonly docsPage?: string
  /** When it was packed (epoch ms). */
  readonly publishedAt?: number
}

export interface PrefabIndex {
  readonly version: 1
  readonly prefabs: readonly PrefabRow[]
}

const str = (v: unknown): v is string => typeof v === 'string' && v.length > 0
const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? v as T[] : [])

/** The rows of an `index.json` that are whole; anything else in it is left out rather than shown broken. */
export function parsePrefabIndex(raw: unknown): PrefabRow[] {
  const r = raw as Partial<PrefabIndex> | null
  if (!r || r.version !== 1 || !Array.isArray(r.prefabs)) return []
  return r.prefabs.filter((p): p is PrefabRow =>
    !!p && str(p.id) && str(p.name) && str(p.version) && str(p.zip) && str(p.sha256) && typeof p.bytes === 'number'
    && !!p.license && PREFAB_CATEGORIES.some(c => c.id === p.category) && arr(p.entries).length > 0,
  ).map(p => ({
    ...p, tags: arr<string>(p.tags), summary: p.summary ?? '', requires: arr(p.requires), entries: arr(p.entries),
    controls: arr(p.controls), scripts: arr(p.scripts), credits: arr(p.credits),
  }))
}

/** A row as a browser card. `base` is the catalogue's URL, for its picture. */
export function toItem(row: PrefabRow, base: string): SourceItem {
  return {
    sourceId: CLEO_PREFABS_ID, id: row.id, kind: 'prefab', name: row.name,
    thumbnailUrl: row.thumbnail ? base + row.thumbnail : '',
    categories: [row.category], tags: [...row.tags], version: row.version, author: row.author.name,
    license: row.license, ...(row.publishedAt ? { publishedAt: row.publishedAt } : {}),
  }
}

/** The categories the catalogue has prefabs in, in the browser's order, with their counts. */
export function categoriesOf(rows: readonly PrefabRow[]): SourceCategory[] {
  return PREFAB_CATEGORIES
    .map(c => ({ id: c.id, label: c.label, count: rows.filter(r => r.category === c.id).length }))
    .filter(c => c.count > 0)
}

/** The rows matching `text` (every word, in the name, summary, tags or category) and `category`. */
export function filterRows(rows: readonly PrefabRow[], text: string, category?: string): PrefabRow[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean)
  return rows.filter(r => {
    if (category && r.category !== category) return false
    const hay = [r.name, r.summary, r.category, ...r.tags].join(' ').toLowerCase()
    return words.every(w => hay.includes(w))
  })
}

/** In the catalogue's order (Cleo's pick, then name), by name, or newest first. */
export function sortRows(rows: readonly PrefabRow[], sort: string | undefined): PrefabRow[] {
  const list = [...rows]
  if (sort === 'name') return list.sort((a, b) => a.name.localeCompare(b.name))
  if (sort === 'newest') return list.sort((a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0) || a.name.localeCompare(b.name))
  return list.sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9) || a.name.localeCompare(b.name))
}

const size = (bytes: number) => bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`

/** What the detail pane shows of a row. */
export function detailsOf(row: PrefabRow, base: string, rows: readonly PrefabRow[]): SourceItemDetails {
  const named = (id: string) => rows.find(r => r.id === id)?.name ?? id
  const facts: SourceFact[] = [
    { label: 'Version', value: row.version },
    { label: 'Download', value: size(row.bytes) },
    ...(row.requires.length ? [{ label: 'Builds on', value: row.requires.map(r => r.name || named(r.id)).join(', ') }] : []),
  ]
  const prefab: SourcePrefabDetails = {
    version: row.version, entries: row.entries, requires: row.requires.map(r => ({ ...r, name: r.name || named(r.id) })),
    controls: row.controls, scripts: row.scripts, credits: row.credits,
    ...(row.docsPage ? { docsPage: row.docsPage } : {}), official: true,
  }
  return {
    ...toItem(row, base),
    description: row.summary,
    pageUrl: '',
    license: row.license,
    authors: [{ name: row.author.name, ...(row.author.url ? { url: row.author.url } : {}) }],
    ...(row.thumbnail ? { previewUrl: base + row.thumbnail } : {}),
    facts,
    variants: [{ id: row.version, label: `Version ${row.version}`, bytes: row.bytes }],
    defaultVariant: row.version,
    prefab,
  }
}
