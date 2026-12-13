import type { TileMeta } from 'cleo'

// A tile's free data across a selection of tiles: its tags (labels a script tests for) and its properties (values a
// script reads off a placed tile). An edit applies to every selected tile on its own: adding a tag adds it where it is
// missing, removing one takes it off wherever it is, so tiles that differ keep the rest of what they had.

export type TilePropValue = string | number | boolean
export type TilePropKind = 'text' | 'number' | 'flag'

type WithTiles = { tiles: Record<number, TileMeta> }

/** The asset with tile `index`'s metadata rewritten by `fn`; a record left empty is dropped. */
function rewrite<A extends WithTiles>(asset: A, indices: readonly number[], fn: (meta: TileMeta) => TileMeta): A {
  const tiles = { ...asset.tiles }
  let changed = false
  for (const index of indices) {
    const before = tiles[index]
    const after = fn({ ...(before ?? {}) })
    for (const k of Object.keys(after) as (keyof TileMeta)[]) if (after[k] === undefined) delete after[k]
    if (JSON.stringify(after) === JSON.stringify(before ?? {})) continue
    changed = true
    if (Object.keys(after).length) tiles[index] = after
    else delete tiles[index]
  }
  return changed ? { ...asset, tiles } : asset
}

/** Every tag on the selection, with how many of its tiles have it, in first-seen order. */
export function tagsOf(tiles: Record<number, TileMeta>, indices: readonly number[]): { tag: string; count: number }[] {
  const out = new Map<string, number>()
  for (const index of indices) for (const tag of tiles[index]?.tags ?? []) out.set(tag, (out.get(tag) ?? 0) + 1)
  return [...out].map(([tag, count]) => ({ tag, count }))
}

/** A tag as stored: trimmed; empty means none. */
export const cleanTag = (tag: string): string => tag.trim()

export function addTileTag<A extends WithTiles>(asset: A, indices: readonly number[], tag: string): A {
  const t = cleanTag(tag)
  if (!t) return asset
  return rewrite(asset, indices, meta => {
    const tags = meta.tags ?? []
    return tags.includes(t) ? meta : { ...meta, tags: [...tags, t] }
  })
}

export function removeTileTag<A extends WithTiles>(asset: A, indices: readonly number[], tag: string): A {
  return rewrite(asset, indices, meta => {
    const tags = (meta.tags ?? []).filter(x => x !== tag)
    return { ...meta, tags: tags.length ? tags : undefined }
  })
}

export interface TilePropRow {
  key: string
  /** The value of the first selected tile that has the property. */
  value: TilePropValue
  /** How many selected tiles have it. */
  count: number
  /** Whether the tiles that have it disagree on its value. */
  mixed: boolean
}

/** Every property on the selection, in first-seen order. */
export function propsOf(tiles: Record<number, TileMeta>, indices: readonly number[]): TilePropRow[] {
  const out = new Map<string, TilePropRow>()
  for (const index of indices) {
    const props = tiles[index]?.props
    if (!props) continue
    for (const [key, value] of Object.entries(props)) {
      const row = out.get(key)
      if (!row) out.set(key, { key, value, count: 1, mixed: false })
      else { row.count++; if (row.value !== value) row.mixed = true }
    }
  }
  return [...out.values()]
}

export const propKind = (v: TilePropValue): TilePropKind =>
  typeof v === 'boolean' ? 'flag' : typeof v === 'number' ? 'number' : 'text'

/** A value read as another kind: "3" as a number is 3, anything but false, 0 and "" as a flag is on. */
export function asPropKind(v: TilePropValue, kind: TilePropKind): TilePropValue {
  if (kind === 'flag') return typeof v === 'string' ? v !== '' && v !== 'false' && v !== '0' : !!v
  if (kind === 'number') {
    const n = typeof v === 'boolean' ? (v ? 1 : 0) : Number(v)
    return Number.isFinite(n) ? n : 0
  }
  return String(v)
}

/** Every selected tile with property `key` set to `value`. */
export function setTileProp<A extends WithTiles>(asset: A, indices: readonly number[], key: string, value: TilePropValue): A {
  const k = key.trim()
  if (!k) return asset
  return rewrite(asset, indices, meta => ({ ...meta, props: { ...(meta.props ?? {}), [k]: value } }))
}

export function removeTileProp<A extends WithTiles>(asset: A, indices: readonly number[], key: string): A {
  return rewrite(asset, indices, meta => {
    if (!meta.props || !(key in meta.props)) return meta
    const props = { ...meta.props }
    delete props[key]
    return { ...meta, props: Object.keys(props).length ? props : undefined }
  })
}

/** Property `from` renamed `to` on every selected tile that has it; a tile that already has `to` keeps its own. */
export function renameTileProp<A extends WithTiles>(asset: A, indices: readonly number[], from: string, to: string): A {
  const k = to.trim()
  if (!k || k === from) return asset
  return rewrite(asset, indices, meta => {
    if (!meta.props || !(from in meta.props)) return meta
    const props: Record<string, TilePropValue> = {}
    for (const [key, value] of Object.entries(meta.props)) {
      if (key === from) { if (!(k in meta.props)) props[k] = value }
      else props[key] = value
    }
    return { ...meta, props }
  })
}

/** A name for a new property that none of the selected tiles has yet: "value", "value2", ... */
export function freshPropKey(tiles: Record<number, TileMeta>, indices: readonly number[], base = 'value'): string {
  const taken = new Set(propsOf(tiles, indices).map(r => r.key))
  if (!taken.has(base)) return base
  for (let i = 2; ; i++) if (!taken.has(`${base}${i}`)) return `${base}${i}`
}
