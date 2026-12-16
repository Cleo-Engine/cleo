import type { Node, Scene } from 'cleo'
import { toast } from '@cleo/app-kit/feedback/toastStore'
import type { AssetLibs } from '../../utils/assetHash'
import type { MaterialAsset } from '../../utils/materials'
import { modelAssetGlb, nodesGlb, saveGlb } from './gltfExport'

// What Studio's menus run for Export as glTF (docs/studio/models-and-materials.md › Export as glTF): the selected nodes
// (the scene tree's menu), a model asset (the Assets panel's), the open scene (Project ▸ Export ▸ Scene as glTF). Each
// says how it went in a toast.

const megabytes = (n: number) => `${(n / 1e6).toFixed(n < 1e6 ? 2 : 1)} MB`

async function run(what: string, name: string, make: () => Promise<Uint8Array>): Promise<void> {
  try {
    const bytes = await make()
    saveGlb(bytes, name)
    toast.success(`Exported ${what} as glTF (${megabytes(bytes.byteLength)}).`)
  } catch (err) {
    toast.error(`Could not export ${what}: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/** The nodes and everything under them, as `<name>.glb`. */
export function exportNodesAsGlb(nodes: readonly Node[], name: string, materials: readonly MaterialAsset[]): Promise<void> {
  if (!nodes.length) { toast.info('Nothing to export: select the nodes to export first.'); return Promise.resolve() }
  return run(nodes.length === 1 ? `"${nodes[0].name}"` : `${nodes.length} nodes`, name, () => nodesGlb(nodes, materials))
}

/** The scene's nodes (not Studio's own), as `<scene name>.glb`. */
export function exportSceneAsGlb(scene: Scene, name: string, materials: readonly MaterialAsset[]): Promise<void> {
  const nodes = scene.root.children.filter(c => !c.isEditorOwned && !c.name.startsWith('__'))
  return run(`the scene "${name}"`, name, () => nodesGlb(nodes, materials))
}

/** Model asset `modelId`, with its skeleton, materials and the clips on its rig. */
export function exportModelAsGlb(modelId: string, libs: AssetLibs): Promise<void> {
  const asset = libs.models.find(m => m.id === modelId)
  if (!asset) { toast.error('That model is not in the project any more.'); return Promise.resolve() }
  return run(`"${asset.name}"`, asset.name, () => modelAssetGlb(asset, libs.materials, libs.animations ?? []))
}
