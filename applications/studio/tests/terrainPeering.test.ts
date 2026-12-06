import { describe, it, expect } from 'vitest'
import { autoTileMask } from 'cleo'
import type { TerrainSet, TileMeta } from 'cleo'
import {
  MIDDLE_ZONE, bitOfZone, changeTerrainKind, convertTerrainMask, normalizeTerrainMask, paintPeering, peeringZones,
  rebuildTerrainRules, ringOfMask, terrainColour, terrainRules, toggleZone, zoneSet, type PeeringZone,
} from '../src/utils/terrainPeering'

// A terrain authored Godot's way: each tile's middle says it belongs, its sides and corners which neighbours are the
// same terrain, and the rules the painter reads are rebuilt from the tiles.

// The atlas zones: 0 1 2 / 3 4 5 / 6 7 8 (row by row from the top-left).
const N = 1, E = 5, S = 7, W = 3, NE = 2, SE = 8, SW = 6, NW = 0
const ALL_ZONES: PeeringZone[] = [0, 1, 2, 3, 4, 5, 6, 7, 8]

describe('peering zones and mask bits', () => {
  it('give an edge set its sides, a corner set its corners and a blob set all eight', () => {
    expect(peeringZones('edge').sort()).toEqual([N, W, E, S].sort())
    expect(peeringZones('corner').sort()).toEqual([NW, NE, SW, SE].sort())
    expect(peeringZones('blob')).toHaveLength(8)
    expect(peeringZones('blob')).not.toContain(MIDDLE_ZONE)
  })

  it('agree with the engine’s mask: each zone’s bit is the one its neighbour sets', () => {
    const ringOfZone: Record<number, number> = { [N]: 0, [NE]: 1, [E]: 2, [SE]: 3, [S]: 4, [SW]: 5, [W]: 6, [NW]: 7 }
    for (const kind of ['edge', 'corner', 'blob'] as const) {
      for (const zone of peeringZones(kind)) {
        const same = new Array<boolean>(8).fill(false)
        same[ringOfZone[zone]] = true
        // A blob corner only counts with both its sides: give it them, then take their bits back out.
        if (kind === 'blob' && ringOfZone[zone] % 2 === 1) {
          same[(ringOfZone[zone] + 7) % 8] = true
          same[(ringOfZone[zone] + 1) % 8] = true
          const sides = (1 << ((ringOfZone[zone] + 7) % 8)) | (1 << ((ringOfZone[zone] + 1) % 8))
          expect(autoTileMask(kind, same) & ~sides).toBe(1 << bitOfZone(kind, zone))
        } else {
          expect(autoTileMask(kind, same)).toBe(1 << bitOfZone(kind, zone))
        }
      }
    }
  })

  it('give the middle no bit, nor a zone a kind does not paint', () => {
    expect(bitOfZone('blob', MIDDLE_ZONE)).toBe(-1)
    expect(bitOfZone('edge', NE)).toBe(-1)
    expect(bitOfZone('corner', N)).toBe(-1)
  })

  it('toggle a zone’s bit and read it back', () => {
    let mask = 0
    mask = toggleZone('edge', mask, E)
    expect(zoneSet('edge', mask, E)).toBe(true)
    expect(zoneSet('edge', mask, N)).toBe(false)
    mask = toggleZone('edge', mask, E)
    expect(mask).toBe(0)
    expect(toggleZone('edge', 3, NE)).toBe(3)
  })

  it('read a mask back as the ring of neighbours it says are the same', () => {
    const ring = ringOfMask('edge', (1 << bitOfZone('edge', N)) | (1 << bitOfZone('edge', W)))
    expect(ring).toEqual([true, false, false, false, false, false, true, false])
  })
})

describe('normalizing and converting masks', () => {
  it('drops a blob corner that lacks one of its sides, as the painter would never ask for it', () => {
    const lone = 1 << bitOfZone('blob', NE)
    expect(normalizeTerrainMask('blob', lone)).toBe(0)
    const full = lone | (1 << bitOfZone('blob', N)) | (1 << bitOfZone('blob', E))
    expect(normalizeTerrainMask('blob', full)).toBe(full)
  })

  it('keeps the sides and corners both kinds have', () => {
    const blob = (1 << bitOfZone('blob', N)) | (1 << bitOfZone('blob', E)) | (1 << bitOfZone('blob', NE))
    expect(convertTerrainMask('blob', 'edge', blob)).toBe((1 << bitOfZone('edge', N)) | (1 << bitOfZone('edge', E)))
    expect(convertTerrainMask('blob', 'corner', blob)).toBe(1 << bitOfZone('corner', NE))
    expect(convertTerrainMask('edge', 'blob', 0b1111)).toBe(
      [N, E, S, W].reduce((m, z) => m | (1 << bitOfZone('blob', z)), 0))
  })
})

describe('paintPeering', () => {
  it('adds a tile by its middle, and takes it out the same way', () => {
    expect(paintPeering(undefined, 2, 'blob', MIDDLE_ZONE)).toEqual({ id: 2, mask: 0 })
    expect(paintPeering({ terrain: { id: 2, mask: 9 } }, 2, 'blob', MIDDLE_ZONE)).toBeUndefined()
  })

  it('adds a tile by a side with that side set, and flips it on a tile already in', () => {
    const bit = 1 << bitOfZone('edge', S)
    expect(paintPeering(undefined, 1, 'edge', S)).toEqual({ id: 1, mask: bit })
    expect(paintPeering({ terrain: { id: 1, mask: bit } }, 1, 'edge', S)).toEqual({ id: 1, mask: 0 })
  })

  it('takes a tile of another terrain into this one, with only the bit clicked', () => {
    expect(paintPeering({ terrain: { id: 7, mask: 0b1111 } }, 1, 'edge', N)).toEqual({ id: 1, mask: 1 << bitOfZone('edge', N) })
  })

  it('leaves the tile as it was for a zone the kind has no bit in', () => {
    const meta: TileMeta = { terrain: { id: 1, mask: 3 } }
    expect(paintPeering(meta, 1, 'edge', NE)).toBe(meta.terrain)
  })

  it('reaches every zone of every kind without throwing', () => {
    for (const kind of ['edge', 'corner', 'blob'] as const) for (const zone of ALL_ZONES) paintPeering(undefined, 1, kind, zone)
  })
})

describe('the rules a terrain’s tiles give', () => {
  const set: TerrainSet = { id: 1, name: 'Grass', kind: 'blob', tiles: {} }
  const tiles: Record<number, TileMeta> = {
    9: { terrain: { id: 1, mask: 0b11 } },   // N and NE: NE lacks E, so it reads as N alone
    4: { terrain: { id: 1, mask: 1 } },      // N
    5: { terrain: { id: 1, mask: 0 } },
    6: { terrain: { id: 2, mask: 0 } },      // another terrain
    7: { solid: true },
  }

  it('list each tile of the terrain under its normalized mask, in tile order', () => {
    expect(terrainRules(tiles, set)).toEqual({ 1: [4, 9], 0: [5] })
  })

  it('are rebuilt on the asset for the one terrain asked', () => {
    const other: TerrainSet = { id: 2, name: 'Water', kind: 'blob', tiles: { 3: [99] } }
    const out = rebuildTerrainRules({ tiles, terrains: [set, other] }, 1)
    expect(out.terrains[0].tiles).toEqual({ 1: [4, 9], 0: [5] })
    expect(out.terrains[1]).toBe(other)
  })

  it('follow a change of kind, the tiles’ bits read across', () => {
    const out = changeTerrainKind({ tiles, terrains: [set] }, 1, 'edge')
    expect(out.terrains[0].kind).toBe('edge')
    expect(out.tiles[9].terrain).toEqual({ id: 1, mask: 1 })
    expect(out.terrains[0].tiles).toEqual({ 1: [4, 9], 0: [5] })
    expect(out.tiles[6]).toBe(tiles[6])
  })

  it('leave the asset alone when the kind is the same', () => {
    const asset = { tiles, terrains: [set] }
    expect(changeTerrainKind(asset, 1, 'blob')).toBe(asset)
  })
})

describe('terrainColour', () => {
  it('is fixed by the terrain’s place in the list and wraps past the palette', () => {
    const sets = Array.from({ length: 8 }, (_, i) => ({ id: 10 + i }))
    expect(terrainColour(sets, 10)).toBe(terrainColour(sets, 16))
    expect(terrainColour(sets, 10)).not.toBe(terrainColour(sets, 11))
    expect(terrainColour(sets, 999)).toBe(terrainColour(sets, 10))
  })
})
