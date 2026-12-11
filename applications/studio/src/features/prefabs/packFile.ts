import type { BundleData } from '../../utils/bundle'
import { bundleEntries, readBundle, type BundleSource } from '../../utils/bundleRead'
import { safeArchivePath } from '../assetSources/archive'
import { PREFAB_FILES, validatePrefabManifest, type PrefabManifest } from './manifest'

// The `.cleoprefab` file: a ZIP holding a bundle (utils/bundleRead.ts lays it out and reads it back) and the
// prefab's own three entries. Read on the main thread (a prefab is small: scripts and templates, a few models),
// written by the repo's build tool and, later, by Export as Prefab. A pack comes from a server or from someone
// else, so it is read the way an asset source's ZIP is: every path checked, the size capped, the manifest checked
// before anything of it is used.

export interface PrefabPack {
  readonly manifest: PrefabManifest
  readonly bundle: BundleData
  /** Its docs page (markdown), when it has one. */
  readonly readme?: string
  /** Its picture (PNG), when it has one. */
  readonly thumbnail?: Blob
}

/** The most a pack may unpack to. */
export const MAX_PACK_BYTES = 512 * 1024 * 1024

export class PrefabPackError extends Error {
  constructor(message: string) { super(message); this.name = 'PrefabPackError' }
}

/** Read a `.cleoprefab` file. Throws a PrefabPackError, in a sentence, for anything that is not a pack this Studio can install. */
export async function readPrefabPack(bytes: ArrayBuffer | Uint8Array): Promise<PrefabPack> {
  const { default: JSZip } = await import('jszip')
  let zip: InstanceType<typeof JSZip>
  try {
    zip = await JSZip.loadAsync(bytes)
  } catch {
    throw new PrefabPackError('The file is not a prefab: it is not a ZIP.')
  }
  const files = new Map<string, InstanceType<typeof JSZip>['files'][string]>()
  let claimed = 0
  for (const [name, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue
    const original = (entry as { unsafeOriginalName?: string }).unsafeOriginalName ?? name
    const path = safeArchivePath(original)
    if (!path) throw new PrefabPackError(`The prefab holds a file Studio will not unpack: "${original}".`)
    claimed += (entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0
    files.set(path, entry)
  }
  if (claimed > MAX_PACK_BYTES) throw new PrefabPackError(`The prefab unpacks to more than ${MAX_PACK_BYTES / 1048576} MB.`)

  const text = async (path: string) => files.get(path)?.async('string') ?? null
  const manifestText = await text(PREFAB_FILES.manifest)
  if (!manifestText) throw new PrefabPackError('The file is not a prefab: it has no prefab.json.')
  let manifest: PrefabManifest
  try { manifest = JSON.parse(manifestText) } catch { throw new PrefabPackError('The prefab\'s prefab.json is not JSON.') }
  const problems = validatePrefabManifest(manifest)
  if (problems.length) throw new PrefabPackError(problems[0])

  const source: BundleSource = {
    async json(path) {
      const t = await text(path)
      return t === null ? null : JSON.parse(t)
    },
    async bytes(path) {
      const e = files.get(path)
      if (!e) return null
      const data = await e.async('uint8array')
      return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer
    },
    // A prefab is assets only: no scenes.
    async scenePaths() { return [] },
  }
  const { bundle } = await readBundle(source)
  const readme = (await text(PREFAB_FILES.readme)) ?? undefined
  const thumb = files.get(PREFAB_FILES.thumbnail)
  const thumbnail = thumb ? new Blob([await thumb.async('uint8array') as BlobPart], { type: 'image/png' }) : undefined
  return { manifest, bundle, ...(readme ? { readme } : {}), ...(thumbnail ? { thumbnail } : {}) }
}

/** A fixed date for every entry, so the same pack zips to the same bytes (and the same sha256) every time. */
const FIXED_DATE = new Date(Date.UTC(2020, 0, 1))

/** Write a `.cleoprefab` file. MUTATES `pack.bundle` (its payloads are packed into assets.bin). */
export async function writePrefabPack(pack: { manifest: PrefabManifest; bundle: BundleData; readme?: string; thumbnail?: Uint8Array }): Promise<Uint8Array> {
  const { default: JSZip } = await import('jszip')
  const zip = new JSZip()
  const add = (path: string, data: string | ArrayBuffer | Uint8Array, compress: boolean) =>
    zip.file(path, data, { date: FIXED_DATE, compression: compress ? 'DEFLATE' : 'STORE', createFolders: false })
  add(PREFAB_FILES.manifest, JSON.stringify(pack.manifest, null, 2), true)
  if (pack.readme) add(PREFAB_FILES.readme, pack.readme, true)
  if (pack.thumbnail) add(PREFAB_FILES.thumbnail, pack.thumbnail, false)
  // Everything deflated, the blob too (unlike a project export): a pack crosses the network, and its clips and meshes
  // are float data that roughly halves.
  for (const e of await bundleEntries(pack.bundle)) add(e.path, e.data, true)
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 9 } })
}

/** The SHA-256 of `bytes`, as hex: what a catalog names a pack by, and checks a download against. */
export async function sha256Hex(bytes: ArrayBuffer | Uint8Array): Promise<string> {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const digest = await crypto.subtle.digest('SHA-256', view as BufferSource)
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}
