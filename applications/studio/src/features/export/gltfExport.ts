import { TextureManager, type Node } from 'cleo'
import { sceneGlb } from '@cleo/app-kit/gltf/sceneGlb'
import { studioModelGlb } from '@cleo/app-kit/gltf/modelGlb'
import type { GlbTexture } from '@cleo/app-kit/gltf/glbMaterials'
import { clipsOnRig, partMaterialIds, partMaterials, studioModelParts } from '@cleo/app-kit/creatorLibrary/studioModels'
import type { ModelAsset } from '../../utils/models'
import type { MaterialAsset } from '../../utils/materials'

// Export as glTF: a model asset (its parts, skeleton, materials and the clips on its rig), the selected nodes, or the
// whole scene, written as one .glb (the app-kit's gltf/ writers) and saved. For another tool to open: a 3D package, a
// viewer, another engine, a twin platform. A node's variables and groups ride in its glTF `extras`, so the ids that
// tie a part to its data travel with it, and come back as variables when the file is imported here again.

type Json = Record<string, any>

/** Every texture id the materials in `json` (a node subtree, models, Instanced Model prototypes) draw. */
export function textureIdsIn(json: unknown, out = new Set<string>()): Set<string> {
  const visit = (v: unknown, inMaterial: boolean) => {
    if (Array.isArray(v)) { for (const x of v) visit(x, inMaterial); return }
    if (!v || typeof v !== 'object') return
    for (const [key, inner] of Object.entries(v as Json)) {
      if (key === 'geometry' || key === 'instances') continue
      if (inMaterial && key === 'textures' && inner && typeof inner === 'object') {
        for (const id of Object.values(inner as Json)) if (typeof id === 'string' && id) out.add(id)
        continue
      }
      visit(inner, inMaterial || key === 'material' || key === 'materials')
    }
  }
  visit(json, false)
  return out
}

/** The image types every glTF reader takes (PNG, JPEG) or one extension away (WebP). */
const GLTF_IMAGES = new Set(['image/png', 'image/jpeg', 'image/webp'])

/** Another image type (TGA, BMP, TIFF, GIF) drawn again as a PNG. Null when this browser cannot decode it. */
async function asPng(bytes: Uint8Array, mime: string): Promise<Uint8Array | null> {
  try {
    const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: mime }))
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0)
    bitmap.close()
    return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer())
  } catch {
    return null
  }
}

/** The bytes of textures `ids`, each as an image a glTF reader takes. A texture with no bytes (one drawn by code) is left out. */
export async function glbTextures(ids: Iterable<string>): Promise<GlbTexture[]> {
  const out: GlbTexture[] = []
  for (const t of TextureManager.Instance.serializeTextureBytes(ids)) {
    const mime = (t.mime || 'image/png').toLowerCase()
    if (GLTF_IMAGES.has(mime)) { out.push({ id: t.id, bytes: t.bytes, mime }); continue }
    const png = await asPng(t.bytes, mime)
    if (png) out.push({ id: t.id, bytes: png, mime: 'image/png' })
  }
  return out
}

/** `nodes` and everything under them as one .glb, side by side at its root. */
export async function nodesGlb(nodes: readonly Node[], materials: readonly MaterialAsset[]): Promise<Uint8Array> {
  const roots = await Promise.all(nodes.map(n => n.serialize()))
  // A node holds its own copy of its material, so its maps are found in it; the library only names the materials.
  const ids = textureIdsIn(roots)
  return sceneGlb({ roots, textures: await glbTextures(ids), materials: materials.map(m => ({ id: m.id, name: m.name })) })
}

/** A model asset as one .glb: its parts, its skeleton and skin, its materials and the clips on its rig. */
export async function modelAssetGlb(asset: ModelAsset, materials: readonly MaterialAsset[], animations: readonly unknown[]): Promise<Uint8Array> {
  const parts = studioModelParts(asset.nodeJson)
  const linked = new Set(parts.flatMap(p => partMaterialIds(p)).filter((x): x is string => !!x))
  const library = materials.filter(m => linked.has(m.id) && m.material).map(m => ({ id: m.id, name: m.name, material: m.material as Json }))
  const ids = new Set<string>(asset.textureIds ?? [])
  for (const p of parts) for (const m of partMaterials(p)) textureIdsIn({ material: m }, ids)
  for (const m of library) textureIdsIn({ material: m.material }, ids)
  const clips = clipsOnRig(asset.rigId, animations as Json[])
  const { glb } = studioModelGlb({ nodeJson: asset.nodeJson, materials: library, clips, textures: await glbTextures(ids) })
  return glb
}

/** A file name from `name`: nothing a file system refuses. */
export function glbFileName(name: string): string {
  return `${name.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'export'}.glb`
}

/** Save `bytes` as `<name>.glb`: the desktop app asks where, a browser downloads it. */
export function saveGlb(bytes: Uint8Array, name: string): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'model/gltf-binary' }))
  const a = document.createElement('a')
  a.href = url
  a.download = glbFileName(name)
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
