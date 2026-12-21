import { describe, it, expect, beforeEach } from 'vitest'

// The node test environment has no localStorage or window; the store reads them at call time.
const mem = new Map<string, string>()
;(globalThis as any).localStorage = {
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  setItem: (k: string, v: string) => { mem.set(k, String(v)) },
  removeItem: (k: string) => { mem.delete(k) },
  clear: () => mem.clear(),
}
;(globalThis as any).window ??= { addEventListener() {}, removeEventListener() {} }

import {
  RECENT_KEEP, forgetRecent, getAddPrefs, noteAdded, parseIdList, pushRecent, subscribeAddPrefs, toggleFavourite, toggleId,
} from '../src/features/sceneInspector/addPrefs'

// What the Add palettes remember: the elements added lately and the ones pinned, per machine.

describe('the id lists', () => {
  it('reads a stored list, and anything else as none', () => {
    expect(parseIdList('["cube","sound","cube"]')).toEqual(['cube', 'sound'])
    expect(parseIdList('[1,"cube",null,""]')).toEqual(['cube'])
    // A Start Point pinned when it was the Player Spawn.
    expect(parseIdList('["playerSpawn","cube","startPoint"]')).toEqual(['startPoint', 'cube'])
    expect(parseIdList('{"cube":1}')).toEqual([])
    expect(parseIdList('not json')).toEqual([])
    expect(parseIdList(null)).toEqual([])
  })

  it('moves a re-added element to the front, and keeps only so many', () => {
    expect(pushRecent(['a', 'b', 'c'], 'c')).toEqual(['c', 'a', 'b'])
    expect(pushRecent(['a', 'b'], 'x', 2)).toEqual(['x', 'a'])
    const long = Array.from({ length: RECENT_KEEP }, (_, i) => `i${i}`)
    expect(pushRecent(long, 'new')).toHaveLength(RECENT_KEEP)
  })

  it('pins and unpins', () => {
    expect(toggleId(['a'], 'b')).toEqual(['a', 'b'])
    expect(toggleId(['a', 'b'], 'a')).toEqual(['b'])
  })
})

describe('the store', () => {
  beforeEach(() => {
    for (const id of [...getAddPrefs().recent]) forgetRecent(id)
    for (const id of [...getAddPrefs().favourites]) toggleFavourite(id)
  })

  it('records adds, most recent first, and writes them through', () => {
    noteAdded('cube')
    noteAdded('sound')
    noteAdded('cube')
    expect(getAddPrefs().recent).toEqual(['cube', 'sound'])
    expect(JSON.parse(mem.get('cleo.addnew.recent')!)).toEqual(['cube', 'sound'])
    forgetRecent('cube')
    expect(getAddPrefs().recent).toEqual(['sound'])
  })

  it('keeps one snapshot until something changes, and tells its listeners', () => {
    const first = getAddPrefs()
    expect(getAddPrefs()).toBe(first)
    let calls = 0
    const stop = subscribeAddPrefs(() => { calls++ })
    toggleFavourite('pointLight')
    stop()
    expect(calls).toBe(1)
    expect(getAddPrefs()).not.toBe(first)
    expect(getAddPrefs().favourites).toEqual(['pointLight'])
    expect(JSON.parse(mem.get('cleo.addnew.favourites')!)).toEqual(['pointLight'])
  })
})
