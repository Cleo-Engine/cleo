// Landscape Geometry (`.landscape`): a landscape's SHAPE as an asset -- its heights over a square and the paint masks
// of its landscape material's paint-only slots -- which a scene's Landscape node links like a model node links its
// model. Dropped into a scene it becomes a landscape wearing the asset's landscape material; sculpted and painted
// there, it keeps those edits as a difference from the asset (engine terrain/terrainLink.ts), so a new revision of
// the asset (the World Creator publishing again, "Save edits to asset" in another scene) is taken in with them on
// top. The World Creator's worlds arrive as one, in /Creator/World.

import { Terrain, type LandscapeNode, type Scene } from 'cleo'
import {
  decodeTerrainShape, encodeTerrainShape, resampleGrid, type TerrainGeometryLink, type TerrainShape,
} from 'cleo/terrain/terrainLink'
import { resamplePlane } from 'cleo/terrain/splatmapIO'
import { cryptoRandomId } from './ids'

export interface LandscapeGeometryAsset {
  id: string
  name: string
  /** Raised each time the shape changes: what a linked landscape compares to know it is behind. */
  revision: number
  /** A digest of the shape, so writing the same shape again is not a new revision. */
  contentHash: string
  thumbnail?: string
  /** The landscape material (`.tmat`) a landscape made from it starts with. */
  defaultMaterialId?: string | null
  /** Where it came from: a World Creator world's library id and revision. */
  provenance?: { kind: 'creator'; creatorId: string; revision: number; exportHash?: string }
  /** The shape, in a landscape save's own fields (engine `encodeTerrainShape`). */
  terrain: any
}

/** What a drag of a Landscape Geometry asset carries: its id. */
export const LANDSCAPE_GEOMETRY_DRAG_MIME = 'text/cleo-landscape-geometry'

/** The landscape's link to its asset, as the node carries it in the scene (engine `TerrainGeometryLink`). */
export const geometryIdOf = (terrain: Pick<Terrain, 'geometryLink'> | null | undefined): string | null => terrain?.geometryLink?.geometryId ?? null

/** FNV-1a over the bytes of the shape's fields (the heights and masks are strings already). */
export function shapeHash(terrainJson: any): string {
  let h = 0x811c9dc5
  const text = `${terrainJson?.size}|${terrainJson?.resolution}|${terrainJson?.heightMin}|${terrainJson?.heightMax}|${terrainJson?.heights ?? ''}|${JSON.stringify(terrainJson?.layerStack?.slotChannels ?? {})}|${terrainJson?.layerStack?.masks ?? ''}`
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 }
  return `${text.length.toString(36)}-${h.toString(36)}`
}

/**
 * A Landscape Geometry asset for `shape`. With `previous` (the same id), its revision is kept when the shape is the
 * same and raised when it is not, and its thumbnail and default material carry over unless given.
 */
export function buildLandscapeGeometryAsset(opts: {
  shape: TerrainShape; name: string; id?: string; previous?: LandscapeGeometryAsset | null
  defaultMaterialId?: string | null; provenance?: LandscapeGeometryAsset['provenance']; thumbnail?: string
}): LandscapeGeometryAsset {
  const terrain = encodeTerrainShape(opts.shape)
  const contentHash = shapeHash(terrain)
  const prev = opts.previous ?? null
  const revision = prev ? (prev.contentHash === contentHash ? prev.revision : prev.revision + 1) : 1
  return {
    id: opts.id ?? prev?.id ?? cryptoRandomId(),
    name: opts.name,
    revision,
    contentHash,
    terrain,
    ...((opts.thumbnail ?? prev?.thumbnail) ? { thumbnail: opts.thumbnail ?? prev?.thumbnail } : {}),
    defaultMaterialId: opts.defaultMaterialId !== undefined ? opts.defaultMaterialId : prev?.defaultMaterialId ?? null,
    ...(opts.provenance ?? prev?.provenance ? { provenance: opts.provenance ?? prev?.provenance } : {}),
  }
}

const shapes = new Map<string, { key: string; shape: TerrainShape }>()

/** The asset's shape, decoded once per revision. */
export function shapeOf(asset: LandscapeGeometryAsset): TerrainShape {
  const key = `${asset.revision}:${asset.contentHash}`
  const hit = shapes.get(asset.id)
  if (hit?.key === key) return hit.shape
  const shape = decodeTerrainShape(asset.terrain)
  shapes.set(asset.id, { key, shape })
  return shape
}

/**
 * The asset's shape as `terrain` would wear it: heights at its resolution (stretched to its size, as a heightmap
 * import does), and the masks of the slots this landscape paints (by slot id) at its mask resolution.
 */
export function geometryBaseFor(asset: LandscapeGeometryAsset, terrain: Terrain): { base: Float32Array; baseMasks: Map<string, Uint8Array> } {
  const shape = shapeOf(asset)
  const base = resampleGrid(shape.heights, shape.resolution, terrain.resolution)
  const baseMasks = new Map<string, Uint8Array>()
  const M = terrain.layerStack.maskResolution
  for (const [id, plane] of shape.masks) {
    if (terrain.layerStack.channelOf(id) === undefined) continue
    baseMasks.set(id, resamplePlane(plane, shape.maskRes, M))
  }
  return { base, baseMasks }
}

/**
 * Link `terrain` to `asset`. By default it takes the asset's shape (a new landscape, or one replaced by it); with
 * `keepCurrentHeights` it keeps what it is, which becomes its own edits on top of the asset (a landscape imported from
 * the same world before links existed).
 */
export function linkLandscape(terrain: Terrain, asset: LandscapeGeometryAsset, opts: { keepCurrentHeights?: boolean } = {}): void {
  const { base, baseMasks } = geometryBaseFor(asset, terrain)
  if (!opts.keepCurrentHeights) {
    terrain.setHeights(base)
    for (const [id, plane] of baseMasks) terrain.layerStack.writeChannel(id, plane, terrain.layerStack.maskResolution)
  }
  const link: TerrainGeometryLink = { geometryId: asset.id, revision: asset.revision, base, baseMasks }
  terrain.setGeometryLink(link)
}

/**
 * Every linked landscape in `scenes` whose asset moved on to a new revision, rebased onto it (its own edits kept),
 * and every landscape whose asset is gone, unlinked (it keeps its shape). Returns the landscapes that changed.
 */
export function rebaseLinkedLandscapes(scenes: Iterable<Scene>, assets: readonly LandscapeGeometryAsset[]): LandscapeNode[] {
  const byId = new Map(assets.map(a => [a.id, a]))
  const changed: LandscapeNode[] = []
  for (const scene of scenes) {
    for (const node of scene.landscapes ?? []) {
      const terrain = node.terrain
      const link = terrain?.geometryLink
      if (!link) continue
      const asset = byId.get(link.geometryId)
      if (!asset) { terrain.setGeometryLink(null); changed.push(node); continue }
      if (asset.revision === link.revision) continue
      terrain.rebaseGeometry({ revision: asset.revision, ...geometryBaseFor(asset, terrain) })
      changed.push(node)
    }
  }
  return changed
}

/** The shape of a landscape as it is now: its heights and its paint-only slots' masks. */
export function shapeOfLandscape(terrain: Terrain): TerrainShape {
  return decodeTerrainShape(terrain.serialize())
}

/** A landscape linked to an asset: whether it has any edits of its own (heights or paint) on top of it. */
export function hasOwnEdits(terrain: Terrain): boolean {
  const json = terrain.serialize()
  return !!json.link && (!!json.link.heightDelta || !!json.link.maskDelta)
}

/**
 * A shaded relief of the shape as a PNG data URL (light from the north-west, height as brightness), for the explorer.
 * Empty where there is no canvas (a worker, a test).
 */
export function hillshadeThumbnail(shape: TerrainShape, size = 128): string {
  if (typeof document === 'undefined') return ''
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''
  const img = ctx.createImageData(size, size)
  const R = shape.resolution, h = shape.heights
  let lo = Infinity, hi = -Infinity
  for (const v of h) { if (v < lo) lo = v; if (v > hi) hi = v }
  const span = hi - lo || 1
  const cell = shape.size / Math.max(1, R - 1)
  const at = (c: number, r: number) => h[Math.min(R - 1, Math.max(0, r)) * R + Math.min(R - 1, Math.max(0, c))]
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const c = Math.round((x / (size - 1)) * (R - 1)), r = Math.round((y / (size - 1)) * (R - 1))
    const dx = (at(c + 1, r) - at(c - 1, r)) / (2 * cell), dz = (at(c, r + 1) - at(c, r - 1)) / (2 * cell)
    const len = Math.hypot(dx, 1, dz)
    const shade = Math.max(0, (-dx * -0.6 + 1 * 0.6 + -dz * -0.5) / len / Math.hypot(0.6, 0.6, 0.5))
    const t = (at(c, r) - lo) / span
    const k = (y * size + x) * 4
    img.data[k] = Math.round(255 * Math.min(1, 0.25 + 0.55 * shade + 0.15 * t))
    img.data[k + 1] = Math.round(255 * Math.min(1, 0.27 + 0.55 * shade + 0.12 * t))
    img.data[k + 2] = Math.round(255 * Math.min(1, 0.24 + 0.5 * shade + 0.08 * t))
    img.data[k + 3] = 255
  }
  ctx.putImageData(img, 0, 0)
  return canvas.toDataURL('image/png')
}

/** A new landscape's config for an asset: its size, its resolution (Studio landscapes go to 513), default chunks. */
export function landscapeConfigFor(asset: LandscapeGeometryAsset): { size: number; resolution: number; chunkQuads: number; maskResolution?: number } {
  const shape = shapeOf(asset)
  const resolution = Math.min(513, shape.resolution)
  return { size: shape.size, resolution, chunkQuads: 32, ...(shape.maskRes ? { maskResolution: Math.min(2048, shape.maskRes) } : {}) }
}
