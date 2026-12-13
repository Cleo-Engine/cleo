import { describe, it, expect } from 'vitest'
import type { TileMeta } from 'cleo'
import {
  addTileTag, asPropKind, freshPropKey, propKind, propsOf, removeTileProp, removeTileTag, renameTileProp, setTileProp, tagsOf,
} from '../src/utils/tileData'

// Tags and properties across a selection of tiles: every edit applies to each tile on its own, so tiles that differ
// keep the rest of what they had, and a record left empty is dropped.

const asset = (tiles: Record<number, TileMeta>) => ({ tiles })

describe('tags', () => {
  const a = asset({ 1: { tags: ['water'] }, 2: { tags: ['water', 'deep'], solid: true }, 3: {} })

  it('are listed with how many selected tiles have each', () => {
    expect(tagsOf(a.tiles, [1, 2, 3])).toEqual([{ tag: 'water', count: 2 }, { tag: 'deep', count: 1 }])
  })

  it('are added where they are missing, trimmed, and never twice', () => {
    const out = addTileTag(a, [1, 2, 4], '  deep ')
    expect(out.tiles[1].tags).toEqual(['water', 'deep'])
    expect(out.tiles[2]).toBe(a.tiles[2])
    expect(out.tiles[4]).toEqual({ tags: ['deep'] })
    expect(addTileTag(a, [1], '   ')).toBe(a)
  })

  it('are removed wherever they are, and an emptied record goes', () => {
    const out = removeTileTag(a, [1, 2], 'water')
    expect(out.tiles[1]).toBeUndefined()
    expect(out.tiles[2]).toEqual({ tags: ['deep'], solid: true })
  })
})

describe('properties', () => {
  const a = asset({ 1: { props: { damage: 2, kind: 'lava' } }, 2: { props: { damage: 5 } }, 3: { solid: true } })

  it('are listed with the first tile’s value, a count, and whether the tiles differ', () => {
    expect(propsOf(a.tiles, [1, 2, 3])).toEqual([
      { key: 'damage', value: 2, count: 2, mixed: true },
      { key: 'kind', value: 'lava', count: 1, mixed: false },
    ])
  })

  it('are set on every selected tile, keeping their other properties', () => {
    const out = setTileProp(a, [2, 3], 'damage', 9)
    expect(out.tiles[2].props).toEqual({ damage: 9 })
    expect(out.tiles[3]).toEqual({ solid: true, props: { damage: 9 } })
    expect(out.tiles[1]).toBe(a.tiles[1])
    expect(setTileProp(a, [1], '  ', 1)).toBe(a)
  })

  it('are removed, and an emptied table goes with the record it leaves empty', () => {
    const out = removeTileProp(a, [1, 2], 'damage')
    expect(out.tiles[1].props).toEqual({ kind: 'lava' })
    expect(out.tiles[2]).toBeUndefined()
  })

  it('are renamed in place, a tile that already has the new name keeping its own', () => {
    const b = asset({ 1: { props: { a: 1, b: 2, c: 3 } }, 2: { props: { b: 7, d: 4 } } })
    const out = renameTileProp(b, [1, 2], 'b', 'd')
    expect(Object.entries(out.tiles[1].props!)).toEqual([['a', 1], ['d', 2], ['c', 3]])
    expect(out.tiles[2].props).toEqual({ d: 4 })
    expect(renameTileProp(b, [1], 'b', 'b')).toBe(b)
  })

  it('get a fresh name for a new row', () => {
    expect(freshPropKey(a.tiles, [3])).toBe('value')
    const b = asset({ 1: { props: { value: 1, value2: 2 } } })
    expect(freshPropKey(b.tiles, [1])).toBe('value3')
  })

  it('change kind by reading the value across', () => {
    expect(propKind(true)).toBe('flag')
    expect(propKind(3)).toBe('number')
    expect(propKind('x')).toBe('text')
    expect(asPropKind('3.5', 'number')).toBe(3.5)
    expect(asPropKind('abc', 'number')).toBe(0)
    expect(asPropKind(true, 'number')).toBe(1)
    expect(asPropKind('false', 'flag')).toBe(false)
    expect(asPropKind('yes', 'flag')).toBe(true)
    expect(asPropKind(0, 'flag')).toBe(false)
    expect(asPropKind(2, 'text')).toBe('2')
  })
})
