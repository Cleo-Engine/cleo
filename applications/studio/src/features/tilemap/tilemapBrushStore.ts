import { useSyncExternalStore } from 'react'

// Tilemap mode's brush and target, outside React like the landscape brush store (landscape/landscapeBrushStore.ts):
// the viewport brush's pointer loop, the tools panel, the palette, the layers panel and the toolbar all read ONE
// copy, and the pointer loop reads it without rendering anything.
//
// PERSISTED per browser: the choices (the tool, how the brush turns what it places, whether the other layers are
// dimmed). Never what belongs to a scene or a tileset: the map and layer painted, the palette selection, the variant
// and terrain sets, the layers hidden or soloed for the view, the selected cells and the copied block.
//
// The snapshot is immutable and replaced only on a real change: `useSyncExternalStore` compares by reference.

export type TilemapTool = 'brush' | 'eraser' | 'line' | 'rect' | 'bucket' | 'select' | 'eyedropper' | 'randomize' | 'autotile' | 'room'

export interface TileOrient { flipX: boolean; flipY: boolean; rot90: boolean }

/**
 * The palette selection as a rectangle: one tile, or a block the brush lays as a block. -1 = leave the cell. `flags`:
 * each tile's own turn (brushOps.turnBits), for a block picked or copied off the map; absent, none is turned.
 */
export interface TileStamp { w: number; h: number; tiles: number[]; flags?: number[] }

/** Cells selected with the Select tool, on one layer of one map. */
export interface TileSelection { mapId: string; layerId: string; cells: readonly (readonly [number, number])[] }

export interface TilemapBrushSettings {
  tool: TilemapTool
  /** Applied to every tile placed. */
  orient: TileOrient
  /** Draw the layers other than the painted one faded, in Tilemap mode only. */
  dimOthers: boolean
  // --- not persisted ---
  stamp: TileStamp
  /** Variant set Random draws from, and terrain set Terrain paints, of the painted layer's tileset. */
  variantSetId: number | null
  terrainId: number | null
  /** The tilemap node painted; null: the scene's first. */
  activeTilemapId: string | null
  /** The layer painted, per tilemap node, by layer id; a map with none paints its first layer. */
  activeLayerIdByMap: Readonly<Record<string, string>>
  /** Layers hidden in Studio's view only, by layer id (TilemapLayer.editorHidden). */
  hiddenLayerIds: readonly string[]
  /** The layer shown alone, or null. */
  soloLayerId: string | null
  /** The Select tool's cells, or null. */
  selection: TileSelection | null
  /** The block Copy or Cut took, which Paste puts on the brush. */
  clipboard: TileStamp | null
}

const PERSISTED = ['tool', 'orient', 'dimOthers'] as const

export const DEFAULT_TILEMAP_BRUSH: TilemapBrushSettings = {
  tool: 'brush',
  orient: { flipX: false, flipY: false, rot90: false },
  dimOthers: true,
  stamp: { w: 1, h: 1, tiles: [0] },
  variantSetId: null,
  terrainId: null,
  activeTilemapId: null,
  activeLayerIdByMap: {},
  hiddenLayerIds: [],
  soloLayerId: null,
  selection: null,
  clipboard: null,
}

const STORAGE_KEY = 'cleo_tilemap_brush_v1'
const TOOLS: readonly TilemapTool[] = ['brush', 'eraser', 'line', 'rect', 'bucket', 'select', 'eyedropper', 'randomize', 'autotile', 'room']

function load(): TilemapBrushSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { ...DEFAULT_TILEMAP_BRUSH }
    const saved = JSON.parse(raw) ?? {}
    return {
      ...DEFAULT_TILEMAP_BRUSH,
      tool: TOOLS.includes(saved.tool) ? saved.tool : DEFAULT_TILEMAP_BRUSH.tool,
      orient: {
        flipX: saved.orient?.flipX === true, flipY: saved.orient?.flipY === true, rot90: saved.orient?.rot90 === true,
      },
      dimOthers: saved.dimOthers !== false,
    }
  } catch {
    return { ...DEFAULT_TILEMAP_BRUSH }
  }
}

let state: TilemapBrushSettings = typeof localStorage === 'undefined' ? { ...DEFAULT_TILEMAP_BRUSH } : load()
const listeners = new Set<() => void>()
let saveTimer: ReturnType<typeof setTimeout> | null = null

function persist(): void {
  if (typeof localStorage === 'undefined') return
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    saveTimer = null
    const prefs: Record<string, unknown> = {}
    for (const k of PERSISTED) prefs[k] = state[k]
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs)) } catch { /* quota */ }
  }, 300)
}

/** The current settings. Stable until the next change. */
export function getTilemapBrush(): TilemapBrushSettings { return state }

/** Merge a change in and notify. A no-op patch notifies nobody. */
export function setTilemapBrush(patch: Partial<TilemapBrushSettings>): void {
  let changed = false
  let prefs = false
  for (const k of Object.keys(patch) as (keyof TilemapBrushSettings)[]) {
    if (patch[k] === state[k]) continue
    changed = true
    if ((PERSISTED as readonly string[]).includes(k)) prefs = true
  }
  if (!changed) return
  state = { ...state, ...patch }
  if (prefs) persist()
  for (const l of listeners) l()
}

export function subscribeTilemapBrush(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** React binding: re-renders on every change. */
export function useTilemapBrush(): TilemapBrushSettings {
  return useSyncExternalStore(subscribeTilemapBrush, getTilemapBrush, getTilemapBrush)
}

/** For tests: back to the defaults, without touching storage. */
export function resetTilemapBrushForTests(): void {
  state = { ...DEFAULT_TILEMAP_BRUSH, activeLayerIdByMap: {}, hiddenLayerIds: [] }
  for (const l of listeners) l()
}

// --- the target ---------------------------------------------------------------------------------

/** The minimum of a tilemap node the target resolves against. */
export interface TargetMap { id: string; tilemap: { layers: readonly { cfg: { id: string } }[] } }

/** The map painted: the remembered one while it is still in the scene, else the scene's first. */
export function resolveTargetMap<T extends { id: string }>(maps: readonly T[], b: TilemapBrushSettings = state): T | null {
  return maps.find(m => m.id === b.activeTilemapId) ?? maps[0] ?? null
}

/** Index of the layer painted on `map`: the remembered one while it still exists, else the first. -1 with none. */
export function resolveTargetLayer(map: TargetMap | null, b: TilemapBrushSettings = state): number {
  if (!map || map.tilemap.layers.length === 0) return -1
  const id = b.activeLayerIdByMap[map.id]
  const i = id ? map.tilemap.layers.findIndex(l => l.cfg.id === id) : -1
  return i >= 0 ? i : 0
}

/** Paint `layerId` on `mapId` from now on (and make that map the one painted). */
export function setTargetLayer(mapId: string, layerId: string): void {
  setTilemapBrush({ activeTilemapId: mapId, activeLayerIdByMap: { ...state.activeLayerIdByMap, [mapId]: layerId } })
}

/** Hide a layer in Studio's view, or show it again. */
export function setLayerHidden(layerId: string, hidden: boolean): void {
  const has = state.hiddenLayerIds.includes(layerId)
  if (has === hidden) return
  setTilemapBrush({ hiddenLayerIds: hidden ? [...state.hiddenLayerIds, layerId] : state.hiddenLayerIds.filter(id => id !== layerId) })
}

/**
 * What Studio's view does with each layer of the map being painted, given the brush state: hidden (hidden by hand, or
 * another layer soloed) and the alpha it is drawn at (the others faded when `dimOthers` is on). Layers of other maps
 * are drawn as they are.
 */
export function layerViewFlags(layerIds: readonly string[], activeIndex: number, b: TilemapBrushSettings = state):
  { hidden: boolean; alpha: number }[] {
  const solo = b.soloLayerId && layerIds.includes(b.soloLayerId) ? b.soloLayerId : null
  return layerIds.map((id, i) => ({
    hidden: solo ? id !== solo : b.hiddenLayerIds.includes(id),
    alpha: b.dimOthers && i !== activeIndex && !solo ? DIMMED_ALPHA : 1,
  }))
}

/** How faded the layers not being painted are drawn. */
export const DIMMED_ALPHA = 0.4
