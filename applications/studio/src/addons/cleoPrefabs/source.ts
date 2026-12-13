import {
  cachePack, cachedPack, fetchCatalogFile, fetchWithProgress, firstPartyCatalogBase, sha256Hex,
  type AssetSource, type SourceDownload, type SourceItemDetails, type SourceOption, type SourcePage, type SourceQuery,
  type SourceSort,
} from '../api'
import {
  CLEO_PREFABS_ID, CLEO_PREFABS_NAME, CLEO_SITE, categoriesOf, detailsOf, filterRows, parsePrefabIndex, sortRows, toItem,
  type PrefabRow,
} from './catalog'

// Cleo's own prefabs as an asset source of kind 'prefab': the catalogue the repo's tools build and the release ships
// (catalog.ts), searched here, and each prefab's `.cleoprefab` file, checked against its SHA-256 and kept on this
// computer once downloaded. Studio installs and places what it hands over (features/prefabs).

const SORTS: readonly SourceOption<SourceSort>[] = [
  { id: 'popular', label: 'Featured' },
  { id: 'name', label: 'Name' },
  { id: 'newest', label: 'Newest' },
]

export interface CleoPrefabsDeps {
  /** The catalogue's URL, ending in `/` (default: firstPartyCatalogBase('prefabs')). */
  readonly base?: string
  readonly fetch?: (input: string, init?: RequestInit) => Promise<Response>
  readonly cache?: { get(sha256: string): Promise<ArrayBuffer | null>; put(sha256: string, bytes: ArrayBuffer): Promise<void> }
  /**
   * Read the catalogue afresh each time it is listed rather than once a session: a dev server's local catalogue,
   * which tools/ensurePrefabs.mjs packs while Studio runs.
   */
  readonly live?: boolean
}

export function createCleoPrefabsSource(deps: CleoPrefabsDeps = {}): AssetSource<'prefab'> {
  const base = deps.base ?? firstPartyCatalogBase('prefabs')
  const doFetch = deps.fetch ?? ((input: string, init?: RequestInit) => fetch(input, init))
  const cache = deps.cache ?? { get: cachedPack, put: cachePack }
  let index: Promise<PrefabRow[]> | null = null
  const rows = (fresh = false): Promise<PrefabRow[]> => {
    // Read once per session (a live catalogue each time it is listed); a failed read is tried again next time.
    if (fresh && deps.live) index = null
    index ??= (async () => {
      const res = await fetchCatalogFile(`${base}index.json`, { cache: 'no-cache' }, doFetch)
      if (!res) return []
      const text = await res.text()
      if (text.trimStart().startsWith('<')) return []
      return parsePrefabIndex(JSON.parse(text))
    })().catch(e => { index = null; throw e })
    return index
  }
  const rowOf = async (id: string): Promise<PrefabRow> => {
    const row = (await rows()).find(r => r.id === id)
    if (!row) throw new Error(`${CLEO_PREFABS_NAME} has no prefab "${id}".`)
    return row
  }

  return {
    id: CLEO_PREFABS_ID,
    name: CLEO_PREFABS_NAME,
    homepage: CLEO_SITE,
    credit: 'Prefabs made by Cleo',
    kinds: ['prefab'],
    sorts: () => SORTS,

    async categories() {
      return categoriesOf(await rows(true))
    },

    async search(query: SourceQuery<'prefab'>): Promise<SourcePage> {
      const all = await rows(true)
      const sorted = sortRows(filterRows(all, query.text ?? '', query.category), query.sort)
      const offset = Math.max(0, query.offset ?? 0)
      const limit = Math.max(1, query.limit ?? sorted.length)
      return { items: sorted.slice(offset, offset + limit).map(r => toItem(r, base)), total: sorted.length }
    },

    async details(_kind, id): Promise<SourceItemDetails> {
      return detailsOf(await rowOf(id), base, await rows())
    },

    preferredVariant: () => 'latest',

    async download(request, onProgress, signal): Promise<SourceDownload> {
      const row = await rowOf(request.itemId)
      if (request.variant !== 'latest' && request.variant !== row.version)
        throw new Error(`${row.name} ${request.variant} is no longer offered: ${row.version} is.`)
      let bytes = await cache.get(row.sha256)
      if (!bytes) {
        const blob = await fetchWithProgress(base + row.zip, { signal, onBytes: onProgress, expectedBytes: row.bytes, fetchFn: doFetch })
        bytes = await blob.arrayBuffer()
        const sum = await sha256Hex(bytes)
        if (sum !== row.sha256) throw new Error(`${row.name} did not download whole (its checksum does not match): try again.`)
        void cache.put(row.sha256, bytes)
      } else {
        onProgress(row.bytes, row.bytes)
      }
      return { kind: 'prefab', name: row.name, variant: row.version, bytes }
    },
  }
}
