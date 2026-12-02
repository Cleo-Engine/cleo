import type { TextureAsset } from '../../utils/textureAssets'
import type { AssetProvenance, MaterialMapSlot, SourceAssetKind, SourceDownload } from './types'
import { provenanceKey } from './provenance'

// Downloaded textures whose bytes the project does not hold, and getting them back from where they came from.
//
// A texture keeps the provenance of the download that brought it (textureHints.ts), so when its image is gone the
// same download can be made again and the one file it was made from registered under its own id once more: every
// material, scene and foliage rule that names the id draws it again, and the record becomes image-sourced, so a
// save keeps the bytes this time. How the Valley's Poly Haven props lost theirs: a .gltf's maps were filed as
// "no stored image" while their Files were still being read (TextureManager.isAwaitingBytes).
//
// Pure: what is missing and which downloaded file is whose. useSourceRepair does the downloading.

/** One download whose textures are missing, and those textures. */
export interface MissingSourceGroup {
  /** provenanceKey + ':' + variant: one download. */
  readonly key: string
  readonly sourceId: string
  readonly sourceName: string
  readonly kind: SourceAssetKind
  readonly assetId: string
  readonly variant: string
  /** The asset's name in the source ('Brass Pot 02'). */
  readonly name: string
  readonly textures: readonly TextureAsset[]
}

/**
 * The downloaded textures among `textures` that have no bytes, grouped by the download that brought them (first
 * seen first). `hasBytes(id)` says whether the live texture holds its encoded image (or is still reading it). A
 * pack has no bytes of its own to fetch, so it is never missing here.
 */
export function missingSourceTextures(textures: readonly TextureAsset[], hasBytes: (id: string) => boolean): MissingSourceGroup[] {
  const groups = new Map<string, { p: AssetProvenance; textures: TextureAsset[] }>()
  for (const t of textures) {
    const p = t.provenance
    if (!p || t.source.kind === 'pack' || hasBytes(t.id)) continue
    const key = `${provenanceKey(p)}:${p.variant}`
    const group = groups.get(key) ?? { p, textures: [] }
    group.textures.push(t)
    groups.set(key, group)
  }
  return [...groups].map(([key, { p, textures: list }]) => ({
    key, sourceId: p.sourceId, sourceName: p.sourceName, kind: p.kind, assetId: p.assetId, variant: p.variant,
    name: p.name, textures: list,
  }))
}

/**
 * The missing textures an asset needs: those named by `textureIds` (a model's or material's own list, or a
 * texture's id) that are in `missing`. What a context menu on one asset repairs.
 */
export function missingFor(missing: readonly MissingSourceGroup[], textureIds: readonly string[]): MissingSourceGroup[] {
  const wanted = new Set(textureIds)
  const out: MissingSourceGroup[] = []
  for (const g of missing) {
    const textures = g.textures.filter(t => wanted.has(t.id))
    if (textures.length) out.push({ ...g, textures })
  }
  return out
}

/** `uniqueTextureId` names a taken id's next copy 'name.jpg (2)': the file it was made from is 'name.jpg'. */
export function fileNameOfTextureId(id: string): string {
  return id.replace(/ \(\d+\)$/, '')
}

/**
 * The file of a fresh download that `texture` was made from, or null:
 * - a model's map by its file name (a model import registers each map under its file name);
 * - a material's map by the slot it was downloaded for (`provenance.part`).
 * An HDRI's faces are not files of the download: they are cut from its panorama (useSourceRepair).
 */
export function fileForTexture(texture: TextureAsset, download: SourceDownload): File | null {
  if (download.kind === 'model') {
    const name = fileNameOfTextureId(texture.id).toLowerCase()
    return download.files.find(f => f.name.toLowerCase() === name) ?? null
  }
  if (download.kind === 'material') {
    const part = texture.provenance?.part as MaterialMapSlot | undefined
    return (part && download.maps[part]) || null
  }
  return null
}
