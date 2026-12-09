import { downloadedFile } from '../assetSources/download'

// A Sketchfab download is a ZIP: `scene.gltf`, `scene.bin` and a `textures/` folder (sometimes inside one top
// folder, sometimes with a license.txt beside them). Unpacked here into the Files the model importer takes, each
// with its path under a folder named for the model (`<uid>/textures/…`), as a dropped folder gives them, so the
// importer bundles them into one model and finds each texture by the path the glTF names.
//
// The ZIP comes from a server, so every entry's path is checked before it is used (no `..`, no absolute path, no
// drive, no URL), as Sketchfab's own Blender add-on does, and its size is counted while it is unpacked: a ZIP
// claiming more than the cap is refused rather than filling memory.

/** What a model download keeps: the model files and their images. Anything else in the ZIP is left out. */
const KEEP = /\.(gltf|glb|bin|png|jpe?g|webp|ktx2)$/i
const MODEL = /\.(gltf|glb)$/i

export interface UnzipOptions {
  /** The folder every file goes under (the model's uid). */
  readonly root: string
  /** The most entries a ZIP may hold. */
  readonly maxEntries?: number
  /** The most bytes it may unpack to, all files together. */
  readonly maxBytes?: number
}

/** Thrown for a ZIP that is not a model download Studio can take. */
export class ArchiveError extends Error {
  constructor(message: string) { super(message); this.name = 'ArchiveError' }
}

/**
 * `name` as a safe relative path ('textures/a.png'), or null: empty, NUL, a backslash, an absolute path, a drive
 * letter, a `.` or `..` segment, or a URL scheme are all refused.
 */
export function safeArchivePath(name: string): string | null {
  if (typeof name !== 'string' || !name || name.includes('\0') || name.includes('\\')) return null
  if (name.startsWith('/') || /^[a-z][a-z0-9+.-]*:/i.test(name)) return null
  const parts = name.split('/')
  // A trailing slash is a folder entry: nothing to keep.
  if (parts[parts.length - 1] === '') return null
  if (parts.some(p => p === '' || p === '.' || p === '..' || /[\s.]$/.test(p))) return null
  return parts.join('/')
}

/** The one folder every path starts with, when there is one ('model/'), else ''. */
export function sharedTopFolder(paths: readonly string[]): string {
  if (!paths.length) return ''
  const first = paths[0].split('/')
  if (first.length < 2) return ''
  const top = `${first[0]}/`
  return paths.every(p => p.startsWith(top) && p.length > top.length) ? top : ''
}

/** The model files of the ZIP `blob`, each a File with its path under `root`. */
export async function unzipModelArchive(blob: Blob, { root, maxEntries = 4000, maxBytes = 2 * 1024 ** 3 }: UnzipOptions): Promise<File[]> {
  // Loaded on first use: only a Sketchfab download needs the reader.
  const { default: JSZip } = await import('jszip')
  let zip: InstanceType<typeof JSZip>
  try {
    zip = await JSZip.loadAsync(await blob.arrayBuffer())
  } catch {
    throw new ArchiveError('The download is not a ZIP Studio can read.')
  }
  const entries: { path: string; entry: InstanceType<typeof JSZip>['files'][string] }[] = []
  let seen = 0
  for (const [name, entry] of Object.entries(zip.files)) {
    if (++seen > maxEntries) throw new ArchiveError(`The download holds more than ${maxEntries} files.`)
    if (entry.dir) continue
    // JSZip resolves `..` in a name itself and keeps what the ZIP said in `unsafeOriginalName`: that is the one
    // checked, so a ZIP that tries to climb out is refused rather than quietly flattened.
    const original = (entry as { unsafeOriginalName?: string }).unsafeOriginalName ?? name
    const path = safeArchivePath(original)
    if (!path) throw new ArchiveError(`The download holds a file Studio will not unpack: "${original}".`)
    if (KEEP.test(path)) entries.push({ path, entry })
  }
  if (!entries.some(e => MODEL.test(e.path))) throw new ArchiveError('The download holds no glTF model.')
  // The sizes the ZIP's directory claims, before anything is inflated (JSZip keeps them on each entry).
  const claimed = entries.reduce((n, e) => n + ((e.entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0), 0)
  if (claimed > maxBytes) throw new ArchiveError(`The download unpacks to more than ${Math.round(maxBytes / 1048576)} MB.`)

  const top = sharedTopFolder(entries.map(e => e.path))
  const cleanRoot = root.replace(/[^\w.-]+/g, '_') || 'model'
  const files: File[] = []
  let bytes = 0
  for (const { path, entry } of entries) {
    const data = await entry.async('uint8array')
    bytes += data.byteLength
    if (bytes > maxBytes) throw new ArchiveError(`The download unpacks to more than ${Math.round(maxBytes / 1048576)} MB.`)
    const rel = path.slice(top.length)
    const name = rel.split('/').pop()!
    files.push(downloadedFile(new Blob([data as BlobPart]), name, `${cleanRoot}/${rel}`))
  }
  return files
}
