import { unzipArchive } from '../api'

// A Sketchfab download is a ZIP: `scene.gltf`, `scene.bin` and a `textures/` folder (sometimes inside one top folder,
// sometimes with a license.txt beside them). Unpacked by Studio's reader (unzipArchive: every path checked, sizes
// capped) into the Files the model importer takes, under a folder named for the model (`<uid>/textures/…`).

/** What a model download keeps: the model files and their images. Anything else in the ZIP is left out. */
const KEEP = /\.(gltf|glb|bin|png|jpe?g|webp|ktx2)$/i
const MODEL = /\.(gltf|glb)$/i

/** The model files of the ZIP `blob`, each a File with its path under `root` (the model's uid). */
export function unzipModelArchive(blob: Blob, options: { root: string; maxEntries?: number; maxBytes?: number }): Promise<File[]> {
  return unzipArchive(blob, { ...options, keep: KEEP, require: { pattern: MODEL, message: 'The download holds no glTF model.' } })
}
