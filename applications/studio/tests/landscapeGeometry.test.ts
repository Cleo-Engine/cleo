import { beforeAll, describe, expect, it } from 'vitest'
import { LandscapeNode, Material, Terrain, TerrainMaterial, setDevice, setGLContext, WebGL2Device } from 'cleo'
import { defaultBlendRule } from 'cleo/terrain/terrainLayers'
import {
  buildLandscapeGeometryAsset, geometryBaseFor, landscapeConfigFor, linkLandscape, rebaseLinkedLandscapes, shapeOf, shapeOfLandscape,
} from '../src/utils/landscapeGeometry'
import { worldProducts, worldShape, worldSurfaces } from '../src/features/creator/creatorWorld'
import { buildLandscapeMaterial, type LandscapeMaterialFile } from '@cleo/app-kit/landscape/landscapeMaterial'
import { buildTerrainMaterialAsset } from '../src/utils/terrainMaterials'
import { creatorIds } from '../src/features/creator/creatorLinks'
import { compressTerrainData } from '../src/features/publish/terrainImages'
import type { LoadedWorld } from '../src/features/landscape/worldSources'

// A landscape's shape as an asset: built from heights and masks, placed and followed by scenes' landscapes (their own
// edits kept as a difference), and made from every Cleo Creator world, with the landscape material of its surfaces.

beforeAll(() => {
  let n = 0
  const constants: Record<string, number> = {
    UNSIGNED_SHORT: 0x1403, UNSIGNED_INT: 0x1405, ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893, STATIC_DRAW: 0x88e4, FLOAT: 0x1406, TRIANGLES: 0x0004,
  }
  const objects = new Set(['createVertexArray', 'createBuffer', 'createTexture'])
  const gl = new Proxy({}, {
    get: (_t, key: string) => (key in constants ? constants[key] : objects.has(key) ? () => ({ id: ++n }) : () => undefined),
  })
  setGLContext(gl as any)
  setDevice(new WebGL2Device(gl as unknown as WebGL2RenderingContext))
})

const R = 33, M = 16
const ridge = (amp: number) => {
  const h = new Float32Array(R * R)
  for (let r = 0; r < R; r++) for (let c = 0; c < R; c++) h[r * R + c] = amp * Math.sin((c / (R - 1)) * Math.PI)
  return h
}
const shape = (amp = 10, sand = 120) => ({ size: 64, resolution: R, heights: ridge(amp), maskRes: M, masks: new Map([['sand', new Uint8Array(M * M).fill(sand)]]) })

function landscape(): LandscapeNode {
  const node = new LandscapeNode('Ground', new Terrain({ size: 64, resolution: R, chunkQuads: 16, maskResolution: M }))
  const tm = TerrainMaterial.Create('basic', { color: [1, 1, 1] })
  tm.slots.push({ id: 'sand', name: 'Sand', material: Material.Basic({ color: [0.8, 0.7, 0.5] }), surfaceMaterialId: null,
                  tiling: 10, rule: defaultBlendRule(), allowFoliage: false, manual: true })
  node.terrain.layerStack.setBase(tm)
  return node
}
const sandOf = (t: Terrain) => t.layerStack.masks.readPatch(t.layerStack.slotChannel('sand')!, t.layerStack.masks.fullRegion()).data

describe('a Landscape Geometry asset', () => {
  it('keeps its revision for the same shape and raises it for a new one', () => {
    const a = buildLandscapeGeometryAsset({ shape: shape(), name: 'Hills', id: 'geo' })
    expect(a.revision).toBe(1)
    expect(buildLandscapeGeometryAsset({ shape: shape(), name: 'Hills', previous: a }).revision).toBe(1)
    const b = buildLandscapeGeometryAsset({ shape: shape(20), name: 'Hills', previous: a })
    expect(b).toMatchObject({ id: 'geo', revision: 2 })
  })

  it('reads its shape back: heights to 16 bits, masks by slot id', () => {
    const a = buildLandscapeGeometryAsset({ shape: shape(), name: 'Hills' })
    const s = shapeOf(a)
    expect(s.resolution).toBe(R)
    expect(s.heights[16]).toBeCloseTo(ridge(10)[16], 3)
    expect(s.masks.get('sand')![5]).toBe(120)
    expect(landscapeConfigFor(a)).toMatchObject({ size: 64, resolution: R, maskResolution: M })
  })

  it('places as a landscape of its shape, and gives a slot the landscape paints its mask', () => {
    const a = buildLandscapeGeometryAsset({ shape: shape(), name: 'Hills', id: 'geo' })
    const node = landscape()
    linkLandscape(node.terrain, a)
    expect(node.terrain.heights[R * 5 + 16]).toBeCloseTo(10, 2)
    expect(sandOf(node.terrain)[3]).toBe(120)
    expect(node.terrain.geometryLink?.geometryId).toBe('geo')
    // A slot the landscape does not have is left out.
    const other = buildLandscapeGeometryAsset({ shape: { ...shape(), masks: new Map([['rock', new Uint8Array(M * M)]]) }, name: 'x' })
    expect([...geometryBaseFor(other, node.terrain).baseMasks.keys()]).toEqual([])
  })

  it('reaches every landscape following it with its new revision, their own edits on top, and lets go when it is gone', () => {
    const a = buildLandscapeGeometryAsset({ shape: shape(), name: 'Hills', id: 'geo' })
    const node = landscape()
    linkLandscape(node.terrain, a)
    const h = Float32Array.from(node.terrain.heights)
    h[2 * R + 2] += 4
    node.terrain.setHeights(h)
    const b = buildLandscapeGeometryAsset({ shape: shape(20, 60), name: 'Hills', previous: a })
    const scene = { landscapes: [node] } as any
    expect(rebaseLinkedLandscapes([scene], [b])).toEqual([node])
    expect(node.terrain.heights[R * 5 + 16]).toBeCloseTo(20, 2)
    expect(node.terrain.heights[2 * R + 2]).toBeCloseTo(ridge(20)[2 * R + 2] + 4, 2)
    expect(sandOf(node.terrain)[3]).toBe(60)
    expect(rebaseLinkedLandscapes([scene], [b])).toEqual([])
    expect(rebaseLinkedLandscapes([scene], [])).toEqual([node])
    expect(node.terrain.geometryLink).toBeNull()
  })

  it('is the shape of a landscape saved as one', () => {
    const node = landscape()
    node.terrain.setHeights(ridge(7))
    node.terrain.layerStack.writeChannel('sand', new Uint8Array(M * M).fill(33), M)
    const s = shapeOfLandscape(node.terrain)
    expect(s.heights[16]).toBeCloseTo(7 * Math.sin(Math.PI / 2), 2)
    expect(s.masks.get('sand')![0]).toBe(33)
  })

  it('never reaches a published application: the link is stripped from the landscape', async () => {
    const a = buildLandscapeGeometryAsset({ shape: shape(), name: 'Hills', id: 'geo' })
    const node = landscape()
    linkLandscape(node.terrain, a)
    const json: any = { terrain: node.terrain.serialize(), children: [] }
    expect(json.terrain.link.landscapeGeometryId).toBe('geo')
    await compressTerrainData(json)
    expect(json.terrain.link).toBeUndefined()
  })
})

describe('a Cleo Creator world', () => {
  const world = (amp = 1): LoadedWorld => {
    const size = 8
    const height = { width: 9, height: 9, bitDepth: 16, data: new Float32Array(81).map((_, i) => ((i % 9) / 8) * amp) }
    const grass = new Uint8Array(size * size).fill(255), sand = new Uint8Array(size * size)
    for (let t = 0; t < size * size / 2; t++) { grass[t] = 0; sand[t] = 255 }
    return {
      name: 'Island', heightFile: 'island_height.png', height,
      manifest: {
        version: 2, resolution: 9, size: 100, minHeight: 0, maxHeight: 50, heightmap: { png: 'island_height.png' }, masks: {},
        layers: [
          { id: 'surf_grass', name: 'Grass', index: 0, kind: 'grass', color: [0.1, 0.3, 0.05] },
          { id: 'surf_sand', name: 'Sand', index: 1, kind: 'sand', color: [0.6, 0.5, 0.3] },
        ],
      } as any,
      weights: { size, planes: [grass, sand] },
    }
  }

  it('becomes a geometry painted with a landscape material of its surfaces, the slot ids its surface ids', () => {
    const p = worldProducts({ id: 'world_i', name: 'Island', revision: 3 }, world())
    expect(p.geometry.id).toBe(creatorIds.landscapeGeometry('world_i'))
    expect(p.geometry.defaultMaterialId).toBe(creatorIds.terrainMaterial('world_i'))
    expect(p.geometry.provenance).toMatchObject({ kind: 'creator', creatorId: 'world_i', revision: 3 })
    expect(p.materials.map(m => m.id)).toEqual([creatorIds.surface('world_i', 'surf_grass'), creatorIds.surface('world_i', 'surf_sand')])
    const tm = p.terrainMaterial.material
    expect(tm.surfaceMaterialId).toBe(creatorIds.surface('world_i', 'surf_grass'))
    expect(tm.slots.map((s: any) => [s.id, s.manual, s.surfaceMaterialId])).toEqual([['surf_sand', true, creatorIds.surface('world_i', 'surf_sand')]])
    const s = shapeOf(p.geometry)
    expect(s.size).toBe(100)
    expect(s.heights[8]).toBeCloseTo(50, 1)
    expect([...s.masks.keys()]).toEqual(['surf_sand'])
    expect(s.masks.get('surf_sand')![0]).toBe(255)
    expect(s.masks.get('surf_sand')![63]).toBe(0)
  })

  it('keeps its geometry revision when a new Creator revision changes only the look', () => {
    const first = worldProducts({ id: 'world_i', name: 'Island', revision: 1 }, world())
    const again = worldProducts({ id: 'world_i', name: 'Island', revision: 2 }, world(), { geometry: first.geometry })
    expect(again.geometry.revision).toBe(first.geometry.revision)
    const taller = worldProducts({ id: 'world_i', name: 'Island', revision: 3 }, world(2), { geometry: first.geometry })
    expect(taller.geometry.revision).toBe(first.geometry.revision + 1)
    expect(worldShape(world()).maskRes).toBe(8)
  })

  it('wears the looks its Creator surfaces were given, their maps as the textures the sync made', () => {
    const material: LandscapeMaterialFile = {
      format: 'cleo-landscape-material', version: 1,
      surfaces: [
        { id: 'surf_grass', name: 'Grass', kind: 'grass', tint: [0.9, 1, 0.8], tiling: 5, heightBlend: 0.2, normalStrength: 1.5, antiTiling: 0.7, allowFoliage: true,
          maps: { albedo: 'world_surf_grass_albedo.png', normal: 'world_surf_grass_normal.png', orm: 'world_gone.png' } },
        { id: 'surf_sand', name: 'Sand', kind: 'sand', tint: [1, 1, 1], tiling: 10, heightBlend: 0.6, normalStrength: 1, antiTiling: 0.5, allowFoliage: false,
          maps: { albedo: 'world_surfmap_surf_sand_albedo.jpg' } },
      ],
    }
    const synced = new Set(['world_surf_grass_albedo.png', 'world_surf_grass_normal.png', 'world_surfmap_surf_sand_albedo.jpg'])
    const textureOf = (f: string) => (synced.has(f) ? creatorIds.texture('world_i', f) : null)
    const p = worldProducts({ id: 'world_i', name: 'Island', revision: 4 }, world(), {}, { material, textureOf })
    const tm = TerrainMaterial.parse(p.terrainMaterial.material)
    expect(tm.tiling).toBeCloseTo(100 / 5)
    expect(tm.normalStrength).toBe(1.5)
    expect(tm.antiTiling).toBe(0.7)
    expect(tm.slots.map(s => [s.id, s.tiling, s.rule.heightBlend, s.allowFoliage])).toEqual([['surf_sand', 10, 0.6, false]])
    // A map whose file did not sync is left out; the ground keeps its tint.
    const ground = p.materials[0].material as any
    expect(ground.textures.baseColorTexture).toBe(creatorIds.texture('world_i', 'world_surf_grass_albedo.png'))
    expect(ground.textures.normalMap).toBe(creatorIds.texture('world_i', 'world_surf_grass_normal.png'))
    expect(ground.textures.roughnessMap).toBeUndefined()
    expect((p.materials[1].material as any).textures.baseColorTexture).toBe(creatorIds.texture('world_i', 'world_surfmap_surf_sand_albedo.jpg'))
    // Built by the builder the Creator's preview uses.
    const same = buildLandscapeMaterial(100, worldSurfaces(world().manifest.layers, material, textureOf), {
      materialIds: p.materials.map(m => m.id),
    })
    expect(p.terrainMaterial.material).toEqual(buildTerrainMaterialAsset(same, 'x', '', 'x').material)
  })

  it('makes a live surface a rule slot, with no mask of its own in the geometry', () => {
    const rule = { elevation: { enabled: true, min: 20, max: 1000, falloff: 4 }, slope: { enabled: false, min: 0, max: 90, falloff: 5 },
                   noise: { amount: 0.3, scale: 12, seed: 2 }, heightBlend: 0.6, opacity: 1 }
    const material: LandscapeMaterialFile = {
      format: 'cleo-landscape-material', version: 1,
      surfaces: [
        { id: 'surf_grass', name: 'Grass', tint: [1, 1, 1], tiling: 5, heightBlend: 0, normalStrength: 1, antiTiling: 0.5, allowFoliage: true, maps: {} },
        { id: 'surf_sand', name: 'Sand', tint: [1, 1, 1], tiling: 10, heightBlend: 0.6, normalStrength: 1, antiTiling: 0.5, allowFoliage: false, maps: {}, rule },
      ],
    }
    const p = worldProducts({ id: 'world_i', name: 'Island', revision: 5 }, world(), {}, { material, textureOf: () => null })
    const slot = TerrainMaterial.parse(p.terrainMaterial.material).slots[0]
    expect([slot.id, slot.manual]).toEqual(['surf_sand', false])
    expect(slot.rule.elevation).toEqual(rule.elevation)
    expect(slot.rule.noise).toEqual(rule.noise)
    expect(shapeOf(p.geometry).masks.has('surf_sand')).toBe(false)
  })

  it("falls back to its surfaces' colour hints when it brings no material file", () => {
    const surfaces = worldSurfaces(world().manifest.layers, null, () => null)
    expect(surfaces.map(s => [s.id, s.tint, s.allowFoliage])).toEqual([['surf_grass', [0.1, 0.3, 0.05], true], ['surf_sand', [0.6, 0.5, 0.3], false]])
    expect(worldSurfaces([], null, () => null).map(s => s.id)).toEqual(['ground'])
  })
})
