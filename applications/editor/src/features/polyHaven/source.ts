import type { AddonContext } from '../addons/types'
import type {
  AssetSource, MaterialMapSlot, SourceAssetKind, SourceDownload, SourceItemDetails, SourcePage, SourceQuery,
} from '../assetSources/types'
import { downloadedFile, fetchWithProgress, inParallel } from '../assetSources/download'
import { PolyHavenApi, POLY_HAVEN_SITE, type PhAsset } from './api'
import {
  CC0, PH_TYPE, POLY_HAVEN_ID, POLY_HAVEN_NAME, authorsOf, categoriesFrom, factsFor, filterItems, pageUrl, previewUrl,
  repeatSizeMetres, sortItems, thumbnailUrl, toItems,
} from './catalog'
import { pickResolution, planDownload, resolutionsOf, variantsFor } from './plan'
import { parsePolyHavenSettings, type PolyHavenSettings } from './settings'

// Poly Haven as an asset source (features/assetSources/types.ts): its catalogue, details and downloads. Everything
// it returns is CC0. The project's preferred resolutions live in the addon's settings (settings.ts).

/** Files downloaded at once: enough to fill a connection, few enough not to starve the editor's own requests. */
const PARALLEL_DOWNLOADS = 4

export function createPolyHavenSource(context: Pick<AddonContext, 'settings' | 'saveSettings'>, api = new PolyHavenApi()): AssetSource {
  const settings = (): PolyHavenSettings => parsePolyHavenSettings(context.settings)

  // The last query Poly Haven's own search ranked, so typing more of the same words reuses it.
  let ranked: { key: string; slugs: Promise<string[]> } | null = null
  const rankFor = (kind: SourceAssetKind, text: string, signal?: AbortSignal): Promise<string[]> => {
    const key = `${kind}:${text.trim().toLowerCase()}`
    if (ranked?.key !== key) ranked = { key, slugs: api.search(text, PH_TYPE[kind]).catch(() => []) }
    const slugs = ranked.slugs
    return signal ? Promise.race([slugs, new Promise<string[]>((_, reject) =>
      signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true }))]) : slugs
  }

  const assetOf = async (kind: SourceAssetKind, id: string, signal?: AbortSignal): Promise<PhAsset> => {
    const all = await api.assets(PH_TYPE[kind], signal)
    return all[id] ?? await api.info(id, signal)
  }

  return {
    id: POLY_HAVEN_ID,
    name: POLY_HAVEN_NAME,
    homepage: POLY_HAVEN_SITE,
    // Poly Haven's terms ask that what the live API brings is credited where it shows.
    credit: 'Powered by Poly Haven',
    kinds: ['model', 'material', 'hdri'],

    async categories(kind, signal) {
      return categoriesFrom(await api.categories(PH_TYPE[kind], signal))
    },

    async search(query: SourceQuery, signal?: AbortSignal): Promise<SourcePage> {
      const raw = await api.assets(PH_TYPE[query.kind], signal)
      const text = query.text?.trim() ?? ''
      const matches = filterItems(toItems(raw, query.kind), { text, category: query.category })
      const sort = query.sort ?? (text ? 'relevance' : 'popular')
      // Relevance waits for Poly Haven's ranking; it never stops a result from showing (a failed search ranks nothing).
      const order = sort === 'relevance' && text ? await rankFor(query.kind, text, signal) : undefined
      const sorted = sortItems(matches, sort, order)
      const offset = Math.max(0, query.offset ?? 0)
      const limit = Math.max(1, query.limit ?? sorted.length)
      return { items: sorted.slice(offset, offset + limit), total: sorted.length }
    },

    async details(kind, id, signal): Promise<SourceItemDetails> {
      const [asset, files] = await Promise.all([assetOf(kind, id, signal), api.files(id, signal)])
      const variants = variantsFor(kind, id, files)
      const wanted = settings().resolution[kind]
      return {
        sourceId: POLY_HAVEN_ID,
        id,
        kind,
        name: asset.name || id,
        thumbnailUrl: thumbnailUrl(id, asset),
        previewUrl: previewUrl(id, asset),
        categories: asset.categories ?? [],
        tags: asset.tags ?? [],
        popularity: asset.download_count,
        publishedAt: asset.date_published ? asset.date_published * 1000 : undefined,
        description: asset.description,
        pageUrl: pageUrl(id),
        license: CC0,
        authors: authorsOf(asset),
        facts: factsFor(asset, kind),
        variants,
        defaultVariant: pickResolution(variants.map(v => v.id), wanted) ?? wanted,
      }
    },

    preferredVariant(kind) {
      return settings().resolution[kind]
    },

    rememberVariant(kind, variant) {
      const current = settings()
      if (current.resolution[kind] === variant) return
      context.saveSettings({ ...current, resolution: { ...current.resolution, [kind]: variant } })
    },

    async download(request, onProgress, signal): Promise<SourceDownload> {
      const { kind, itemId } = request
      const [asset, files] = await Promise.all([assetOf(kind, itemId, signal), api.files(itemId, signal)])
      const plan = planDownload(kind, itemId, files, request.variant)
      if (!plan) {
        const offered = resolutionsOf(kind, files)
        throw new Error(offered.length ? `${asset.name || itemId} has no ${request.variant} download.` : `${asset.name || itemId} has nothing to download.`)
      }
      const loaded = new Array<number>(plan.files.length).fill(0)
      const report = () => onProgress(loaded.reduce((a, b) => a + b, 0), plan.totalBytes)
      report()
      const blobs = await inParallel(plan.files.map((f, i) => () => fetchWithProgress(f.url, {
        signal, expectedBytes: f.size,
        onBytes: n => { loaded[i] = n; report() },
      })), PARALLEL_DOWNLOADS)
      const fileList = plan.files.map((f, i) => downloadedFile(blobs[i], f.name, f.path))
      const name = asset.name || itemId

      if (kind === 'model') return { kind, name, variant: plan.variant, files: fileList }
      if (kind === 'hdri') return { kind, name, variant: plan.variant, file: fileList[0] }
      const maps: Partial<Record<MaterialMapSlot, File>> = {}
      plan.files.forEach((f, i) => { if (f.slot) maps[f.slot] = fileList[i] })
      return { kind, name, variant: plan.variant, maps, sizeMetres: repeatSizeMetres(asset) }
    },
  }
}
