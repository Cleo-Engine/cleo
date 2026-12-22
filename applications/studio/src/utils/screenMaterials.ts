import { CameraNode, Material, CustomMaterial, resolvePostChain } from 'cleo'
import type { Scene } from 'cleo'
import type { MaterialAsset } from './materials'
import { renumberChain } from './postChain'

// Node variable linking a camera's screen-space material passes to material assets. Holds an ORDERED LIST
// of asset ids as a JSON string: the node variable system has no array type.
export const SCREEN_MATERIAL_IDS_VAR = '__screenMaterialIds'

/** The ordered screen-material asset ids a camera references (empty when unset/corrupt). */
export function getScreenMaterialIds(node: CameraNode | null | undefined): string[] {
  const raw = node?.getVariable(SCREEN_MATERIAL_IDS_VAR)
  if (typeof raw !== 'string' || !raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((id: any) => typeof id === 'string') : []
  } catch {
    return []
  }
}

/** Persist the ordered asset-id list on the camera node (removes the variable when empty). */
export function setScreenMaterialIds(node: CameraNode, ids: string[]): void {
  if (ids.length === 0) node.removeVariable(SCREEN_MATERIAL_IDS_VAR)
  else node.setVariable(SCREEN_MATERIAL_IDS_VAR, JSON.stringify(ids), 'string')
}

/**
 * Rebuild the camera's live screenMaterials from an ordered list of material assets, skipping any that are
 * not screen-mode custom materials, and stamp the id link variable.
 * The materials serialize inline with the camera, so a runtime scene needs no asset library.
 */
export function applyScreenMaterials(node: CameraNode, assets: MaterialAsset[]): void {
  const mats: CustomMaterial[] = []
  const ids: string[] = []
  for (const asset of assets) {
    const mat = Material.parse(asset.material)
    if (mat instanceof CustomMaterial && mat.renderMode === 'screen') {
      mat.name = asset.name   // what a script finds it by (CameraNode.screenMaterial)
      mats.push(mat)
      ids.push(asset.id)
    }
  }
  node.screenMaterials = mats
  setScreenMaterialIds(node, ids)
}

/**
 * Give the camera the passes `nextIds`, looked up with `assetOf`; one that is gone, or no longer a screen material, is
 * left out. Its chain follows, so every pass that stays keeps its place, its switch and its size. A new one runs last,
 * on the art's own pixels when `added` says so.
 */
export function setScreenPasses(node: CameraNode, nextIds: readonly string[], assetOf: (id: string) => MaterialAsset | undefined,
                                added?: 'art' | 'screen'): void {
  const ids = getScreenMaterialIds(node)
  const assets = nextIds.map(assetOf).filter((a): a is MaterialAsset => !!a && isScreenMaterialAsset(a))
  const kept = assets.map(a => a.id)
  const fresh = added === 'art' ? kept.filter(id => !ids.includes(id)) : []
  // A camera nobody has reordered holds no chain, and its default order follows its materials by itself.
  const chain = node.postChain || fresh.length ? renumberChain(resolvePostChain(node.postChain, ids.length), ids, kept) : null
  applyScreenMaterials(node, assets)
  node.postChain = chain
    ? [...chain, ...fresh.map(id => ({ effect: `material:${kept.indexOf(id)}` as const, enabled: true, resolution: 'art' as const }))]
    : null
}

/** A material renamed: the passes that run it go by its new name, which is what a script finds one by. */
export function renameScreenPass(scene: Scene, id: string, name: string): void {
  for (const camera of scene.cameras) {
    const at = getScreenMaterialIds(camera).indexOf(id)
    if (at >= 0 && camera.screenMaterials[at]) camera.screenMaterials[at].name = name
  }
}

/** True when a serialized material (MaterialAsset.material) is a screen-mode custom material. */
export function isScreenMaterialAsset(asset: MaterialAsset): boolean {
  const m = asset.material
  return !!m && (m.customMaterial || (typeof m.type === 'string' && m.type.startsWith('customScreen:'))) && m.renderMode === 'screen'
}
