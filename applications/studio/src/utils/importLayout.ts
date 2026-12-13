import { joinPath, MATERIAL_INSTANCES_SUBFOLDER } from './vfs'
import { folderSegment } from '../features/assetSources/ingestFolders'

// Where a model import files what it makes, inside the model's own folder (`/Props/Chair`, or
// `/Poly Haven/Models/<Name>` for a download), whatever route it came by:
//
//   Chair.model
//   Oak Wood/Oak Wood.mat
//   Oak Wood/Textures/oak_diff.tex                    (its image in Textures/Source, like every image)
//   Oak Wood/MaterialInstances/Oak Wood · Chair.mati
//   Brass/Brass.mat …
//   Shared/Textures/…                                 (textures two or more of the materials read, or none does)
//
// One folder per material, named after it (the name the model file gives it), so a material travels with the maps
// only it uses; what several share sits once, in Shared. Pure: EngineContext's import asks it, vfsPlacements files.

export const SHARED_FOLDER = 'Shared'
export const TEXTURES_FOLDER = 'Textures'

/** A material the import made, and the textures it reads. */
export interface ImportedMaterial {
  readonly id: string
  readonly name: string
  readonly textureIds: readonly string[]
}

export interface ImportLayout {
  /** The model's own folder. */
  readonly base: string
  /** A material's own folder, or undefined for one the import did not make. */
  materialFolder(materialId: string): string | undefined
  /** A texture's folder: its one material's Textures, else Shared/Textures. */
  textureFolder(textureId: string): string
  /** Where instances of a material go: its MaterialInstances folder (the base's for one the import did not make). */
  instanceFolder(parentMaterialId: string): string
}

/**
 * The layout for `materials` inside `base`. Each material's folder is its name as one folder segment, unique within
 * the base ignoring case (a desktop project is a folder on a disk that may ignore it): a second "Wood" is
 * "Wood (2)", and none is ever "Shared". `taken`: folder names already inside the base, which are avoided too.
 */
export function importLayout(base: string, materials: readonly ImportedMaterial[], opts: { taken?: Iterable<string> } = {}): ImportLayout {
  const used = new Set<string>([SHARED_FOLDER.toLowerCase()])
  for (const name of opts.taken ?? []) used.add(name.toLowerCase())
  const folders = new Map<string, string>()
  for (const m of materials) {
    if (folders.has(m.id)) continue
    const segment = materialFolderName(m.name)
    let name = segment
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${segment} (${n})`
    used.add(name.toLowerCase())
    folders.set(m.id, joinPath(base, name))
  }

  // Which of these materials read each texture.
  const readers = new Map<string, Set<string>>()
  for (const m of materials)
    for (const t of m.textureIds) {
      if (!t) continue
      let set = readers.get(t)
      if (!set) readers.set(t, set = new Set())
      set.add(m.id)
    }
  const shared = joinPath(joinPath(base, SHARED_FOLDER), TEXTURES_FOLDER)

  return {
    base,
    materialFolder: id => folders.get(id),
    textureFolder: id => {
      const by = readers.get(id)
      const only = by?.size === 1 ? folders.get([...by][0]) : undefined
      return only ? joinPath(only, TEXTURES_FOLDER) : shared
    },
    instanceFolder: parentId => joinPath(folders.get(parentId) ?? base, MATERIAL_INSTANCES_SUBFOLDER),
  }
}

/** A material's name as its folder's: one segment, never "." or "..". */
export function materialFolderName(name: string): string {
  const segment = folderSegment(name)
  return /^\.+$/.test(segment) ? 'Material' : segment
}
