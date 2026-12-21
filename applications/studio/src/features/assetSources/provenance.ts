import type { ModelAsset } from '../../utils/models'
import type { MaterialAsset } from '../../utils/materials'
import type { TextureAsset } from '../../utils/textureAssets'
import { CUBE_FACES } from 'cleo/core/math'
import type { AssetProvenance, SourceAssetKind } from './types'

// What the project already holds of an asset source's assets, read from the `provenance` its assets keep. A drop of
// an asset the project has is placed again from the library, without another download, and the browser marks the
// cards of what is already in.

export interface SourceAssetRef {
  readonly sourceId: string
  readonly kind: SourceAssetKind
  readonly assetId: string
  /** The download wanted; absent matches any. */
  readonly variant?: string
}

export interface SourceLibraries {
  readonly models: readonly ModelAsset[]
  readonly materials: readonly MaterialAsset[]
  readonly textures: readonly TextureAsset[]
}

/** The key the browser's "in project" index uses. */
export function provenanceKey(p: Pick<AssetProvenance, 'sourceId' | 'kind' | 'assetId'>): string {
  return `${p.sourceId}:${p.kind}:${p.assetId}`
}

const matches = (p: AssetProvenance | undefined, ref: SourceAssetRef): p is AssetProvenance =>
  !!p && p.sourceId === ref.sourceId && p.kind === ref.kind && p.assetId === ref.assetId
    && (ref.variant === undefined || p.variant === ref.variant)

/** The project's assets made from one source asset, or empty when it has none. */
export type FoundSourceAssets =
  | { kind: 'model'; models: ModelAsset[]; materials: MaterialAsset[] }
  | { kind: 'material'; material: MaterialAsset }
  | { kind: 'hdri'; faceTextureIds: string[]; name: string; panoramaTextureId?: string }

/**
 * What the project already holds of `ref`, or null. A model is every model asset of its download (an import that
 * separated its parts makes several) with the materials of the same download; a material is its material asset;
 * an HDRI sky counts only with all six faces present, in CUBE_FACES order.
 */
export function findSourceAssets(libs: SourceLibraries, ref: SourceAssetRef): FoundSourceAssets | null {
  if (ref.kind === 'model') {
    const models = libs.models.filter(m => matches(m.provenance, ref))
    if (!models.length) return null
    const variant = models[0].provenance!.variant
    const materials = libs.materials.filter(m => matches(m.provenance, { ...ref, variant }))
    return { kind: 'model', models: models.filter(m => m.provenance!.variant === variant), materials }
  }
  if (ref.kind === 'material') {
    const material = libs.materials.find(m => matches(m.provenance, ref))
    return material ? { kind: 'material', material } : null
  }
  // An HDRI is six face textures of one download: group by variant and take the first complete one.
  const byVariant = new Map<string, Map<string, TextureAsset>>()
  for (const t of libs.textures) {
    if (!matches(t.provenance, ref) || !t.provenance.part) continue
    const faces = byVariant.get(t.provenance.variant) ?? new Map<string, TextureAsset>()
    if (!faces.has(t.provenance.part)) faces.set(t.provenance.part, t)
    byVariant.set(t.provenance.variant, faces)
  }
  for (const faces of byVariant.values()) {
    if (!CUBE_FACES.every(f => faces.has(f))) continue
    const first = faces.get(CUBE_FACES[0])!
    // Its panorama, when the download made one (a sky brought in before panoramas has none).
    const panorama = faces.get('panorama')
    return { kind: 'hdri', faceTextureIds: CUBE_FACES.map(f => faces.get(f)!.id), name: first.provenance!.name, ...(panorama ? { panoramaTextureId: panorama.id } : {}) }
  }
  return null
}

/** Every source asset the project holds, by provenanceKey, with the variants it holds. */
export function provenanceIndex(libs: SourceLibraries): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>()
  const add = (p: AssetProvenance | undefined) => {
    if (!p) return
    const key = provenanceKey(p)
    const set = out.get(key) ?? new Set<string>()
    set.add(p.variant)
    out.set(key, set)
  }
  for (const m of libs.models) add(m.provenance)
  for (const m of libs.materials) if (m.provenance?.kind === 'material') add(m.provenance)
  // An HDRI shows as in the project only once it is whole: findSourceAssets decides.
  const hdris = new Map<string, AssetProvenance>()
  for (const t of libs.textures) if (t.provenance?.kind === 'hdri') hdris.set(`${provenanceKey(t.provenance)}:${t.provenance.variant}`, t.provenance)
  for (const p of hdris.values()) if (findSourceAssets(libs, { ...p, variant: p.variant })) add(p)
  return out
}
