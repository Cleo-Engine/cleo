import type { MaterialMapSlot, SourceAssetKind, SourceVariant } from '../assetSources/types'
import type { PhFile, PhFiles } from './api'

// Which of an asset's files a download fetches, for a resolution: pure, over /files/<id> (api.ts).
//
//  - A model is its glTF at that resolution and every file the glTF lists in `include` (its .bin and textures),
//    each kept at its relative path under a folder named for the asset, so the model importer bundles them and
//    finds each texture by name. An include's URL is used exactly as given: the .bin of a 1k glTF lives in the 8k
//    folder. And its OPACITY maps (top-level `opacity` / `<part>_opacity`), which its glTF loses: Poly Haven's
//    glTFs ship JPEG textures, so a glass's alpha is gone from them, and the importer's rules restore it from these
//    (graphics/utils/importMaterialRules.ts `findOpacitySidecar`).
//  - A material (a Poly Haven texture) is one image per map: Diffuse, the OpenGL normal map (nor_gl: +Y up, which
//    is the engine's and glTF's convention), the packed `arm` map (ambient occlusion, roughness, metalness in R, G,
//    B, which the engine reads as its ORM) or, without one, the separate Rough, AO and Metal maps, and the
//    Displacement height map. JPEG where there is one: the engine decodes every map to 8 bits anyway.
//  - An HDRI is its Radiance .hdr panorama.

/** Resolutions in increasing size, as Poly Haven names them. */
export const RESOLUTIONS = ['1k', '2k', '4k', '8k', '16k'] as const

/** The largest HDRI Studio converts: a 16k panorama is half a gigabyte of pixels. */
const HDRI_MAX = '8k'

export interface PlannedFile {
  readonly url: string
  /** Its path in the download: `<slug>/<path>`, as a dropped folder would give it. */
  readonly path: string
  /** Its file name. */
  readonly name: string
  readonly size: number
  /** For a material, the map it is. */
  readonly slot?: MaterialMapSlot
}

export interface DownloadPlan {
  readonly variant: string
  readonly files: readonly PlannedFile[]
  readonly totalBytes: number
}

const MAP_KEYS: [MaterialMapSlot, string][] = [
  ['baseColor', 'Diffuse'],
  ['normal', 'nor_gl'],
  ['orm', 'arm'],
  ['roughness', 'Rough'],
  ['occlusion', 'AO'],
  ['metallic', 'Metal'],
  ['displacement', 'Displacement'],
]

const IMAGE_FORMATS = ['jpg', 'png']

const rank = (res: string) => {
  const i = (RESOLUTIONS as readonly string[]).indexOf(res)
  return i < 0 ? Number.parseInt(res, 10) || 0 : i
}

const isFile = (v: unknown): v is PhFile => !!v && typeof v === 'object' && typeof (v as PhFile).url === 'string'

const baseName = (path: string) => path.split(/[\\/]/).pop() || path

/** `files[key]` as resolution -> format -> file, or undefined. */
function byResolution(files: PhFiles, key: string): Record<string, Record<string, PhFile>> | undefined {
  const v = files[key]
  return v && !isFile(v) ? v : undefined
}

/** The resolutions `kind`'s download can be made at, smallest first. */
export function resolutionsOf(kind: SourceAssetKind, files: PhFiles): string[] {
  let keys: string[]
  if (kind === 'model') keys = Object.keys(byResolution(files, 'gltf') ?? {}).filter(r => isFile(byResolution(files, 'gltf')?.[r]?.gltf))
  else if (kind === 'hdri') keys = Object.keys(byResolution(files, 'hdri') ?? {}).filter(r => isFile(byResolution(files, 'hdri')?.[r]?.hdr) && rank(r) <= rank(HDRI_MAX))
  else keys = Object.keys(byResolution(files, 'Diffuse') ?? {})
  return keys.sort((a, b) => rank(a) - rank(b))
}

/** `wanted` if it is there, else the nearest smaller one, else the nearest larger one. */
export function pickResolution(available: readonly string[], wanted: string): string | undefined {
  if (available.includes(wanted)) return wanted
  const sorted = [...available].sort((a, b) => rank(a) - rank(b))
  const below = sorted.filter(r => rank(r) < rank(wanted))
  return below.length ? below[below.length - 1] : sorted[0]
}

function pickFormat(formats: Record<string, PhFile> | undefined): PhFile | undefined {
  if (!formats) return undefined
  for (const f of IMAGE_FORMATS) if (isFile(formats[f])) return formats[f]
  return undefined
}

/** What a download of `slug` at `variant` (a resolution) fetches. Null when the asset has nothing to fetch. */
export function planDownload(kind: SourceAssetKind, slug: string, files: PhFiles, variant: string): DownloadPlan | null {
  const res = pickResolution(resolutionsOf(kind, files), variant)
  if (!res) return null
  const out: PlannedFile[] = []

  if (kind === 'model') {
    const gltf = byResolution(files, 'gltf')?.[res]?.gltf
    if (!isFile(gltf)) return null
    out.push({ url: gltf.url, path: `${slug}/${baseName(new URL(gltf.url).pathname)}`, name: baseName(new URL(gltf.url).pathname), size: gltf.size })
    for (const [rel, file] of Object.entries(gltf.include ?? {})) {
      if (!isFile(file)) continue
      const clean = rel.replace(/\\/g, '/').replace(/^\/+/, '')
      out.push({ url: file.url, path: `${slug}/${clean}`, name: baseName(clean), size: file.size })
    }
    const stem = (name: string) => name.replace(/\.[a-z0-9]+$/i, '').toLowerCase()
    for (const key of Object.keys(files).filter(k => /(^|_)opacity$/i.test(k))) {
      const formats = byResolution(files, key)?.[res]
      const file = formats && (isFile(formats.png) ? formats.png : pickFormat(formats))
      if (!file) continue
      const name = baseName(new URL(file.url).pathname)
      // Already among the glTF's own files (in any format): nothing to add.
      if (out.some(f => stem(f.name) === stem(name))) continue
      out.push({ url: file.url, path: `${slug}/textures/${name}`, name, size: file.size })
    }
  } else if (kind === 'hdri') {
    const hdr = byResolution(files, 'hdri')?.[res]?.hdr
    if (!isFile(hdr)) return null
    const name = baseName(new URL(hdr.url).pathname)
    out.push({ url: hdr.url, path: `${slug}/${name}`, name, size: hdr.size })
  } else {
    const has = (key: string) => !!pickFormat(byResolution(files, key)?.[res])
    for (const [slot, key] of MAP_KEYS) {
      // The packed map stands in for the three separate ones.
      if ((slot === 'roughness' || slot === 'occlusion' || slot === 'metallic') && has('arm')) continue
      const file = pickFormat(byResolution(files, key)?.[res])
      if (!file) continue
      const name = baseName(new URL(file.url).pathname)
      out.push({ url: file.url, path: `${slug}/${name}`, name, size: file.size, slot })
    }
    if (!out.some(f => f.slot === 'baseColor')) return null
  }
  return { variant: res, files: out, totalBytes: out.reduce((n, f) => n + (f.size || 0), 0) }
}

/** The resolutions to offer, each with what its download weighs. */
export function variantsFor(kind: SourceAssetKind, slug: string, files: PhFiles): SourceVariant[] {
  return resolutionsOf(kind, files).flatMap(res => {
    const plan = planDownload(kind, slug, files, res)
    return plan && plan.variant === res ? [{ id: res, label: res.toUpperCase(), bytes: plan.totalBytes }] : []
  })
}
