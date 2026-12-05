import { MathUtils } from 'cleo'
import type { SpriteAnimationSet, TerrainSet, TileMeta, VariantSet } from 'cleo'

// Re-slicing a tileset renumbers its tiles: a tile index is a place on the atlas (the grid's row-major order, or a
// region's place in the list), so changing the tile size, the margin, the spacing or the regions points every index
// at different pixels. A tile's picture is a rectangle of the image, though, and that is a pure function of the
// slicing, so where each old tile went can be worked out from the two slicings alone, with no history: the tile with
// the same rectangle, else the one starting at the same corner (a tile grown or shrunk in place), else none.
// Between two region cuts a region can also have been moved by hand, so one left without a match goes to the free
// region it overlaps most, else (the cut still holding as many regions) to the free one at its own place in the list.
//
// Everything that holds tile indices follows the remap: the tileset's own metadata (here), and the maps, sprites and
// animations using it (tilesets.ts remapTilesetUse, applied wherever an embedded copy is refreshed).

/** What decides which pixels a tile index means: the grid, or free regions. */
export interface Slicing {
  imageWidth: number
  imageHeight: number
  tileWidth: number
  tileHeight: number
  margin?: number
  spacing?: number
  columns: number
  rows: number
  regions?: ReadonlyArray<readonly [number, number, number, number]> | null
}

/** Each tile's rectangle [x, y, w, h] in image pixels, in index order. */
export function tileRects(s: Slicing): [number, number, number, number][] {
  if (s.regions && s.regions.length) return s.regions.map(r => [r[0], r[1], r[2], r[3]])
  const margin = s.margin ?? 0, spacing = s.spacing ?? 0
  const out: [number, number, number, number][] = []
  for (let r = 0; r < s.rows; r++) {
    for (let c = 0; c < s.columns; c++) {
      out.push([margin + c * (s.tileWidth + spacing), margin + r * (s.tileHeight + spacing), s.tileWidth, s.tileHeight])
    }
  }
  return out
}

/** Whether two slicings cut the image the same way (so every index keeps its picture). */
export function sameSlicing(a: Slicing, b: Slicing): boolean {
  const ra = tileRects(a), rb = tileRects(b)
  return ra.length === rb.length && ra.every((r, i) => r[0] === rb[i][0] && r[1] === rb[i][1] && r[2] === rb[i][2] && r[3] === rb[i][3])
}

const hasRegions = (s: Slicing) => !!(s.regions && s.regions.length)

/**
 * For each tile index of `from`, the index the same picture has in `to`: the tile with the same rectangle, else the
 * one whose rectangle starts at the same corner, else -1 (the tile is gone). From regions to regions, a region still
 * unmatched goes to the unclaimed region it overlaps most, else to the unclaimed one at its own index when the counts
 * agree: a region dragged to a new place keeps its number.
 */
export function sliceRemap(from: Slicing, to: Slicing): Int32Array {
  const before = tileRects(from)
  const after = tileRects(to)
  const exact = new Map<string, number>()
  const corner = new Map<string, number>()
  after.forEach(([x, y, w, h], i) => {
    const e = `${x},${y},${w},${h}`, k = `${x},${y}`
    if (!exact.has(e)) exact.set(e, i)
    if (!corner.has(k)) corner.set(k, i)
  })
  const out = new Int32Array(before.length)
  before.forEach(([x, y, w, h], i) => { out[i] = exact.get(`${x},${y},${w},${h}`) ?? corner.get(`${x},${y}`) ?? -1 })
  if (hasRegions(from) && hasRegions(to)) {
    const claimed = new Uint8Array(after.length)
    for (const j of out) if (j >= 0) claimed[j] = 1
    before.forEach(([x, y, w, h], i) => {
      if (out[i] >= 0) return
      let best = -1, most = 0
      after.forEach(([bx, by, bw, bh], j) => {
        if (claimed[j]) return
        const area = MathUtils.rectOverlapArea(x, y, w, h, bx, by, bw, bh)
        if (area > most) { most = area; best = j }
      })
      if (best < 0 && before.length === after.length && !claimed[i]) best = i
      if (best >= 0) { out[i] = best; claimed[best] = 1 }
    })
  }
  return out
}

/** Whether a remap leaves every index where it was. */
export function isIdentityRemap(remap: ArrayLike<number>, toCount: number): boolean {
  if (remap.length !== toCount) return false
  for (let i = 0; i < remap.length; i++) if (remap[i] !== i) return false
  return true
}

/** An old tile index's new one: -1 for one that is gone or was never there. */
export const remapIndex = (remap: ArrayLike<number>, index: number): number =>
  Number.isInteger(index) && index >= 0 && index < remap.length ? remap[index] : -1

/** How many tiles keep their number, move to another, and are gone. */
export function remapSummary(remap: ArrayLike<number>): { kept: number; moved: number; dropped: number } {
  let kept = 0, moved = 0, dropped = 0
  for (let i = 0; i < remap.length; i++) {
    if (remap[i] < 0) dropped++
    else if (remap[i] === i) kept++
    else moved++
  }
  return { kept, moved, dropped }
}

/** The metadata a tileset asset keeps per tile index. */
export interface TileIndexed {
  tiles: Record<number, TileMeta>
  terrains: TerrainSet[]
  variantSets: VariantSet[]
}

/**
 * The tileset's own metadata moved with its tiles: each tile's record to its new number (a tile that is gone takes
 * its record with it), the terrain rules, the variant sets and every animation's frames. Two old tiles landing on one
 * new number keep the first's record.
 */
export function remapTilesetMeta<T extends TileIndexed>(asset: T, remap: ArrayLike<number>): T {
  const at = (i: number) => remapIndex(remap, i)
  const tiles: Record<number, TileMeta> = {}
  for (const key of Object.keys(asset.tiles).map(Number).sort((a, b) => a - b)) {
    const to = at(key)
    if (to < 0 || tiles[to]) continue
    const meta = { ...asset.tiles[key] }
    if (meta.animation) {
      const frames = meta.animation.frames.map(at).filter(f => f >= 0)
      if (frames.length) meta.animation = { ...meta.animation, frames }
      else delete meta.animation
    }
    tiles[to] = meta
  }
  const terrains = asset.terrains.map(set => {
    const rules: Record<number, number[]> = {}
    for (const [mask, list] of Object.entries(set.tiles)) {
      const moved = list.map(at).filter(t => t >= 0)
      if (moved.length) rules[Number(mask)] = moved
    }
    return { ...set, tiles: rules }
  })
  const variantSets = asset.variantSets.map(set => ({
    ...set, tiles: set.tiles.map(t => ({ ...t, index: at(t.index) })).filter(t => t.index >= 0),
  }))
  return { ...asset, tiles, terrains, variantSets }
}

/**
 * An animation set's frames moved with the tiles. A frame whose tile is gone keeps its place in the clip (its timing,
 * events and hitboxes) on tile 0 rather than shift every later frame's events; null when nothing changed.
 */
export function remapAnimationSet(set: SpriteAnimationSet, remap: ArrayLike<number>): SpriteAnimationSet | null {
  let changed = false
  const clips = set.clips.map(clip => ({
    ...clip,
    frames: clip.frames.map(f => {
      const tile = Math.max(0, remapIndex(remap, f.tile))
      if (tile === f.tile) return f
      changed = true
      return { ...f, tile }
    }),
  }))
  return changed ? { ...set, clips } : null
}
