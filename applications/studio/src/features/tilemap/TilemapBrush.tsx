import { useEffect, useRef } from 'react'
import {
  Geometry, Material, Model, ModelNode, Raycaster, TilemapNode, cellCorners, cellFlipX, cellFlipY, cellRot90, cellTile,
  isTextEntryEvent, markEditorOnly,
} from 'cleo'
import type { Node, TileEdit } from 'cleo'
import { useContextMenu, type MenuEntry } from '@cleo/app-kit/ui'
import { toast } from '@cleo/app-kit/feedback/toastStore'
import { viewRectOf } from '@cleo/app-kit/engine/viewRect'
import { useCleoEngine } from '../EngineContext'
import {
  getTilemapBrush, layerViewFlags, resolveTargetLayer, resolveTargetMap, setTargetLayer, setTilemapBrush,
  subscribeTilemapBrush, type TilemapBrushSettings,
} from './tilemapBrushStore'
import { STROKE_LABEL, orientForKey, tilemapToolForKey } from './tilemapTools'
import { paintRefusal } from './layerState'
import { useTilemapEdit } from './useTilemapEdit'

interface Props {
  viewportRef: React.RefObject<HTMLDivElement>
}

/** Whether `root` is among `node`'s ancestors — false for a node stranded under a root a parse swapped out. */
function isUnder(node: Node, root: Node): boolean {
  for (let n = node.parent; n; n = n.parent) if (n === root) return true
  return false
}

/** A right-press that moved this far (client pixels) panned the view: no menu on its release. */
const PAN_SLOP = 4

/**
 * Tilemap mode's viewport tool. Left-drag paints the painted layer (tilemapBrushStore) with the chosen tool, in the
 * CAPTURE phase, suppressing camera and click selection through GIZMO_DRAG_*; Shift turns the stroke into erasing.
 * Right-drag pans as everywhere; a right-click without a drag opens the cell's menu. The digits pick a tool and X / Y /
 * Z turn the tiles placed (the keymap's keys). Picking intersects the ray with the map's own Z plane, exact under the
 * 2D orthographic camera, in whichever pane of a split view is edited.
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
  const paintingRef = useRef(false)
  const cursorRef = useRef<ModelNode | null>(null)
  // The open stroke: its map and layer by id, the cells written so far, and whether Shift made it an erase.
  const strokeRef = useRef<{ nodeId: string; layerId: string; layerIndex: number; edits: TileEdit[]; label: string; erase: boolean } | null>(null)
  // Where a rectangle drag began, in cell coordinates.
  const anchorRef = useRef<{ col: number; row: number } | null>(null)
  const recordRef = useRef(recordStroke)
  recordRef.current = recordStroke
  const openMenuRef = useRef(menu.open)
  openMenuRef.current = menu.open

  /** A unit square outline as a line loop, scaled per-cell to trace the hovered tile. */
  const buildOutline = (points: number): Geometry => {
    const positions: [number, number, number][] = []
    const normals: [number, number, number][] = []
    const uvs: [number, number][] = []
    const indices: number[] = []
    for (let i = 0; i < points; i++) {
      positions.push([0, 0, 0])
      normals.push([0, 0, 1])
      uvs.push([0, 0])
    }
    for (let i = 0; i < points; i++) indices.push(i, (i + 1) % points)
    return new Geometry(positions, normals, uvs, [], [], indices, false)
  }

  // The cursor is a scene node named with the __editor__ prefix, which is what keeps it out of selection, out of the
  // scene tree and out of every serialization, and what stops it marking the scene unsaved.
  //
  // Built, swapped, shown, hidden and removed under withoutDirty, so none of it becomes an undo step either: those would
  // interleave with the stroke entries below and clear the redo stack. Swapped with the synchronous `removeNode`, never
  // `remove()` — that despawns now and leaves the detach to the scene's update sweep a frame later, outside any bracket.
  const ensureCursor = (points: number): ModelNode | null => {
    if (!editorScene) return null
    const current = cursorRef.current
    // Rebuilt when the outline's point count changes, and when the cursor is no longer in the live tree: openScene
    // parses INTO this same Scene object and swaps its root, stranding it under the old one.
    if (current && current.model.geometry.vertexCount === points && isUnder(current, editorScene.root)) return current
    return withoutDirty(() => {
      if (current) editorScene.removeNode(current)
      const node = new ModelNode(
        '__editor__tilemapCursor',
        new Model(buildOutline(points), Material.Basic({ color: [1, 0.9, 0.2] }, { wireframe: true, castShadow: false })),
      )
      // Chrome: drawn in the overlay layer the post chain never sees. See LandscapeBrush.
      markEditorOnly(node)
      node.visible = false
      editorScene.addNode(node)
      cursorRef.current = node
      return node
    })
  }

  /**
   * Show or hide the cursor, writing only on a change. `visible` is an unconditional structural emit: each write
   * re-traverses every live Scene, reschedules the helper reconciler and rebuilds the scene tree.
   */
  const setCursorShown = (cursor: ModelNode, shown: boolean) => {
    if (cursor.visible !== shown) withoutDirty(() => { cursor.visible = shown })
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

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport || !instance) return

    const target = (): { node: TilemapNode; layerIndex: number } | null => {
      const node = resolveTargetMap(Array.from(editorScene.tilemaps) as TilemapNode[], getTilemapBrush())
      if (!node) return null
      const layerIndex = resolveTargetLayer(node, getTilemapBrush())
      return layerIndex >= 0 ? { node, layerIndex } : null
    }

    const cellAt = (clientX: number, clientY: number): { node: TilemapNode; layerIndex: number; col: number; row: number } | null => {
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

    const showCursor = (node: TilemapNode, col: number, row: number, w = 1, h = 1) => {
      const grid = node.tilemap.grid
      // A hex/diamond cell traces its real outline; a rectangular selection traces the block instead.
      const block = w > 1 || h > 1 || grid.kind === 'orthogonal'
      const corners = block ? null : cellCorners(grid, col, row)
      const points = corners ? corners.length / 2 : 4
      const cursor = ensureCursor(points)
      if (!cursor) return
      // Written in place: `positions` is the geometry's live buffer, and the cursor node is rebuilt whenever the point
      // count changes, so the length always matches. Re-uploaded in the layout the node packed it with
      // (`vertexAttributes`), never a fixed list: the Basic material packs only position + uv, and a wider write
      // overflows the buffer under WebGPU.
      const geometry = cursor.model.geometry
      const positions = geometry.positions
      positions.fill(0)
      const origin = node.tilemap.origin
      if (corners) {
        for (let i = 0; i < points; i++) {
          positions[i * 3] = corners[i * 2] - origin[0]
          positions[i * 3 + 1] = corners[i * 2 + 1] - origin[1]
        }
      } else {
        const [cx, cy] = node.tilemap.cellToWorld(col, row)
        const left = cx - origin[0] - grid.cellWidth / 2
        const top = cy - origin[1] + grid.cellHeight / 2
        const right = left + w * grid.cellWidth
        const bottom = top - h * grid.cellHeight
        const pts: [number, number][] = [[left, bottom], [right, bottom], [right, top], [left, top]]
        pts.forEach(([px, py], i) => { positions[i * 3] = px; positions[i * 3 + 1] = py })
      }
      if (cursor.initialized) cursor.model.mesh.updateVertexData(geometry.getData([...cursor.vertexAttributes]))
      cursor.setPosition([origin[0], origin[1], origin[2] + 0.02])
      setCursorShown(cursor, true)
    }
    const hideCursor = () => { if (cursorRef.current) setCursorShown(cursorRef.current, false) }

    /** Every cell the palette selection covers, anchored at (col, row) as its top-left. -1 cells are left alone. */
    const stampCells = (b: TilemapBrushSettings, col: number, row: number): { col: number; row: number; tile: number }[] => {
      const { stamp } = b
      const out: { col: number; row: number; tile: number }[] = []
      for (let r = 0; r < stamp.h; r++)
        for (let c = 0; c < stamp.w; c++) {
          const tile = stamp.tiles[r * stamp.w + c]
          if (tile === undefined || tile < 0) continue
          out.push({ col: col + c, row: row + r, tile })
        }
      return out
    }

    const paint = (node: TilemapNode, layer: number, col: number, row: number, erase: boolean) => {
      const b = getTilemapBrush()
      const map = node.tilemap
      const orient = b.orient
      if (erase) {
        if (b.tool === 'bucket') map.bucketFill(layer, col, row, -1)
        else for (const cell of b.tool === 'brush' ? stampCells(b, col, row) : [{ col, row }]) map.eraseTile(layer, cell.col, cell.row)
        return
      }
      switch (b.tool) {
        case 'eraser':
          map.eraseTile(layer, col, row)
          break
        case 'bucket':
          map.bucketFill(layer, col, row, b.stamp.tiles[0] ?? 0, orient)
          break
        case 'autotile':
          if (b.terrainId !== null) map.applyAutoTile(layer, col, row, b.terrainId)
          break
        case 'randomize':
          if (b.variantSetId !== null) map.applyVariant(layer, col, row, b.variantSetId, orient)
          break
        case 'brush':
        default:
          // A block picked in the palette is laid as a block.
          for (const cell of stampCells(b, col, row)) map.setTile(layer, cell.col, cell.row, cell.tile, orient)
          break
      }
    }

    // The brush listens in the capture phase on the viewport, an ancestor of the floating toolbar; without this a click
    // on a control there starts a stroke and never reaches the control.
    const inOverlay = (t: EventTarget | null) => !!(t as HTMLElement | null)?.closest?.('[data-cleo-overlay]')

    /** Run `fn` collecting its cell writes into the open stroke. */
    const record = (node: TilemapNode, fn: () => void) => {
      const { edits } = node.tilemap.recordEdits(fn)
      if (strokeRef.current) strokeRef.current.edits.push(...edits)
    }

    const endStroke = () => {
      const s = strokeRef.current
      strokeRef.current = null
      anchorRef.current = null
      if (s && s.edits.length) recordRef.current(s.nodeId, s.layerId, s.label, s.edits)
    }

    /** Take the tile at a cell (from the painted layer, else the topmost drawn layer with one) into the brush. */
    const pickAt = (node: TilemapNode, layerIndex: number, col: number, row: number): boolean => {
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
      const tile = cellTile(packed)
      if (tile < 0) return false
      setTilemapBrush({
        stamp: { w: 1, h: 1, tiles: [tile] }, tool: 'brush',
        orient: { flipX: cellFlipX(packed), flipY: cellFlipY(packed), rot90: cellRot90(packed) },
      })
      return true
    }

    const onDown = (e: MouseEvent) => {
      if (editorMode !== 'tilemap' || e.button !== 0) return
      if (inOverlay(e.target)) return
      const hit = cellAt(e.clientX, e.clientY)
      if (!hit) return
      const b = getTilemapBrush()
      const layer = hit.node.tilemap.layers[hit.layerIndex]

      // The picker reads rather than writes, so it neither opens a stroke nor suppresses the camera.
      if (b.tool === 'eyedropper') {
        pickAt(hit.node, hit.layerIndex, hit.col, hit.row)
        e.preventDefault(); e.stopPropagation()
        return
      }
      const refusal = paintRefusal(layer, b)
      if (refusal) { toast.info(refusal); return }

      paintingRef.current = true
      eventEmitter.emit('GIZMO_DRAG_START', { axis: 'tilemap', nodeId: hit.node.id })
      const erase = e.shiftKey && b.tool !== 'eraser'
      strokeRef.current = {
        nodeId: hit.node.id, layerId: layer.cfg.id, layerIndex: hit.layerIndex, edits: [], erase,
        label: erase ? 'Erase tiles' : STROKE_LABEL[b.tool],
      }
      if (b.tool === 'rect') anchorRef.current = { col: hit.col, row: hit.row }
      else record(hit.node, () => paint(hit.node, hit.layerIndex, hit.col, hit.row, erase))

      showCursor(hit.node, hit.col, hit.row)
      e.preventDefault()
      e.stopPropagation()
    }

    const onMove = (e: MouseEvent) => {
      if (editorMode !== 'tilemap') return
      if (!paintingRef.current && inOverlay(e.target)) { hideCursor(); return }
      const hit = cellAt(e.clientX, e.clientY)
      if (!hit) { if (!paintingRef.current) hideCursor(); return }

      const b = getTilemapBrush()
      const s = strokeRef.current
      const anchor = anchorRef.current
      // Painted onto the stroke's own layer, whatever is picked while it runs.
      if (paintingRef.current && s && b.tool !== 'rect') {
        const layerIndex = hit.node.tilemap.layerIndexById(s.layerId)
        if (layerIndex >= 0) record(hit.node, () => paint(hit.node, layerIndex, hit.col, hit.row, s.erase))
      }

      if (anchor) {
        showCursor(hit.node,
          Math.min(anchor.col, hit.col), Math.min(anchor.row, hit.row),
          Math.abs(hit.col - anchor.col) + 1, Math.abs(hit.row - anchor.row) + 1)
      } else if (b.tool === 'brush') {
        showCursor(hit.node, hit.col, hit.row, b.stamp.w, b.stamp.h)
      } else {
        showCursor(hit.node, hit.col, hit.row)
      }
    }

    const onUp = (e: MouseEvent | null) => {
      if (!paintingRef.current) return
      paintingRef.current = false
      const s = strokeRef.current
      const anchor = anchorRef.current
      const hit = e ? cellAt(e.clientX, e.clientY) : null
      // The rectangle is only written on release: painting it live would record every intermediate size.
      if (anchor && hit && s) {
        const layerIndex = hit.node.tilemap.layerIndexById(s.layerId)
        const b = getTilemapBrush()
        if (layerIndex >= 0) record(hit.node, () => hit.node.tilemap.fillRect(layerIndex, anchor.col, anchor.row, hit.col, hit.row,
          s.erase ? -1 : (b.stamp.tiles[0] ?? 0), b.orient))
      }
      endStroke()
      eventEmitter.emit('GIZMO_DRAG_END', { axis: null, nodeId: null })
    }
    const onMouseUp = (e: MouseEvent) => onUp(e)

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
      if (turn) {
        const o = getTilemapBrush().orient
        setTilemapBrush({ orient: { ...o, [turn]: !o[turn] } })
        e.preventDefault()
      }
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
    const cellMenu = (hit: { node: TilemapNode; layerIndex: number; col: number; row: number }): MenuEntry[] => {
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
      const entries: MenuEntry[] = [
        { kind: 'item', label: 'Pick this tile', disabled: withTile.length === 0,
          title: withTile.length ? 'Paint with the tile here, turned as it is' : 'No tile here',
          onSelect: () => { pickAt(node, hit.layerIndex, col, row) } },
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
        { kind: 'item', label: `Fill here on ${painted.cfg.name}`, disabled: !painted.cfg.tilesetId,
          title: 'Fill the joined cells that match this one with the picked tile',
          onSelect: () => run('Bucket fill', layer => map.bucketFill(layer, col, row, b.stamp.tiles[0] ?? 0, b.orient)) },
        { kind: 'item', label: `Erase here on ${painted.cfg.name}`, danger: true,
          disabled: cellTile(painted.get(col, row)) < 0, title: 'Clear this cell of the layer being painted',
          onSelect: () => run('Erase tiles', layer => map.eraseTile(layer, col, row)) },
      )
      return entries
    }

    if (editorMode !== 'tilemap') hideCursor()

    viewport.addEventListener('mousedown', onDown, true)
    viewport.addEventListener('mousedown', onRightDown, true)
    viewport.addEventListener('contextmenu', onContextMenu, true)
    window.addEventListener('mousedown', trackButtons, true)
    window.addEventListener('mouseup', trackButtons, true)
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onMouseUp)
    window.addEventListener('keydown', onKey)
    return () => {
      viewport.removeEventListener('mousedown', onDown, true)
      viewport.removeEventListener('mousedown', onRightDown, true)
      viewport.removeEventListener('contextmenu', onContextMenu, true)
      window.removeEventListener('mousedown', trackButtons, true)
      window.removeEventListener('mouseup', trackButtons, true)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onMouseUp)
      window.removeEventListener('keydown', onKey)
      // Unmounted mid-stroke (the mode changed with the button held): the mouseup this was waiting for will never
      // arrive, so close the stroke here; its edits still count, and the camera must get its input back.
      onUp(null)
    }
  }, [instance, editorScene, eventEmitter, editorMode, viewportRef])

  // Drop the cursor when the mode is left, so it cannot linger over the scene view, and from the old scene if the
  // scene changes under it.
  useEffect(() => {
    if (!editorScene) return
    return () => {
      const cursor = cursorRef.current
      cursorRef.current = null
      if (cursor) withoutDirty(() => editorScene.removeNode(cursor))
    }
  }, [editorScene])

  return menu.element
}
