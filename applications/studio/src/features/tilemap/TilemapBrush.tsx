import { useEffect, useRef } from 'react'
import {
  MathUtils, Raycaster, Room2DNode, TilemapNode, cellCorners, cellFlipX, cellFlipY, cellRot90, cellTile, isTextEntryEvent,
} from 'cleo'
import type { Tilemap, TileEdit } from 'cleo'
import { useContextMenu, type MenuEntry } from '@cleo/app-kit/ui'
import { toast } from '@cleo/app-kit/feedback/toastStore'
import { viewRectOf } from '@cleo/app-kit/engine/viewRect'
import { useCleoEngine } from '../EngineContext'
import { matchesKey } from '../keymap/studioKeymap'
import {
  getTilemapBrush, layerViewFlags, resolveTargetLayer, resolveTargetMap, setTargetLayer, setTilemapBrush,
  subscribeTilemapBrush, type TileSelection, type TilemapTool,
} from './tilemapBrushStore'
import { STROKE_LABEL, applyOrientAction, orientForKey, tilemapToolForKey } from './tilemapTools'
import {
  NO_TURN, blockFootprint, blockFromCells, blockTileAt, cellKey, randomBlockTile, rectCells, turnBlock,
  type CellRead, type LaidBlock,
} from './brushOps'
import { paintRefusal } from './layerState'
import { LineOverlay, cellsOutline } from './tileOverlay'
import { useTilemapEdit } from './useTilemapEdit'

interface Props {
  viewportRef: React.RefObject<HTMLDivElement>
}

/** A right-press that moved this far (client pixels) panned the view: no menu on its release. */
const PAN_SLOP = 4

/** Past this many painted cells in a layer's rectangle, "Select all of this tile" and Select all stop looking. */
const SELECT_SCAN_MAX = 1_000_000

/** The cursor's and the drags' outline, and the selection's (the active violet). */
const CURSOR_COLOR: [number, number, number] = [1, 0.9, 0.2]
const SELECTION_COLOR: [number, number, number] = [0.72, 0.55, 1]

/**
 * The glow round the hovered cell on the grid (Renderer.setGridHover): the cursor's colour, on the cells within this
 * many of it, fading out by the distance.
 */
const HOVER_GLOW_CELLS = 3
const HOVER_GLOW_COLOR: [number, number, number, number] = [CURSOR_COLOR[0], CURSOR_COLOR[1], CURSOR_COLOR[2], 0.9]

/** Tools whose tile is the brush's (the palette selection, turned): the ones the picker hands its tile back to. */
const STAMP_TOOLS: readonly TilemapTool[] = ['brush', 'line', 'rect', 'bucket', 'randomize']

type Cell = { col: number; row: number }
type Hit = { node: TilemapNode; layerIndex: number; col: number; row: number }

/**
 * The open stroke. A PAINT stroke (Brush, Eraser, Random, Terrain, Bucket) writes as the pointer goes; a DRAG (Line,
 * Rectangle, Select, Room, a picker's drag, a selection's move) shows its shape and acts on release. Its map and layer
 * are by id, so the one undo step it becomes finds them when it runs (tilemapHistory).
 */
interface Stroke {
  kind: 'paint' | 'drag'
  tool: TilemapTool | 'pick' | 'move'
  nodeId: string
  layerId: string
  label: string
  /** Shift on a tool that lays tiles: the stroke clears them instead. */
  erase: boolean
  edits: TileEdit[]
  start: Cell
  last: Cell
  end: Cell
  /** Cells a paint stroke has written: each once, however often the pointer passes. */
  visited: Set<string>
  /** The palette selection turned as the brush turns it, fixed for the stroke. */
  block: LaidBlock
  /** Select with Shift: add to the cells already selected. */
  add: boolean
  /** The picker's tool on release: a drag of the Pick tool hands the block to the Brush, Alt keeps the tool. */
  pickInto: TilemapTool
  /** A selection being moved: its cells and what they hold. */
  move?: { cells: [number, number][]; packed: number[] }
}

const readCell = (packed: number): CellRead => ({
  tile: cellTile(packed), turn: { flipX: cellFlipX(packed), flipY: cellFlipY(packed), rot90: cellRot90(packed) },
})

/** The first tile a block lays: what a fill or the menu's Fill writes when it takes one tile. */
const firstOf = (block: LaidBlock) => blockTileAt(block, 0, 0, 0, 0) ?? randomBlockTile(block, 0)

/**
 * Tilemap mode's viewport tool. Left-drag uses the chosen tool on the painted layer (tilemapBrushStore), in the
 * CAPTURE phase, suppressing camera and click selection through GIZMO_DRAG_*; Shift turns a tool that lays tiles into
 * one that clears them, and Alt picks (a click a tile, a drag a block). Right-drag pans as everywhere; a right-click
 * without a drag opens the cell's menu. The digits pick a tool and X / Y / Z turn what the brush places (the keymap's
 * keys); with cells selected, Copy, Cut, Paste, Delete and Escape act on them. Picking intersects the ray with the
 * map's own Z plane, exact under the 2D orthographic camera, in whichever pane of a split view is edited.
 *
 * Strokes are interpolated cell to cell (a fast drag leaves no gaps) and write a cell once each. A block from the
 * palette is laid edge to edge from where the stroke began, so dragging it repeats it as a pattern.
 *
 * Every stroke is ONE undo step that finds its map by node id and its layer by layer id when it runs (tilemapHistory),
 * so a layer reordered, or the node re-parsed by an unrelated undo, takes nothing with it.
 *
 * While mounted it also draws the view's layer flags: the layers hidden or soloed in Tilemap Layers are not drawn, the
 * others than the painted one are faded when the panel says so; leaving the mode (or Play) clears them.
 */
export default function TilemapBrush({ viewportRef }: Props) {
  const { instance, editorScene, eventEmitter, editorMode, withoutDirty, isPlayMode } = useCleoEngine()
  const { stroke: recordStroke } = useTilemapEdit()
  const menu = useContextMenu('Tile')
  const strokeRef = useRef<Stroke | null>(null)
  const recordRef = useRef(recordStroke)
  recordRef.current = recordStroke
  const openMenuRef = useRef(menu.open)
  openMenuRef.current = menu.open
  const hostRef = useRef({ scene: () => editorScene ?? null, withoutDirty })
  hostRef.current = { scene: () => editorScene ?? null, withoutDirty }
  const overlaysRef = useRef<{ cursor: LineOverlay; selection: LineOverlay } | null>(null)
  if (!overlaysRef.current) {
    const host = { scene: () => hostRef.current.scene(), withoutDirty: <T,>(fn: () => T) => hostRef.current.withoutDirty(fn) }
    overlaysRef.current = {
      cursor: new LineOverlay('__editor__tilemapCursor', CURSOR_COLOR, host),
      selection: new LineOverlay('__editor__tilemapSelection', SELECTION_COLOR, host),
    }
  }

  // The view's layer flags (hidden, soloed, faded), on the map being painted only, re-applied whenever the brush or
  // the scene changes (an undo re-parses the node into new layers), and cleared when the mode or Play takes over.
  useEffect(() => {
    if (!editorScene) return
    const maps = () => Array.from(editorScene.tilemaps) as TilemapNode[]
    const clear = () => {
      for (const node of maps()) for (const l of node.tilemap.layers) { l.editorHidden = false; l.setEditorAlpha(1) }
    }
    if (isPlayMode) { clear(); return }
    const apply = () => {
      const b = getTilemapBrush()
      const all = maps()
      const target = resolveTargetMap(all, b)
      for (const node of all) {
        const layers = node.tilemap.layers
        if (node !== target) { for (const l of layers) { l.editorHidden = false; l.setEditorAlpha(1) } continue }
        const flags = layerViewFlags(layers.map(l => l.cfg.id), resolveTargetLayer(node, b), b)
        layers.forEach((l, i) => { l.editorHidden = flags[i].hidden; l.setEditorAlpha(flags[i].alpha) })
      }
    }
    apply()
    const off = subscribeTilemapBrush(apply)
    eventEmitter.on('SCENE_CHANGED', apply)
    return () => { off(); eventEmitter.off('SCENE_CHANGED', apply); clear() }
  }, [editorScene, eventEmitter, isPlayMode])

  // The selected cells' outline, on their own map, kept in step with the selection and with the map moving.
  useEffect(() => {
    const overlay = overlaysRef.current!.selection
    if (!editorScene || isPlayMode) { overlay.hide(); return }
    let drawn: { selection: TileSelection; x: number; y: number; z: number } | null = null
    const draw = () => {
      const sel = getTilemapBrush().selection
      const node = sel ? editorScene.getNodeById(sel.mapId) : null
      if (!sel || !(node instanceof TilemapNode) || node.markForRemoval) { drawn = null; overlay.hide(); return }
      const [x, y, z] = node.worldPosition
      if (drawn && drawn.selection === sel && drawn.x === x && drawn.y === y && drawn.z === z) return
      drawn = { selection: sel, x, y, z }
      overlay.show(cellsOutline(node.tilemap.grid, sel.cells), [x, y, z], 0.025)
    }
    draw()
    const off = subscribeTilemapBrush(draw)
    eventEmitter.on('SCENE_CHANGED', draw)
    return () => { off(); eventEmitter.off('SCENE_CHANGED', draw) }
  }, [editorScene, eventEmitter, isPlayMode])

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport || !instance) return
    const { cursor } = overlaysRef.current!

    const target = (): { node: TilemapNode; layerIndex: number } | null => {
      const node = resolveTargetMap(Array.from(editorScene.tilemaps) as TilemapNode[], getTilemapBrush())
      if (!node) return null
      const layerIndex = resolveTargetLayer(node, getTilemapBrush())
      return layerIndex >= 0 ? { node, layerIndex } : null
    }

    const cellAt = (clientX: number, clientY: number): Hit | null => {
      const cam = instance.scene?.activeCamera?.camera
      const t = target()
      if (!cam || !t) return null
      const { node } = t
      // Scene.update only ticks nodes once the scene has started, so the map's origin is never refreshed in Studio;
      // sync it here or every picked cell is offset by however far the node was moved.
      node.tilemap.setOrigin(node.worldPosition)
      // The pane being edited, in a split view; the whole viewport otherwise.
      const rect = viewRectOf(instance, viewport)
      if (!rect) return null
      const ray = Raycaster.screenToRay(clientX - rect.left, clientY - rect.top, rect.width, rect.height, cam)
      const planeZ = node.worldPosition[2]
      const dz = ray.direction[2]
      // A ray parallel to the tile plane never meets it. Reachable only from a 3D scene holding a tilemap.
      if (Math.abs(dz) < 1e-6) return null
      const along = (planeZ - ray.origin[2]) / dz
      if (along < 0) return null
      const [col, row] = node.tilemap.worldToCell(ray.origin[0] + ray.direction[0] * along, ray.origin[1] + ray.direction[1] * along)
      return { node, layerIndex: t.layerIndex, col, row }
    }

    // --- the cursor ---------------------------------------------------------------------------------

    let shownKey = ''
    /** Outline `cells` of `node`'s map under the cursor; `key` names the shape, so an unchanged one is not redrawn. */
    const showCells = (node: TilemapNode, key: string, cells: () => readonly (readonly [number, number])[]) => {
      const origin = node.tilemap.origin
      const full = `${node.id}|${origin[0]},${origin[1]},${origin[2]}|${key}`
      if (full === shownKey) return
      shownKey = full
      cursor.show(cellsOutline(node.tilemap.grid, cells()), origin)
    }
    /** The grid glows round the cell (`col`, `row`) of `node`'s map: the hovered one, or the one a drag is at. */
    let glowKey = ''
    const glowAt = (node: TilemapNode, col: number, row: number) => {
      const key = `${node.id}|${col},${row}`
      if (key === glowKey) return
      glowKey = key
      instance.renderer.setGridHover(node.tilemap.cellToWorld(col, row), HOVER_GLOW_CELLS, HOVER_GLOW_COLOR)
    }
    const hideCursor = () => {
      shownKey = ''
      cursor.hide()
      if (glowKey) { glowKey = ''; instance.renderer.setGridHover(null) }
    }

    /** What the cursor shows while no button is held: the cells the tool would touch at the hovered cell. */
    const showHover = (hit: Hit, alt: boolean) => {
      glowAt(hit.node, hit.col, hit.row)
      const b = getTilemapBrush()
      if (!alt && (b.tool === 'brush' || b.tool === 'line' || b.tool === 'rect')) {
        const block = turnBlock(b.stamp, b.orient)
        if (b.tool === 'brush') {
          showCells(hit.node, `block|${hit.col},${hit.row}|${block.w}x${block.h}|${block.tiles.join(',')}`,
            () => blockFootprint(block, hit.col, hit.row).filter(([c, r]) => blockTileAt(block, hit.col, hit.row, c, r)))
          return
        }
      }
      showCells(hit.node, `cell|${hit.col},${hit.row}`, () => [[hit.col, hit.row]])
    }

    /** What the cursor shows during a drag: the shape the release will make. */
    const showDrag = (node: TilemapNode, s: Stroke) => {
      const { start, end } = s
      glowAt(node, end.col, end.row)
      if (s.tool === 'line') {
        showCells(node, `line|${start.col},${start.row}|${end.col},${end.row}`,
          () => MathUtils.gridLine(start.col, start.row, end.col, end.row))
      } else if (s.tool === 'move' && s.move) {
        const dc = end.col - start.col, dr = end.row - start.row
        showCells(node, `move|${dc},${dr}`, () => s.move!.cells.map(([c, r]) => [c + dc, r + dr] as [number, number]))
      } else {
        showCells(node, `rect|${start.col},${start.row}|${end.col},${end.row}`,
          () => rectCells(start.col, start.row, end.col, end.row))
      }
    }

    // --- writing --------------------------------------------------------------------------------------

    /** Clear a cell; a terrain tile taken out leaves the terrain around it joined up again. */
    const eraseCell = (map: Tilemap, layer: number, col: number, row: number) => {
      const before = cellTile(map.getPacked(layer, col, row))
      if (before < 0) return
      map.eraseTile(layer, col, row)
      if (map.tilesetOf(layer)?.metaOf(before)?.terrain) map.reresolveTerrainAround(layer, col, row)
    }

    /** Lay the block's tile for (col, row), the pattern anchored at `anchor`. */
    const layCell = (map: Tilemap, layer: number, s: Stroke, anchor: Cell, col: number, row: number) => {
      if (s.erase) { eraseCell(map, layer, col, row); return }
      const t = blockTileAt(s.block, anchor.col, anchor.row, col, row)
      if (t) map.setTile(layer, col, row, t.tile, t.turn)
    }

    /** One step of a paint stroke at (col, row), each cell written once. */
    const paintAt = (map: Tilemap, layer: number, s: Stroke, col: number, row: number) => {
      const once = (c: number, r: number, fn: () => void) => {
        const key = cellKey(c, r)
        if (s.visited.has(key)) return
        s.visited.add(key)
        fn()
      }
      const b = getTilemapBrush()
      switch (s.tool) {
        case 'brush':
          // The block with its top-left on the cell; with Shift, the cells it would lay cleared.
          for (const [c, r] of blockFootprint(s.block, col, row)) {
            if (!blockTileAt(s.block, s.start.col, s.start.row, c, r)) continue
            once(c, r, () => layCell(map, layer, s, s.start, c, r))
          }
          return
        case 'eraser':
          once(col, row, () => eraseCell(map, layer, col, row))
          return
        case 'autotile':
          once(col, row, () => {
            if (s.erase) eraseCell(map, layer, col, row)
            else if (b.terrainId !== null) map.applyAutoTile(layer, col, row, b.terrainId)
          })
          return
        case 'randomize':
          once(col, row, () => {
            if (s.erase) { eraseCell(map, layer, col, row); return }
            // A variant set when one is chosen; else the tiles picked in the palette, one at random per cell.
            if (b.variantSetId !== null) { map.applyVariant(layer, col, row, b.variantSetId, b.orient); return }
            const t = randomBlockTile(s.block, Math.random())
            if (t) map.setTile(layer, col, row, t.tile, t.turn)
          })
          return
      }
    }

    /** Bucket fill from (col, row), once per stroke: the block laid as a pattern over the joined cells it fills. */
    const bucketAt = (map: Tilemap, layer: number, s: Stroke, col: number, row: number) => {
      if (s.erase) { map.bucketFill(layer, col, row, -1); return }
      const first = firstOf(s.block)
      if (!first) return
      const { edits } = map.recordEdits(() => map.bucketFill(layer, col, row, first.tile, first.turn))
      if (s.block.w * s.block.h > 1) {
        for (const e of edits) {
          const t = blockTileAt(s.block, col, row, e.col, e.row)
          if (t) map.setTile(layer, e.col, e.row, t.tile, t.turn)
          else map.setPacked(layer, e.col, e.row, e.before)
        }
      }
      // The fill's own writes went to the inner recorder, ahead of the pattern's: the stroke keeps them in that order.
      s.edits.push(...edits)
    }

    // The brush listens in the capture phase on the viewport, an ancestor of the floating toolbar; without this a click
    // on a control there starts a stroke and never reaches the control.
    const inOverlay = (t: EventTarget | null) => !!(t as HTMLElement | null)?.closest?.('[data-cleo-overlay]')

    /** Run `fn` collecting its cell writes into the stroke. */
    const record = (node: TilemapNode, s: Stroke, fn: () => void) => {
      const { edits } = node.tilemap.recordEdits(fn)
      s.edits.push(...edits)
    }

    const endDrag = () => eventEmitter.emit('GIZMO_DRAG_END', { axis: null, nodeId: null })

    const endStroke = (s: Stroke) => {
      strokeRef.current = null
      if (s.edits.length) recordRef.current(s.nodeId, s.layerId, s.label, s.edits)
    }

    // --- reading ------------------------------------------------------------------------------------

    /** The tile at a cell as the view shows it: from the painted layer, else the topmost drawn layer with one. */
    const readTop = (node: TilemapNode, layerIndex: number, col: number, row: number): CellRead => {
      const layers = node.tilemap.layers
      let packed = layers[layerIndex]?.get(col, row) ?? 0
      if (cellTile(packed) < 0) {
        for (let i = layers.length - 1; i >= 0; i--) {
          const l = layers[i]
          if (!l.cfg.visible || l.editorHidden) continue
          packed = l.get(col, row)
          if (cellTile(packed) >= 0) break
        }
      }
      return readCell(packed)
    }

    /** Take the tile at a cell into the brush, turned as it lies. */
    const pickAt = (node: TilemapNode, layerIndex: number, col: number, row: number, into: TilemapTool): boolean => {
      const { tile, turn } = readTop(node, layerIndex, col, row)
      if (tile < 0) return false
      setTilemapBrush({ stamp: { w: 1, h: 1, tiles: [tile] }, tool: into, orient: turn })
      return true
    }

    /** Take a rectangle of the map into the brush as a block, each tile turned as it lies. */
    const pickBlock = (node: TilemapNode, layerIndex: number, a: Cell, b: Cell, into: TilemapTool): boolean => {
      const picked = blockFromCells(rectCells(a.col, a.row, b.col, b.row), (c, r) => readTop(node, layerIndex, c, r))
      if (!picked || picked.stamp.tiles.every(t => t < 0)) return false
      setTilemapBrush({ stamp: picked.stamp, tool: into, orient: NO_TURN })
      return true
    }

    /** The selection's map and layer, while both are there. */
    const selectionTarget = (sel: TileSelection | null) => {
      if (!sel) return null
      const node = editorScene.getNodeById(sel.mapId)
      if (!(node instanceof TilemapNode) || node.markForRemoval) return null
      const layerIndex = node.tilemap.layerIndexById(sel.layerId)
      return layerIndex >= 0 ? { node, layerIndex, layer: node.tilemap.layers[layerIndex] } : null
    }

    /** Every painted cell of a layer, or those holding `tile`. */
    const cellsOfLayer = (node: TilemapNode, layerIndex: number, tile?: number): [number, number][] => {
      const layer = node.tilemap.layers[layerIndex]
      const bounds = layer?.bounds()
      if (!bounds) return []
      const out: [number, number][] = []
      if ((bounds.maxCol - bounds.minCol + 1) * (bounds.maxRow - bounds.minRow + 1) > SELECT_SCAN_MAX) return out
      for (let r = bounds.minRow; r <= bounds.maxRow; r++) {
        for (let c = bounds.minCol; c <= bounds.maxCol; c++) {
          const t = cellTile(layer.get(c, r))
          if (t >= 0 && (tile === undefined || t === tile)) out.push([c, r])
        }
      }
      return out
    }

    /** Select cells of a layer: with `add`, together with those already selected there. */
    const select = (node: TilemapNode, layerId: string, cells: [number, number][], add: boolean) => {
      const prev = getTilemapBrush().selection
      let all: readonly (readonly [number, number])[] = cells
      if (add && prev && prev.mapId === node.id && prev.layerId === layerId) {
        const seen = new Set(prev.cells.map(([c, r]) => cellKey(c, r)))
        all = [...prev.cells, ...cells.filter(([c, r]) => !seen.has(cellKey(c, r)))]
      }
      setTilemapBrush({ selection: all.length ? { mapId: node.id, layerId, cells: all } : null })
    }

    /** Clear the selected cells as one undo step. */
    const clearSelected = (label: string): boolean => {
      const b = getTilemapBrush()
      const t = selectionTarget(b.selection)
      if (!t || !b.selection) return false
      const refusal = paintRefusal(t.layer, { ...b, tool: 'eraser' })
      if (refusal) { toast.info(refusal); return true }
      const { edits } = t.node.tilemap.recordEdits(() => {
        for (const [c, r] of b.selection!.cells) eraseCell(t.node.tilemap, t.layerIndex, c, r)
      })
      if (edits.length) recordRef.current(t.node.id, t.layer.cfg.id, label, edits)
      return true
    }

    /** The selected cells as a block, for Paste to put on the brush. */
    const copySelected = (): boolean => {
      const b = getTilemapBrush()
      const t = selectionTarget(b.selection)
      if (!t || !b.selection) return false
      const block = blockFromCells(b.selection.cells, (c, r) => readCell(t.layer.get(c, r)))
      if (block && block.stamp.tiles.some(tile => tile >= 0)) setTilemapBrush({ clipboard: block.stamp })
      return true
    }

    // --- the Room tool ------------------------------------------------------------------------------

    /** A Room the size of the cells between two corners, beside the scene's other rooms. */
    const addRoom = (node: TilemapNode, a: Cell, b: Cell) => {
      const map = node.tilemap
      const origin = map.origin
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
      const corners = new Float32Array(12)
      const n = map.grid.kind === 'hexagonal' ? 6 : 4
      for (const [c, r] of [[a.col, a.row], [b.col, a.row], [a.col, b.row], [b.col, b.row]]) {
        const at = cellCorners(map.grid, c, r, corners)
        for (let i = 0; i < n; i++) {
          minX = Math.min(minX, at[i * 2]); maxX = Math.max(maxX, at[i * 2])
          minY = Math.min(minY, at[i * 2 + 1]); maxY = Math.max(maxY, at[i * 2 + 1])
        }
      }
      const rooms = Array.from(editorScene.rooms2D).filter(r => !r.markForRemoval)
      const parent = rooms[0]?.parent ?? editorScene.root
      const room = new Room2DNode(`Room ${rooms.length + 1}`, [maxX - minX, maxY - minY])
      // Node.addChild emits SCENE_CHANGED itself; the drag that drew the room is still open, so its placement below
      // joins the same undo step.
      parent.addChild(room)
      room.setWorldPosition([origin[0] + (minX + maxX) / 2, origin[1] + (minY + maxY) / 2, origin[2]])
      eventEmitter.emit('SELECT_NODE', room.id)
    }

    // --- the pointer --------------------------------------------------------------------------------

    const onDown = (e: MouseEvent) => {
      if (editorMode !== 'tilemap' || e.button !== 0) return
      if (inOverlay(e.target)) return
      const hit = cellAt(e.clientX, e.clientY)
      if (!hit) return
      const b = getTilemapBrush()
      const layer = hit.node.tilemap.layers[hit.layerIndex]
      const tool: TilemapTool | 'pick' = e.altKey || b.tool === 'eyedropper' ? 'pick' : b.tool
      const cell = { col: hit.col, row: hit.row }
      const base = {
        nodeId: hit.node.id, layerId: layer.cfg.id, edits: [] as TileEdit[], start: cell, last: cell, end: cell,
        visited: new Set<string>(), block: turnBlock(b.stamp, b.orient), add: false, erase: false,
        pickInto: (b.tool === 'eyedropper' || !STAMP_TOOLS.includes(b.tool) ? 'brush' : b.tool) as TilemapTool,
      }
      let s: Stroke
      if (tool === 'pick' || tool === 'room') {
        s = { ...base, kind: 'drag', tool, label: STROKE_LABEL[tool === 'pick' ? 'eyedropper' : 'room'] }
      } else if (tool === 'select') {
        const sel = b.selection
        const inside = !e.shiftKey && sel && sel.mapId === hit.node.id && sel.cells.some(([c, r]) => c === hit.col && r === hit.row)
        const t = inside ? selectionTarget(sel) : null
        if (inside && t && sel) {
          const refusal = paintRefusal(t.layer, b)
          if (refusal) { toast.info(refusal); return }
          const cells = sel.cells.map(([c, r]) => [c, r] as [number, number])
          s = {
            ...base, kind: 'drag', tool: 'move', label: STROKE_LABEL.select, layerId: t.layer.cfg.id,
            move: { cells, packed: cells.map(([c, r]) => t.layer.get(c, r)) },
          }
        } else {
          s = { ...base, kind: 'drag', tool: 'select', label: 'Select tiles', add: e.shiftKey }
        }
      } else {
        const refusal = paintRefusal(layer, b)
        if (refusal) { toast.info(refusal); return }
        const erase = e.shiftKey && tool !== 'eraser'
        const kind = tool === 'line' || tool === 'rect' ? 'drag' : 'paint'
        s = { ...base, kind, tool, erase, label: erase ? 'Erase tiles' : STROKE_LABEL[tool] }
      }
      strokeRef.current = s
      eventEmitter.emit('GIZMO_DRAG_START', { axis: 'tilemap', nodeId: hit.node.id })

      if (s.tool === 'bucket') record(hit.node, s, () => bucketAt(hit.node.tilemap, hit.layerIndex, s, hit.col, hit.row))
      else if (s.kind === 'paint') record(hit.node, s, () => paintAt(hit.node.tilemap, hit.layerIndex, s, hit.col, hit.row))

      if (s.kind === 'drag') showDrag(hit.node, s)
      else showHover(hit, false)
      e.preventDefault()
      e.stopPropagation()
    }

    const onMove = (e: MouseEvent) => {
      if (editorMode !== 'tilemap') return
      const s = strokeRef.current
      if (!s && inOverlay(e.target)) { hideCursor(); return }
      const hit = cellAt(e.clientX, e.clientY)
      if (!hit) { if (!s) hideCursor(); return }
      if (!s) { showHover(hit, e.altKey); return }

      // The stroke's own map and layer, whatever is picked while it runs.
      if (hit.node.id !== s.nodeId) return
      const map = hit.node.tilemap
      if (s.kind === 'paint') {
        const layerIndex = map.layerIndexById(s.layerId)
        // A bucket fills once, on the press.
        if (layerIndex >= 0 && s.tool !== 'bucket') {
          const line = MathUtils.gridLine(s.last.col, s.last.row, hit.col, hit.row)
          const terrainId = s.tool === 'autotile' && !s.erase ? getTilemapBrush().terrainId : null
          if (terrainId !== null) {
            // A terrain lays the segment's new cells together and joins them against the finished shape.
            const fresh = line.filter(([c, r]) => {
              const key = cellKey(c, r)
              if (s.visited.has(key)) return false
              s.visited.add(key)
              return true
            })
            if (fresh.length) record(hit.node, s, () => map.paintTerrainRegion(layerIndex, fresh, terrainId))
          } else {
            record(hit.node, s, () => { for (const [c, r] of line) paintAt(map, layerIndex, s, c, r) })
          }
        }
        s.last = { col: hit.col, row: hit.row }
        showHover(hit, false)
        return
      }
      s.end = { col: hit.col, row: hit.row }
      showDrag(hit.node, s)
    }

    /** Finish a drag on its release: what Line, Rectangle, Select, Room, the picker and a move do. */
    const finishDrag = (s: Stroke, node: TilemapNode) => {
      const map = node.tilemap
      const { start, end } = s
      const layerIndex = map.layerIndexById(s.layerId)
      switch (s.tool) {
        case 'line':
          if (layerIndex >= 0) record(node, s, () => {
            for (const [c, r] of MathUtils.gridLine(start.col, start.row, end.col, end.row)) layCell(map, layerIndex, s, start, c, r)
          })
          return
        case 'rect': {
          // The pattern starts at the rectangle's top-left, whichever way it was dragged.
          const anchor = { col: Math.min(start.col, end.col), row: Math.min(start.row, end.row) }
          if (layerIndex >= 0) record(node, s, () => {
            for (const [c, r] of rectCells(start.col, start.row, end.col, end.row)) layCell(map, layerIndex, s, anchor, c, r)
          })
          return
        }
        case 'select':
          // A click without a drag lets go of the selection (Shift adds the one cell).
          if (start.col === end.col && start.row === end.row && !s.add) { setTilemapBrush({ selection: null }); return }
          select(node, s.layerId, rectCells(start.col, start.row, end.col, end.row), s.add)
          return
        case 'pick': {
          const index = layerIndex >= 0 ? layerIndex : 0
          if (start.col === end.col && start.row === end.row) pickAt(node, index, start.col, start.row, s.pickInto)
          else pickBlock(node, index, start, end, s.pickInto)
          return
        }
        case 'room':
          addRoom(node, start, end)
          return
        case 'move': {
          const dc = end.col - start.col, dr = end.row - start.row
          if ((!dc && !dr) || !s.move || layerIndex < 0) return
          const { cells, packed } = s.move
          const moved = cells.map(([c, r]) => [c + dc, r + dr] as [number, number])
          // Cut and paste in one step: every cell cleared first, so cells the block moves onto are not lost to it.
          record(node, s, () => {
            for (const [c, r] of cells) map.eraseTile(layerIndex, c, r)
            moved.forEach(([c, r], i) => { if (cellTile(packed[i]) >= 0) map.setPacked(layerIndex, c, r, packed[i]) })
          })
          const sel = getTilemapBrush().selection
          if (sel) setTilemapBrush({ selection: { ...sel, cells: moved } })
          return
        }
      }
    }

    const onUp = (e: MouseEvent | null) => {
      const s = strokeRef.current
      if (!s) return
      if (s.kind === 'drag' && e) {
        const node = editorScene.getNodeById(s.nodeId)
        if (node instanceof TilemapNode) finishDrag(s, node)
      }
      endStroke(s)
      endDrag()
      if (e) {
        const hit = cellAt(e.clientX, e.clientY)
        if (hit) showHover(hit, e.altKey)
        else hideCursor()
      }
    }
    const onMouseUp = (e: MouseEvent) => onUp(e)

    /** Escape during a drag drops it: nothing is drawn, selected or added. */
    const cancelDrag = (): boolean => {
      const s = strokeRef.current
      if (!s || s.kind !== 'drag') return false
      strokeRef.current = null
      endDrag()
      hideCursor()
      return true
    }

    // The digits pick a tool, X / Y / Z turn what the brush places: the keymap's keys (Options ▸ Studio ▸ Keyboard,
    // the Tilemap group). Only while no button is held: the camera flies on held keys.
    let buttons = 0
    const trackButtons = (e: MouseEvent) => { buttons = e.buttons }
    const onKey = (e: KeyboardEvent) => {
      if (editorMode !== 'tilemap' || isTextEntryEvent(e) || buttons) return
      if (document.querySelector('[role="menu"]')) return
      const tool = tilemapToolForKey(e)
      if (tool) { setTilemapBrush({ tool }); e.preventDefault(); return }
      const turn = orientForKey(e)
      if (turn) { applyOrientAction(turn); e.preventDefault() }
    }

    // Copy, Cut, Paste, Delete, Select all and Escape act on the selected cells while the viewport has the keys, ahead
    // of the Edit menu's node shortcuts (MenuBar skips an event already handled): with the Select tool out they never
    // reach the scene's nodes, so Delete cannot take the map itself.
    let over = false
    let lastDownInViewport = false
    const onEnter = () => { over = true }
    const onLeave = () => { over = false }
    const onAnyDown = (e: MouseEvent) => { lastDownInViewport = viewport.contains(e.target as globalThis.Node) }
    const onEditKey = (e: KeyboardEvent) => {
      if (editorMode !== 'tilemap' || isTextEntryEvent(e) || document.querySelector('[role="menu"]')) return
      if (matchesKey(e, 'deselect') && cancelDrag()) { e.preventDefault(); return }
      if (buttons) return
      const active = document.activeElement
      const free = !active || active === document.body || viewport.contains(active) || active.contains(viewport)
      if (!free || !(over || lastDownInViewport)) return
      const b = getTilemapBrush()
      const selecting = b.tool === 'select'
      const handled = (() => {
        if (matchesKey(e, 'copy')) return copySelected() || selecting
        if (matchesKey(e, 'cut')) {
          if (!copySelected()) return selecting
          clearSelected('Cut tiles')
          return true
        }
        if (matchesKey(e, 'delete')) return clearSelected('Delete tiles') || selecting
        if (matchesKey(e, 'paste')) {
          if (!b.clipboard) return false
          setTilemapBrush({ stamp: b.clipboard, orient: NO_TURN, tool: 'brush' })
          return true
        }
        if (matchesKey(e, 'deselect')) {
          if (!b.selection) return false
          setTilemapBrush({ selection: null })
          return true
        }
        if (matchesKey(e, 'selectAll') && selecting) {
          const t = target()
          if (t) select(t.node, t.node.tilemap.layers[t.layerIndex].cfg.id, cellsOfLayer(t.node, t.layerIndex), false)
          return true
        }
        return false
      })()
      if (handled) e.preventDefault()
    }

    // A right-press remembers where it was, so its release can tell a click (the menu) from a pan.
    let rightDown: { x: number; y: number } | null = null
    const onRightDown = (e: MouseEvent) => { if (e.button === 2) rightDown = { x: e.clientX, y: e.clientY } }
    const onContextMenu = (e: MouseEvent) => {
      if (editorMode !== 'tilemap' || inOverlay(e.target)) return
      const start = rightDown
      rightDown = null
      if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > PAN_SLOP) return
      const hit = cellAt(e.clientX, e.clientY)
      if (!hit) return
      openMenuRef.current(e, cellMenu(hit))
    }

    /** What a right-click on a cell offers. */
    const cellMenu = (hit: Hit): MenuEntry[] => {
      const { node, col, row } = hit
      const map = node.tilemap
      const painted = map.layers[hit.layerIndex]
      const b = getTilemapBrush()
      // Layers with a tile here, top first: the ones a click on this spot could mean.
      const withTile = map.layers.map((l, i) => ({ l, i })).filter(({ l }) => cellTile(l.get(col, row)) >= 0).reverse()
      const run = (label: string, fn: (layer: number) => void) => {
        const layerIndex = map.layerIndexById(painted.cfg.id)
        if (layerIndex < 0) return
        const refusal = paintRefusal(map.layers[layerIndex], { ...b, tool: 'eraser' })
        if (refusal) { toast.info(refusal); return }
        const { edits } = map.recordEdits(() => fn(layerIndex))
        recordRef.current(node.id, painted.cfg.id, label, edits)
      }
      // The layer the tile under the cursor is on: the painted one if it has a tile here, else the topmost.
      const own = withTile.find(({ l }) => l === painted) ?? withTile[0]
      const first = firstOf(turnBlock(b.stamp, b.orient))
      const entries: MenuEntry[] = [
        { kind: 'item', label: 'Pick this tile', disabled: withTile.length === 0,
          title: withTile.length ? 'Paint with the tile here, turned as it is' : 'No tile here',
          onSelect: () => { pickAt(node, hit.layerIndex, col, row, STAMP_TOOLS.includes(b.tool) ? b.tool : 'brush') } },
        { kind: 'item', label: 'Select all of this tile', disabled: !own,
          title: own ? `Select every cell of “${own.l.cfg.name}” holding this tile` : 'No tile here',
          onSelect: () => {
            if (!own) return
            const tile = cellTile(own.l.get(col, row))
            select(node, own.l.cfg.id, cellsOfLayer(node, own.i, tile), false)
            setTilemapBrush({ tool: 'select' })
          } },
      ]
      if (withTile.length > 1) {
        entries.push({ kind: 'submenu', label: 'Paint its layer', items: withTile.map(({ l }) => ({
          kind: 'item' as const, label: l.cfg.name, checked: l === painted, onSelect: () => setTargetLayer(node.id, l.cfg.id),
        })) })
      } else if (withTile.length === 1) {
        const l = withTile[0].l
        entries.push({ kind: 'item', label: `Paint its layer: ${l.cfg.name}`, disabled: l === painted,
          title: l === painted ? 'Already the layer being painted' : 'Paint the layer this tile is on',
          onSelect: () => setTargetLayer(node.id, l.cfg.id) })
      }
      entries.push(
        { kind: 'separator' },
        { kind: 'item', label: `Fill here on ${painted.cfg.name}`, disabled: !painted.cfg.tilesetId || !first,
          title: 'Fill the joined cells that match this one with the picked tile',
          onSelect: () => run('Bucket fill', layer => { if (first) map.bucketFill(layer, col, row, first.tile, first.turn) }) },
        { kind: 'item', label: `Erase here on ${painted.cfg.name}`, danger: true,
          disabled: cellTile(painted.get(col, row)) < 0, title: 'Clear this cell of the layer being painted',
          onSelect: () => run('Erase tiles', layer => eraseCell(map, layer, col, row)) },
      )
      return entries
    }

    if (editorMode !== 'tilemap') hideCursor()

    viewport.addEventListener('mousedown', onDown, true)
    viewport.addEventListener('mousedown', onRightDown, true)
    viewport.addEventListener('contextmenu', onContextMenu, true)
    viewport.addEventListener('mouseenter', onEnter)
    viewport.addEventListener('mousemove', onEnter)
    viewport.addEventListener('mouseleave', onLeave)
    window.addEventListener('mousedown', trackButtons, true)
    window.addEventListener('mousedown', onAnyDown, true)
    window.addEventListener('mouseup', trackButtons, true)
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onMouseUp)
    window.addEventListener('keydown', onKey)
    window.addEventListener('keydown', onEditKey, true)
    return () => {
      viewport.removeEventListener('mousedown', onDown, true)
      viewport.removeEventListener('mousedown', onRightDown, true)
      viewport.removeEventListener('contextmenu', onContextMenu, true)
      viewport.removeEventListener('mouseenter', onEnter)
      viewport.removeEventListener('mousemove', onEnter)
      viewport.removeEventListener('mouseleave', onLeave)
      window.removeEventListener('mousedown', trackButtons, true)
      window.removeEventListener('mousedown', onAnyDown, true)
      window.removeEventListener('mouseup', trackButtons, true)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onMouseUp)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keydown', onEditKey, true)
      // Unmounted mid-stroke (the mode changed with the button held): the mouseup this was waiting for will never
      // arrive, so close the stroke here; a paint stroke's edits still count (a drag's shape is dropped), and the
      // camera must get its input back.
      onUp(null)
      // And the grid's hover glow goes with the brush.
      hideCursor()
    }
  }, [instance, editorScene, eventEmitter, editorMode, viewportRef])

  // Drop the overlays when the mode is left, so they cannot linger over the scene view, and from the old scene if the
  // scene changes under them.
  useEffect(() => {
    if (!editorScene) return
    const overlays = overlaysRef.current!
    return () => { overlays.cursor.dispose(); overlays.selection.dispose() }
  }, [editorScene])

  return menu.element
}
