import {
  downloadedFile, fetchWithProgress, unzipArchive,
  type AddonContext, type ArtAssetKind, type AssetSource, type MaterialMapSlot, type SourceDownload, type SourceItemDetails,
  type SourcePage, type SourceQuery,
} from '../api'
import { AmbientCgApi, AMBIENTCG_SITE, type AcgAsset } from './api'
import {
  ACG_TYPE, AMBIENTCG_CREDIT, AMBIENTCG_ID, AMBIENTCG_NAME, AUTHORS, CC0, SORTS, categoriesFrom, factsFor, pageUrl,
  repeatSizeMetres, sortParam, thumbnailOf, toItem,
} from './catalog'
import { imagesNamedBy, mtlForStudio } from './mtl'
import { parseAmbientCgSettings, type AmbientCgSettings } from './settings'
import { downloadsOf, pickVariant, variantsFor } from './variants'

// ambientCG as an asset source (the asset-source contract, addons/api): its catalogue, paged on ambientCG's side,
// an asset's details, and its downloads, one ZIP each, unpacked into what Studio's importers take. Everything it
// returns is CC0. The project's preferred variants live in the addon's settings (settings.ts).

/** Cards asked for at once: one request to ambientCG per page. */
export const PAGE_SIZE = 60

/** A material map's file, by the suffix ambientCG names it with ('…_1K-JPG_NormalGL.jpg'). NormalDX is left out. */
const MAP_SUFFIX: Record<string, MaterialMapSlot> = {
  color: 'baseColor', normalgl: 'normal', roughness: 'roughness', metalness: 'metallic', ambientocclusion: 'occlusion',
  displacement: 'displacement', emission: 'emissive', opacity: 'opacity',
}
const MAP_FILE = /_(Color|NormalGL|Roughness|Metalness|AmbientOcclusion|Displacement|Emission|Opacity)\.(jpe?g|png)$/i
const IMAGE = /\.(jpe?g|png)$/i

/** The slot a material ZIP's image fills, or undefined for one Studio does not use (NormalDX, the preview render). */
export function slotOf(fileName: string): MaterialMapSlot | undefined {
  const m = MAP_FILE.exec(fileName)
  return m ? MAP_SUFFIX[m[1].toLowerCase()] : undefined
}

export interface AmbientCgSourceDeps {
  /** The ZIP reader (tests hand in their own). */
  unzip?: typeof unzipArchive
}

export function createAmbientCgSource(
  context: Pick<AddonContext, 'settings' | 'saveSettings' | 'fetch'>,
  api = new AmbientCgApi((url, init) => context.fetch(url, init)),
  deps: AmbientCgSourceDeps = {},
): AssetSource<ArtAssetKind> {
  const settings = (): AmbientCgSettings => parseAmbientCgSettings(context.settings)
  const unzip = deps.unzip ?? unzipArchive

  // The last asset read, so a download right after the detail pane asks nothing again. Only an answer is kept:
  // a request still running belongs to its caller's signal.
  let last: AcgAsset | null = null
  const assetOf = async (id: string, signal?: AbortSignal): Promise<AcgAsset> => {
    if (last?.id.toLowerCase() === id.toLowerCase()) return last
    const asset = await api.asset(id, signal)
    last = asset
    return asset
  }

  return {
    id: AMBIENTCG_ID,
    name: AMBIENTCG_NAME,
    homepage: AMBIENTCG_SITE,
    // ambientCG asks for no credit; this is the one it suggests, shown where its assets are browsed.
    credit: AMBIENTCG_CREDIT,
    kinds: ['material', 'hdri', 'model'],
    pageSize: PAGE_SIZE,
    sorts: () => SORTS,

    async categories(kind, signal) {
      return categoriesFrom(await api.categories(signal), kind)
    },

    async search(query: SourceQuery<ArtAssetKind>, signal?: AbortSignal): Promise<SourcePage> {
      const offset = Math.max(0, Math.floor(query.offset ?? 0))
      const limit = Math.min(500, Math.max(1, Math.floor(query.limit ?? PAGE_SIZE)))
      const page = await api.assets({
        type: ACG_TYPE[query.kind], q: query.text, category: query.category, sort: sortParam(query.sort), limit, offset,
      }, signal)
      return { items: page.assets.filter(a => typeof a?.id === 'string').map(a => toItem(a, query.kind)), total: page.totalResults }
    },

    async details(kind, id, signal): Promise<SourceItemDetails> {
      const asset = await assetOf(id, signal)
      const variants = variantsFor(kind, asset.downloads)
      const wanted = settings().variant[kind]
      return {
        ...toItem(asset, kind),
        previewUrl: thumbnailOf(asset, 1024) || undefined,
        pageUrl: pageUrl(asset.id),
        license: CC0,
        authors: AUTHORS,
        facts: factsFor(asset, kind),
        variants,
        defaultVariant: pickVariant(kind, variants.map(v => v.id), wanted) ?? wanted,
      }
    },

    preferredVariant(kind) {
      return settings().variant[kind]
    },

    rememberVariant(kind, variant) {
      const current = settings()
      if (current.variant[kind] === variant) return
      context.saveSettings({ ...current, variant: { ...current.variant, [kind]: variant } })
    },

    async download(request, onProgress, signal): Promise<SourceDownload> {
      const { kind, itemId } = request
      const asset = await assetOf(itemId, signal)
      const name = asset.title || asset.id
      const offered = downloadsOf(kind, asset.downloads)
      const variant = pickVariant(kind, [...offered.keys()], request.variant)
      const zip = variant ? offered.get(variant) : undefined
      if (!variant || !zip) throw new Error(`${name} has nothing to download.`)

      onProgress(0, zip.size)
      const blob = await fetchWithProgress(zip.url, {
        signal, expectedBytes: zip.size, fetchFn: (url, init) => context.fetch(url, init), onBytes: onProgress,
      })
      const root = asset.id

      if (kind === 'material') {
        const files = await unzip(blob, { root, keep: MAP_FILE, require: { pattern: MAP_FILE, message: `${name}'s download holds no texture maps.` } })
        const maps: Partial<Record<MaterialMapSlot, File>> = {}
        for (const f of files) {
          const slot = slotOf(f.name)
          if (slot && !maps[slot]) maps[slot] = f
        }
        return { kind, name, variant, maps, sizeMetres: repeatSizeMetres(asset) }
      }

      if (kind === 'hdri') {
        const files = await unzip(blob, { root, keep: /\.exr$/i, require: { pattern: /\.exr$/i, message: `${name}'s download holds no .exr panorama.` } })
        return { kind, name, variant, file: files.find(f => /_HDR\.exr$/i.test(f.name)) ?? files[0] }
      }

      const files = await unzip(blob, {
        root, keep: /\.(obj|mtl|jpe?g|png)$/i,
        require: { pattern: /\.obj$/i, message: `${name}'s download holds no .obj model.` },
      })
      const mtls = await Promise.all(files.filter(f => /\.mtl$/i.test(f.name)).map(async f => {
        const text = mtlForStudio(await f.text())
        const path = (f as File & { relativePath?: string }).relativePath ?? `${root}/${f.name}`
        return { text, file: downloadedFile(new Blob([text], { type: 'text/plain' }), f.name, path) }
      }))
      // Only the images the .mtl names: the OpenGL normal map, not its DirectX twin, and not the preview render.
      const named = new Set(mtls.flatMap(m => [...imagesNamedBy(m.text)]))
      const images = files.filter(f => IMAGE.test(f.name) && named.has(f.name.toLowerCase()))
      return {
        kind, name, variant,
        files: [...files.filter(f => /\.obj$/i.test(f.name)), ...mtls.map(m => m.file), ...images],
        // ambientCG's models are in metres, at their real size.
        normalizeSize: false,
      }
    },
  }
}
