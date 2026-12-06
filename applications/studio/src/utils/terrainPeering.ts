import { autoTileMask } from 'cleo'
import type { TerrainSet, TileMeta, WangKind } from 'cleo'

// A terrain's tiles as Godot paints them: each tile of the set says, side by side and corner by corner, which of its
// neighbours are the same terrain (its PEERING bits), and the rules the painter reads (TerrainSet.tiles, mask ->
// tiles) follow from the tiles. On the atlas a tile is split three by three: the middle makes it one of the terrain's
// tiles, the sides and corners are its bits.
//
// The mask is the engine's (autotile.ts autoTileMask), over the neighbours in ring order N, NE, E, SE, S, SW, W, NW:
// an edge set keeps the four sides (bit i = ring 2i), a corner set the four corners (bit i = ring 2i + 1), a blob
// set all eight (bit i = ring i), with a corner only counted where both its sides are.

/** A tile's 3 x 3 zones, row by row from the top-left; 4 is the middle. */
export type PeeringZone = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8

export const MIDDLE_ZONE: PeeringZone = 4

/** Each zone's place in the neighbour ring (N first, clockwise), or -1 for the middle. */
const RING_OF_ZONE = [7, 0, 1, 6, -1, 2, 5, 4, 3] as const

/** The zones a terrain kind paints: an edge set its sides, a corner set its corners, a blob set all eight. */
export function peeringZones(kind: WangKind): PeeringZone[] {
  if (kind === 'edge') return [1, 5, 7, 3]
  if (kind === 'corner') return [2, 8, 6, 0]
  return [0, 1, 2, 3, 5, 6, 7, 8]
}

/** The mask bit a zone stands for in a set of `kind`, or -1 when the kind has no bit there. */
export function bitOfZone(kind: WangKind, zone: PeeringZone): number {
  const ring = RING_OF_ZONE[zone]
  if (ring < 0) return -1
  if (kind === 'blob') return ring
  if (kind === 'edge') return ring % 2 === 0 ? ring / 2 : -1
  return ring % 2 === 1 ? (ring - 1) / 2 : -1
}

/** The ring of eight neighbours a mask of `kind` says are the same terrain. */
export function ringOfMask(kind: WangKind, mask: number): boolean[] {
  const ring = new Array<boolean>(8).fill(false)
  for (let zone = 0 as PeeringZone; zone <= 8; zone = (zone + 1) as PeeringZone) {
    const bit = bitOfZone(kind, zone)
    if (bit >= 0 && (mask >> bit) & 1) ring[RING_OF_ZONE[zone]] = true
  }
  return ring
}

/** Whether a mask of `kind` has the zone's bit. */
export function zoneSet(kind: WangKind, mask: number, zone: PeeringZone): boolean {
  const bit = bitOfZone(kind, zone)
  return bit >= 0 && ((mask >> bit) & 1) === 1
}

/** The mask with the zone's bit flipped. */
export function toggleZone(kind: WangKind, mask: number, zone: PeeringZone): number {
  const bit = bitOfZone(kind, zone)
  return bit < 0 ? mask : mask ^ (1 << bit)
}

/** The mask as the painter will look it up: a blob corner without both of its sides does not count. */
export function normalizeTerrainMask(kind: WangKind, mask: number): number {
  return autoTileMask(kind, ringOfMask(kind, mask))
}

/** A mask of one kind read as another: the sides and corners both kinds have are kept. */
export function convertTerrainMask(from: WangKind, to: WangKind, mask: number): number {
  const ring = ringOfMask(from, mask)
  let out = 0
  for (let zone = 0 as PeeringZone; zone <= 8; zone = (zone + 1) as PeeringZone) {
    const bit = bitOfZone(to, zone)
    if (bit >= 0 && ring[RING_OF_ZONE[zone]]) out |= 1 << bit
  }
  return out
}

/**
 * A click on a zone of a tile, painting the terrain `setId`: the middle adds the tile to the terrain or takes it out;
 * a side or corner adds the tile if it is not in yet, with that bit, and flips the bit if it is. A tile of another
 * terrain joins this one. Returns the tile's new `terrain` (undefined: none).
 */
export function paintPeering(meta: TileMeta | undefined, setId: number, kind: WangKind, zone: PeeringZone): TileMeta['terrain'] {
  const own = meta?.terrain?.id === setId ? meta.terrain : undefined
  if (zone === MIDDLE_ZONE) return own ? undefined : { id: setId, mask: 0 }
  if (bitOfZone(kind, zone) < 0) return meta?.terrain
  return { id: setId, mask: toggleZone(kind, own?.mask ?? 0, zone) }
}

/**
 * The rules of terrain `set` as its tiles give them: every tile of the terrain under the mask its bits make, in tile
 * order. What the painter reads; derived, so a tile's bits are the one place a terrain is authored.
 */
export function terrainRules(tiles: Record<number, TileMeta>, set: Pick<TerrainSet, 'id' | 'kind'>): Record<number, number[]> {
  const rules: Record<number, number[]> = {}
  for (const index of Object.keys(tiles).map(Number).sort((a, b) => a - b)) {
    const t = tiles[index]?.terrain
    if (!t || t.id !== set.id) continue
    const mask = normalizeTerrainMask(set.kind, t.mask)
    ;(rules[mask] ??= []).push(index)
  }
  return rules
}

/** An asset with terrain `setId`'s rules rebuilt from its tiles. */
export function rebuildTerrainRules<A extends { tiles: Record<number, TileMeta>; terrains: TerrainSet[] }>(asset: A, setId: number): A {
  return {
    ...asset,
    terrains: asset.terrains.map(set => (set.id === setId ? { ...set, tiles: terrainRules(asset.tiles, set) } : set)),
  }
}

/** An asset with terrain `setId` turned to another kind: its tiles' bits read across, its rules rebuilt. */
export function changeTerrainKind<A extends { tiles: Record<number, TileMeta>; terrains: TerrainSet[] }>(asset: A, setId: number, kind: WangKind): A {
  const set = asset.terrains.find(t => t.id === setId)
  if (!set || set.kind === kind) return asset
  const tiles = { ...asset.tiles }
  for (const key of Object.keys(tiles)) {
    const meta = tiles[Number(key)]
    if (meta.terrain?.id !== setId) continue
    tiles[Number(key)] = { ...meta, terrain: { id: setId, mask: convertTerrainMask(set.kind, kind, meta.terrain.mask) } }
  }
  const terrains = asset.terrains.map(t => (t.id === setId ? { ...t, kind } : t))
  return rebuildTerrainRules({ ...asset, tiles, terrains }, setId)
}

/** The colours terrains are told apart by on the atlas, by their place in the tileset's list. */
const TERRAIN_COLOURS = ['#f0a030', '#38b6f0', '#62d062', '#f06496', '#b48cff', '#e8d840']

/** Terrain `setId`'s colour on the atlas and its card. */
export function terrainColour(sets: readonly Pick<TerrainSet, 'id'>[], setId: number): string {
  const i = sets.findIndex(s => s.id === setId)
  return TERRAIN_COLOURS[(i < 0 ? 0 : i) % TERRAIN_COLOURS.length]
}
