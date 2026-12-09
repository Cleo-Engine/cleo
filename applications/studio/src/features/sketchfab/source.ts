import type { AddonContext } from '../addons/types'
import type { AssetSource, SourceDownload, SourceItem, SourceItemDetails, SourcePage, SourceQuery } from '../assetSources/types'
import { SignInRequiredError } from '../assetSources/types'
import { fetchWithProgress, inParallel } from '../assetSources/download'
import { browserCodec, capModelTextures, type ImageCodec } from '../assetSources/textureCap'
import {
  SEARCH_PAGE, SKETCHFAB_ID, SKETCHFAB_SITE, SKETCHFAB_TOKEN_PAGE, SketchfabApi, SketchfabError,
  type SfDownloadLink, type SfDownloadLinks, type SfModel, type SfSearchParams,
} from './api'
import { unzipModelArchive } from './archive'
import {
  FACE_LIMITS, FILTERS, SKETCHFAB_NAME, SORTS, SORT_BY, authorsOf, categoriesFrom, factsFor, gltfArchive, licenseOf,
  pageUrlOf, pickThumbnail, toItem,
} from './catalog'
import { parseSketchfabSettings, type SketchfabSettings } from './settings'
import { capNote, capSide, pickVariant, variantsFor } from './variants'

// Sketchfab as an asset source (features/assetSources/types.ts): its downloadable models, each under its own
// license, searched on Sketchfab's servers, downloaded with the user's own API token (Studio keeps it:
// assetSources/sourceAccounts.ts) as a ZIP (archive.ts) whose textures are capped at the size picked
// (variants.ts) before the import wizard opens, with Normalize size on: Sketchfab's models come at any scale.
//
// A search page is SEARCH_PAGE (24) models; the browser asks for two at a time, fetched side by side, since
// Sketchfab's cursor is a plain offset. What a search said of each model (its archives' sizes, which the model's
// own details lack) is kept for the detail pane.

/** Cards the browser asks for at once: two of Sketchfab's pages. */
const PAGE_SIZE = SEARCH_PAGE * 2

/** Search results kept for the detail pane, the oldest dropped first. */
const SEEN_LIMIT = 1000

/** Search pages fetched at once. */
const PARALLEL_PAGES = 3

export interface SketchfabSourceDeps {
  /** The fetch the archive download uses (the API's own is the api's). */
  readonly fetchFn?: (input: string, init?: RequestInit) => Promise<Response>
  /** How capped textures are decoded and encoded again. */
  readonly codec?: ImageCodec
}

/** The link a download takes: the glTF ZIP (its textures are files, which repair finds by name), else the GLB. */
export function pickLink(links: SfDownloadLinks): SfDownloadLink | undefined {
  const first = (v: SfDownloadLink | SfDownloadLink[] | undefined): SfDownloadLink | undefined => {
    const list = (Array.isArray(v) ? v : v ? [v] : []).filter(l => typeof l?.url === 'string' && /^https:\/\//.test(l.url))
    return list[0]
  }
  return first(links.gltf) ?? first(links.glb)
}

/** The search Sketchfab is asked for a query's results from `cursor`, `count` of them. */
export function searchParams(query: SourceQuery, cursor: number, count: number): SfSearchParams {
  const f = query.filters ?? {}
  const faces = Number(f.faces)
  return {
    q: query.text,
    category: query.category,
    license: f.license || undefined,
    sortBy: query.sort ? SORT_BY[query.sort] : undefined,
    maxFaceCount: (FACE_LIMITS as readonly number[]).includes(faces) ? faces : undefined,
    animated: f.animated === 'yes' ? true : f.animated === 'no' ? false : undefined,
    cursor,
    count,
  }
}

export function createSketchfabSource(
  context: Pick<AddonContext, 'settings' | 'saveSettings'>,
  api = new SketchfabApi(),
  deps: SketchfabSourceDeps = {},
): AssetSource {
  const settings = (): SketchfabSettings => parseSketchfabSettings(context.settings)

  // What searches said of each model, by uid: its archives' sizes for the detail pane's variants.
  const seen = new Map<string, SfModel>()
  const remember = (m: SfModel) => {
    seen.delete(m.uid)
    seen.set(m.uid, m)
    if (seen.size > SEEN_LIMIT) seen.delete(seen.keys().next().value as string)
  }

  return {
    id: SKETCHFAB_ID,
    name: SKETCHFAB_NAME,
    homepage: SKETCHFAB_SITE,
    // Sketchfab's terms ask that an app say its downloadable models are provided by Sketchfab.
    credit: 'Models provided by Sketchfab',
    kinds: ['model'],
    pageSize: PAGE_SIZE,
    sorts: () => SORTS,
    filters: () => FILTERS,
    account: {
      tokenLabel: 'API token',
      tokenPageUrl: SKETCHFAB_TOKEN_PAGE,
      async verify(token, signal) {
        const me = await api.me(token, signal)
        return {
          name: me.username,
          ...(me.displayName && me.displayName !== me.username ? { displayName: me.displayName } : {}),
          ...(me.profileUrl ? { profileUrl: me.profileUrl } : {}),
        }
      },
    },

    async categories(_kind, signal) {
      return categoriesFrom(await api.categories(signal))
    },

    async search(query: SourceQuery, signal?: AbortSignal): Promise<SourcePage> {
      const offset = Math.max(0, Math.floor(query.offset ?? 0))
      const limit = Math.max(1, Math.floor(query.limit ?? PAGE_SIZE))
      const starts: number[] = []
      for (let at = offset; at < offset + limit; at += SEARCH_PAGE) starts.push(at)
      const pages = await inParallel(starts.map(at => () =>
        api.search(searchParams(query, at, Math.min(SEARCH_PAGE, offset + limit - at)), signal)), PARALLEL_PAGES)
      const items: SourceItem[] = []
      let more = false
      for (const page of pages) {
        for (const m of page.results) { remember(m); items.push(toItem(m)) }
        more = page.next !== null
        if (!more) break
      }
      return { items, more }
    },

    async details(_kind, uid, signal): Promise<SourceItemDetails> {
      const [model, live] = await Promise.all([api.model(uid, signal), api.licenses(signal).catch(() => [])])
      const searched = seen.get(uid)
      const archive = gltfArchive(searched?.archives)
      const variants = variantsFor(archive)
      const images = model.thumbnails?.images ?? searched?.thumbnails?.images
      return {
        ...toItem({ ...searched, ...model }, live),
        thumbnailUrl: pickThumbnail(images, 200),
        previewUrl: pickThumbnail(images, 400),
        description: model.description?.trim() || undefined,
        pageUrl: pageUrlOf(model),
        license: licenseOf(model.license ?? searched?.license, live),
        authors: authorsOf(model.user ?? searched?.user),
        facts: factsFor({ ...searched, ...model }, archive),
        variants,
        defaultVariant: pickVariant(variants, settings().textures),
      }
    },

    preferredVariant() {
      return settings().textures
    },

    rememberVariant(_kind, variant) {
      const current = settings()
      if (current.textures === variant) return
      context.saveSettings({ ...current, textures: variant })
    },

    async download(request, onProgress, signal, credentials): Promise<SourceDownload> {
      if (!credentials?.token) throw new SignInRequiredError(SKETCHFAB_ID, 'missing')
      const uid = request.itemId
      const [model, links] = await Promise.all([
        api.model(uid, signal),
        api.downloadLinks(uid, credentials.token, signal),
      ])
      const link = pickLink(links)
      if (!link) throw new SketchfabError(`Sketchfab offers no glTF download of "${model.name || uid}".`)
      const total = link.size ?? 0
      onProgress(0, total)
      // The signed link is used at once and never kept: it expires in minutes. It carries its own token, so the
      // request sends none of the user's.
      const zip = await fetchWithProgress(link.url, {
        signal, expectedBytes: total, fetchFn: deps.fetchFn,
        onBytes: (loaded, all) => onProgress(loaded, all),
      })
      signal.throwIfAborted?.()
      let files = await unzipModelArchive(zip, { root: uid })
      const side = capSide(request.variant)
      let changes: string | undefined
      if (side) {
        const capped = await capModelTextures(files, side, deps.codec ?? browserCodec)
        files = capped.files
        changes = capNote(request.variant, capped.changed)
      }
      return {
        kind: 'model',
        name: model.name?.trim() || uid,
        variant: side ? request.variant : 'original',
        files,
        normalizeSize: true,
        ...(changes ? { changes } : {}),
      }
    },
  }
}
