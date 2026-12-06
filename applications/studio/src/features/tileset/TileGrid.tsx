import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Button, cn } from '@cleo/app-kit/ui'
import { token } from '@cleo/app-kit/utils/cssTokens'
import type { WangKind } from 'cleo'
import type { TilesetAsset } from '../../utils/tilesets'
import { tileRects } from '../../utils/sliceRemap'
import type { PixelRect } from '../../utils/spriteSheets'
import { MIDDLE_ZONE, peeringZones, zoneSet, type PeeringZone } from '../../utils/terrainPeering'
import { clamp } from '@cleo/app-kit/utils/math';
import { useAtlasSrc } from './TileThumb'

// The atlas with its tiles drawn over it, plus selection. Shared by the tileset editor (picking the tile being
// edited) and the tilemap palette (picking the brush, a rectangle being a stamp). The image is an <img>, not a canvas
// draw, so `image-rendering: pixelated` works at any zoom; only the grid (or the regions), the metadata markers and
// the selection are drawn on a canvas over the top.
//
// A tileset cut into free REGIONS shows them instead of the grid; the tileset tab can draw, move and resize them. The
// tab can also paint a terrain's PEERING bits on the tiles (each tile split three by three), and both hosts can hide
// the empty tiles.
//
// As everywhere in Studio, for every host: the wheel zooms about the pointer, and a right drag pans (the middle button
// too). A right click that does not move is still a click (frame picking takes the last frame off with it).

export type TileRect = { col: number; row: number; w: number; h: number }

/** The modifier keys held when a selection gesture started. */
export type TileSelectMods = {
  /** Shift: add to the selection rather than replace it. */
  additive: boolean
  /** Ctrl / Cmd: toggle the tiles in or out of the selection. */
  toggle: boolean
}

export const MIN_TILE_ZOOM = 0.25
export const MAX_TILE_ZOOM = 16
/** How far a right press may move and still be a click rather than a pan, screen pixels (as the Tilemap brush's). */
const PAN_SLOP = 4

/** Painting a terrain's peering bits: a click on one of a tile's 3 x 3 zones. */
export interface PeeringPaint {
  kind: WangKind
  /** The terrain's colour on the tiles. */
  colour: string
  /** The tile's place in the terrain: in it or not, and its bits. */
  bitsOf: (index: number) => { member: boolean; mask: number }
  onZone: (index: number, zone: PeeringZone) => void
}

/** Editing the regions of a tileset cut into them: draw a new one on empty atlas, drag one to move it, its corner to size it. */
export interface RegionEdit {
  onChange: (regions: PixelRect[], label: string, select?: number) => void
}

export interface TileGridProps {
  asset: TilesetAsset
  /** Selected tile indices. */
  selection: number[]
  /**
   * Fired on selection change. `rect` is present for a drag, and is what a multi-tile stamp is built from.
   * `mods` says whether the gesture adds or toggles; a host that has only one selection can ignore it.
   */
  onSelect: (indices: number[], rect: TileRect, mods: TileSelectMods) => void
  /** Allow dragging out a rectangle. Single-click selection only when false. */
  rectSelect?: boolean
  zoom?: number
  onZoomChange?: (zoom: number) => void
  /** Extra badge colour per tile, e.g. to mark solid or animated tiles. */
  markerOf?: (index: number) => string | null
  /** Shown as a call to action on the empty state, when the tileset has no atlas yet. */
  onImport?: () => void
  /**
   * Text drawn in a tile's bottom-left corner — the frame numbers of the animation being edited, so the
   * atlas shows which tiles play and in what order.
   */
  badges?: ReadonlyMap<number, string>
  /** A tile outlined as the subject of the current operation (the tile whose animation is being picked). */
  anchor?: number | null
  /** Right-click on a cell. The browser menu is suppressed only when this is given. */
  onCellContextMenu?: (index: number) => void
  /** The tile under the pointer, or null when it leaves the grid. Its cell is outlined while hovered. */
  onHover?: (index: number | null) => void
  /**
   * Dim the image outside the grid — the margin and whatever the slicing leaves over at the right and the
   * bottom — so a tile size that does not divide the atlas shows on the atlas itself.
   */
  showLeftover?: boolean
  /** Tiles covered over and left out of every selection: the empty ones, when the host hides them. */
  hidden?: ReadonlySet<number> | null
  /** While set, a click paints a terrain's bits instead of selecting. */
  peering?: PeeringPaint | null
  /** While set (and the tileset is cut into regions), drags draw, move and size regions. */
  regionEdit?: RegionEdit | null
  /** Cursor over the atlas. Crosshair by default. */
  cursor?: string
  className?: string
}

// Read from the design tokens at draw time, never at module scope (index.css is not applied yet then).
const gridColor = () => token('--text', 0.22)
const regionColor = () => token('--text', 0.45)
const selectFill = () => token('--highlight', 0.28)
const selectStroke = () => token('--highlight', 0.95)
const hoverStroke = () => token('--text', 0.7)
const anchorStroke = () => token('--warning', 0.95)
const badgeFill = () => token('--surface-sunken', 0.85)
const badgeText = () => token('--warning')
const leftoverFill = () => token('--bg', 0.6)
const hiddenFill = () => token('--surface-sunken', 0.92)

/** Screen pixels around a region's bottom-right corner that grab it for sizing. */
const GRIP = 7

type Drag =
  | { kind: 'cells'; start: { col: number; row: number } }
  | { kind: 'box'; x0: number; y0: number }
  | { kind: 'create'; x0: number; y0: number }
  | { kind: 'move'; index: number; x0: number; y0: number; base: PixelRect }
  | { kind: 'size'; index: number; base: PixelRect }

export default function TileGrid({
  asset, selection, onSelect, rectSelect = true, zoom: zoomProp, onZoomChange, markerOf, onImport,
  badges, anchor, onCellContextMenu, onHover, showLeftover = false, hidden, peering, regionEdit, cursor = 'crosshair',
  className,
}: TileGridProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const [internalZoom, setInternalZoom] = useState(1)
  const zoom = zoomProp ?? internalZoom
  const setZoom = onZoomChange ?? setInternalZoom
  /** The gesture in progress, or null. */
  const dragRef = useRef<Drag | null>(null)
  const dragModsRef = useRef<TileSelectMods>({ additive: false, toggle: false })
  const [drag, setDrag] = useState<TileRect | null>(null)
  /**
   * The live drag rect, mirrored out of state.
   * `onUp` needs the final rect; reading it from inside a `setDrag` updater would put a side effect in a
   * reducer, and React may run an updater more than once, re-firing `onSelect` onto the event bus.
   */
  const dragRectRef = useRef<TileRect | null>(null)
  /** A region drag's rectangle (a box selection, a new, moved or sized region), in image pixels. */
  const [ghost, setGhost] = useState<PixelRect | null>(null)
  const ghostRef = useRef<PixelRect | null>(null)
  const [hover, setHover] = useState<number | null>(null)
  const hoverRef = useRef<number | null>(null)
  /**
   * A right- or middle-button pan in progress: where it started, the scroll position then, its button, and whether it
   * has moved past PAN_SLOP (a right press that has not is a click).
   */
  const panRef = useRef<{ x: number; y: number; left: number; top: number; button: number; moved: boolean } | null>(null)
  /** The image point to keep under the cursor across a zoom step, applied once the new size is laid out. */
  const zoomAnchorRef = useRef<{ ux: number; uy: number; clientX: number; clientY: number } | null>(null)

  const src = useAtlasSrc(asset.textureId)

  const width = asset.imageWidth * zoom
  const height = asset.imageHeight * zoom
  const selected = useMemo(() => new Set(selection), [selection])
  const regions = asset.regions && asset.regions.length ? asset.regions : null
  const rects = useMemo(() => tileRects(asset), [asset.regions, asset.columns, asset.rows, asset.tileWidth, asset.tileHeight, asset.margin, asset.spacing])
  const count = rects.length

  // A layout effect, so the grid never lags the image by a frame when the zoom or the slicing changes.
  useLayoutEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const dpr = window.devicePixelRatio || 1
    canvas.width = Math.max(1, Math.round(width * dpr))
    canvas.height = Math.max(1, Math.round(height * dpr))
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, width, height)

    const stepX = (asset.tileWidth + asset.spacing) * zoom
    const stepY = (asset.tileHeight + asset.spacing) * zoom
    const tw = asset.tileWidth * zoom
    const th = asset.tileHeight * zoom
    const originX = asset.margin * zoom
    const originY = asset.margin * zoom
    /** A tile's rectangle on the canvas. */
    const at = (i: number): [number, number, number, number] => {
      const r = rects[i]
      return [r[0] * zoom, r[1] * zoom, r[2] * zoom, r[3] * zoom]
    }

    if (showLeftover && !regions) {
      // Everything outside the grid's own rectangle, as one even-odd fill.
      const gridW = (asset.columns - 1) * stepX + tw
      const gridH = (asset.rows - 1) * stepY + th
      ctx.beginPath()
      ctx.rect(0, 0, width, height)
      ctx.rect(originX, originY, gridW, gridH)
      ctx.fillStyle = leftoverFill()
      ctx.fill('evenodd')
    }

    ctx.lineWidth = 1
    if (regions) {
      ctx.strokeStyle = regionColor()
      for (let i = 0; i < count; i++) {
        const [x, y, w, h] = at(i)
        ctx.strokeRect(Math.round(x) + 0.5, Math.round(y) + 0.5, Math.max(1, Math.round(w) - 1), Math.max(1, Math.round(h) - 1))
      }
    } else {
      // Grid. One stroke per line rather than per cell: a 4096-tile atlas is ~130 lines, not 4096 rects.
      ctx.strokeStyle = gridColor()
      ctx.beginPath()
      for (let c = 0; c <= asset.columns; c++) {
        const x = Math.round(originX + c * stepX) + 0.5
        ctx.moveTo(x, originY)
        ctx.lineTo(x, originY + asset.rows * stepY)
        if (asset.spacing > 0 && c < asset.columns) {
          const x2 = Math.round(originX + c * stepX + tw) + 0.5
          ctx.moveTo(x2, originY)
          ctx.lineTo(x2, originY + asset.rows * stepY)
        }
      }
      for (let r = 0; r <= asset.rows; r++) {
        const y = Math.round(originY + r * stepY) + 0.5
        ctx.moveTo(originX, y)
        ctx.lineTo(originX + asset.columns * stepX, y)
        if (asset.spacing > 0 && r < asset.rows) {
          const y2 = Math.round(originY + r * stepY + th) + 0.5
          ctx.moveTo(originX, y2)
          ctx.lineTo(originX + asset.columns * stepX, y2)
        }
      }
      ctx.stroke()
    }

    // Over the grid, a pixel past each side, so a run of empty tiles reads as one covered patch with no lines in it.
    if (hidden && hidden.size) {
      ctx.fillStyle = hiddenFill()
      for (const i of hidden) {
        if (i < 0 || i >= count) continue
        const [x, y, w, h] = at(i)
        ctx.fillRect(Math.round(x), Math.round(y), Math.round(w) + 1, Math.round(h) + 1)
      }
    }

    if (markerOf) {
      for (let i = 0; i < count; i++) {
        const colour = markerOf(i)
        if (!colour) continue
        const [x, y, w] = at(i)
        const size = clamp(w * 0.25, 3, 6)
        ctx.fillStyle = colour
        ctx.fillRect(x + w - size - 1, y + 1, size, size)
      }
    }

    if (peering) {
      // The terrain's tiles: the middle filled for a member, each bit's zone filled; the hovered tile's zones outlined.
      const zones = peeringZones(peering.kind)
      for (let i = 0; i < count; i++) {
        const { member, mask } = peering.bitsOf(i)
        const isHover = i === hover
        if (!member && !isHover) continue
        const [x, y, w, h] = at(i)
        const zw = w / 3, zh = h / 3
        const zoneRect = (z: number): [number, number, number, number] => [x + (z % 3) * zw, y + Math.floor(z / 3) * zh, zw, zh]
        ctx.globalAlpha = 0.55
        ctx.fillStyle = peering.colour
        if (member) {
          ctx.fillRect(...zoneRect(MIDDLE_ZONE))
          for (const z of zones) if (zoneSet(peering.kind, mask, z)) ctx.fillRect(...zoneRect(z))
        }
        ctx.globalAlpha = 1
        if (isHover) {
          ctx.strokeStyle = peering.colour
          for (const z of [MIDDLE_ZONE, ...zones]) {
            const [zx, zy, zW, zH] = zoneRect(z)
            ctx.strokeRect(zx + 0.5, zy + 0.5, zW - 1, zH - 1)
          }
        }
      }
    }

    const SELECT_FILL = selectFill()
    const SELECT_STROKE = selectStroke()
    const paintRect = (x: number, y: number, rw: number, rh: number) => {
      ctx.fillStyle = SELECT_FILL
      ctx.fillRect(x, y, rw, rh)
      ctx.strokeStyle = SELECT_STROKE
      ctx.lineWidth = 2
      ctx.strokeRect(x + 1, y + 1, rw - 2, rh - 2)
    }
    const paint = (col: number, row: number, w: number, h: number) =>
      paintRect(originX + col * stepX, originY + row * stepY, (w - 1) * stepX + tw, (h - 1) * stepY + th)

    // A replacing drag shows only the rectangle it will select; an adding or toggling one shows it on top
    // of what is already selected.
    const mods = dragModsRef.current
    const moving = dragRef.current && (dragRef.current.kind === 'move' || dragRef.current.kind === 'size')
    if ((!drag && !ghost) || mods.additive || mods.toggle || moving) {
      for (const i of selected) {
        if (i < 0 || i >= count) continue
        if (moving && dragRef.current && 'index' in dragRef.current && dragRef.current.index === i) continue
        paintRect(...at(i))
      }
    }
    if (drag) paint(drag.col, drag.row, drag.w, drag.h)
    if (ghost) paintRect(ghost[0] * zoom, ghost[1] * zoom, ghost[2] * zoom, ghost[3] * zoom)
    if (regionEdit && regions) {
      // The sizing grip on each selected region's bottom-right corner.
      ctx.fillStyle = SELECT_STROKE
      for (const i of selected) {
        if (i < 0 || i >= count) continue
        const [x, y, w, h] = at(i)
        ctx.fillRect(x + w - 4, y + h - 4, 6, 6)
      }
    }

    if (hover !== null && hover >= 0 && hover < count && !drag && !ghost && !peering) {
      const [x, y, w, h] = at(hover)
      ctx.strokeStyle = hoverStroke()
      ctx.lineWidth = 1
      ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1)
    }

    if (anchor !== null && anchor !== undefined && anchor >= 0 && anchor < count) {
      const [x, y, w, h] = at(anchor)
      ctx.strokeStyle = anchorStroke()
      ctx.lineWidth = 2
      ctx.setLineDash([4, 3])
      ctx.strokeRect(x + 1, y + 1, w - 2, h - 2)
      ctx.setLineDash([])
    }

    if (badges && badges.size > 0) {
      for (const [i, text] of badges) {
        if (i < 0 || i >= count) continue
        const [x, y, w, h] = at(i)
        // Sized to the cell but never unreadable: a 16px tile at 100% still gets a 9px label.
        const font = clamp(Math.round(h * 0.32), 9, 14)
        ctx.font = `600 ${font}px ui-sans-serif, system-ui, sans-serif`
        ctx.textBaseline = 'bottom'
        const bw = Math.min(w - 2, ctx.measureText(text).width + 6)
        ctx.fillStyle = badgeFill()
        ctx.fillRect(x + 1, y + h - font - 3, bw, font + 2)
        ctx.fillStyle = badgeText()
        ctx.save()
        ctx.beginPath(); ctx.rect(x + 1, y, w - 2, h); ctx.clip()
        ctx.fillText(text, x + 4, y + h - 1)
        ctx.restore()
      }
    }
  }, [asset, rects, regions, count, zoom, width, height, selected, drag, ghost, markerOf, badges, anchor, hover, showLeftover, hidden, peering, regionEdit, src])

  // After a zoom step, scroll so the image point that was under the cursor is under it again.
  useLayoutEffect(() => {
    const a = zoomAnchorRef.current
    const wrap = wrapRef.current, scroller = scrollRef.current
    zoomAnchorRef.current = null
    if (!a || !wrap || !scroller) return
    const rect = wrap.getBoundingClientRect()
    scroller.scrollLeft += rect.left + a.ux * zoom - a.clientX
    scroller.scrollTop += rect.top + a.uy * zoom - a.clientY
  }, [zoom])

  // Wheel zoom on a NATIVE, non-passive listener: React registers wheel handlers as passive, where preventDefault is
  // ignored and the scroller would scroll (or, with Ctrl, the browser zoom the whole page) instead.
  const zoomRef = useRef({ zoom, setZoom })
  zoomRef.current = { zoom, setZoom }
  useEffect(() => {
    const scroller = scrollRef.current
    if (!scroller) return
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY === 0) return
      e.preventDefault()
      const { zoom: z, setZoom: set } = zoomRef.current
      const next = clamp(z * (e.deltaY < 0 ? 1.15 : 1 / 1.15), MIN_TILE_ZOOM, MAX_TILE_ZOOM)
      if (next === z) return
      const wrap = wrapRef.current
      if (wrap) {
        const rect = wrap.getBoundingClientRect()
        zoomAnchorRef.current = {
          ux: (e.clientX - rect.left) / z, uy: (e.clientY - rect.top) / z, clientX: e.clientX, clientY: e.clientY,
        }
      }
      set(next)
    }
    scroller.addEventListener('wheel', onWheel, { passive: false })
    return () => scroller.removeEventListener('wheel', onWheel)
  }, [src])

  /** The pointer in image pixels (fractional), or null off the image. */
  const pixelAt = (e: { clientX: number; clientY: number }): [number, number] | null => {
    const wrap = wrapRef.current
    if (!wrap) return null
    const rect = wrap.getBoundingClientRect()
    return [(e.clientX - rect.left) / zoom, (e.clientY - rect.top) / zoom]
  }

  const cellAt = (e: { clientX: number; clientY: number }): { col: number; row: number } | null => {
    const p = pixelAt(e)
    if (!p) return null
    const px = p[0] - asset.margin
    const py = p[1] - asset.margin
    const col = Math.floor(px / (asset.tileWidth + asset.spacing))
    const row = Math.floor(py / (asset.tileHeight + asset.spacing))
    if (col < 0 || row < 0 || col >= asset.columns || row >= asset.rows) return null
    return { col, row }
  }

  /** The tile under the pointer: its grid cell, or the topmost region holding the point. */
  const indexAt = (e: { clientX: number; clientY: number }): number | null => {
    if (!regions) {
      const cell = cellAt(e)
      return cell ? cell.row * asset.columns + cell.col : null
    }
    const p = pixelAt(e)
    if (!p) return null
    for (let i = rects.length - 1; i >= 0; i--) {
      const [x, y, w, h] = rects[i]
      if (p[0] >= x && p[0] < x + w && p[1] >= y && p[1] < y + h) return i
    }
    return null
  }

  const visible = (i: number) => !hidden || !hidden.has(i)

  const emit = (rect: TileRect) => {
    const indices: number[] = []
    for (let r = 0; r < rect.h; r++)
      for (let c = 0; c < rect.w; c++) indices.push((rect.row + r) * asset.columns + rect.col + c)
    onSelect(indices.filter(visible), rect, dragModsRef.current)
  }
  /** The regions a box (image pixels) touches, selected. */
  const emitBox = (box: PixelRect) => {
    const [bx, by, bw, bh] = box
    const indices: number[] = []
    rects.forEach(([x, y, w, h], i) => {
      if (x < bx + bw && x + w > bx && y < by + bh && y + h > by && visible(i)) indices.push(i)
    })
    onSelect(indices, { col: indices[0] ?? 0, row: 0, w: 1, h: 1 }, dragModsRef.current)
  }
  // Behind refs so the window listener below can register ONCE: these close over `asset` and the props, which
  // change identity on most renders.
  const live = useRef({ emit, emitBox, rects, regionEdit, asset, indexAt, onCellContextMenu })
  live.current = { emit, emitBox, rects, regionEdit, asset, indexAt, onCellContextMenu }

  const setDragRect = (rect: TileRect | null) => {
    dragRectRef.current = rect
    setDrag(rect)
  }
  const setGhostRect = (rect: PixelRect | null) => {
    ghostRef.current = rect
    setGhost(rect)
  }

  const setHovered = (index: number | null) => {
    if (hoverRef.current === index) return
    hoverRef.current = index
    setHover(index)
    onHover?.(index)
  }

  /** A rectangle between two image points, whole pixels, inside the image, at least one pixel. */
  const boxBetween = (x0: number, y0: number, x1: number, y1: number): PixelRect => {
    const left = clamp(Math.floor(Math.min(x0, x1)), 0, asset.imageWidth - 1)
    const top = clamp(Math.floor(Math.min(y0, y1)), 0, asset.imageHeight - 1)
    const right = clamp(Math.ceil(Math.max(x0, x1)), left + 1, asset.imageWidth)
    const bottom = clamp(Math.ceil(Math.max(y0, y1)), top + 1, asset.imageHeight)
    return [left, top, right - left, bottom - top]
  }

  const onDown = (e: React.MouseEvent) => {
    if (e.button === 1 || e.button === 2) {
      // Right or middle button: pan. preventDefault stops the browser's own autoscroll.
      const scroller = scrollRef.current
      if (!scroller) return
      e.preventDefault()
      panRef.current = { x: e.clientX, y: e.clientY, left: scroller.scrollLeft, top: scroller.scrollTop, button: e.button, moved: false }
      return
    }
    if (e.button !== 0) return
    dragModsRef.current = { additive: e.shiftKey, toggle: e.ctrlKey || e.metaKey }

    if (peering) {
      const i = indexAt(e)
      const p = pixelAt(e)
      if (i === null || !p) return
      e.preventDefault()
      const [x, y, w, h] = rects[i]
      const zx = clamp(Math.floor(((p[0] - x) / w) * 3), 0, 2)
      const zy = clamp(Math.floor(((p[1] - y) / h) * 3), 0, 2)
      peering.onZone(i, (zy * 3 + zx) as PeeringZone)
      return
    }

    if (regions) {
      const p = pixelAt(e)
      if (!p) return
      e.preventDefault()
      const i = indexAt(e)
      if (regionEdit) {
        // The grip of a selected region sizes it; a region moves; empty atlas draws a new one.
        for (const s of selected) {
          const r = rects[s]
          if (!r) continue
          if (Math.abs(p[0] - (r[0] + r[2])) * zoom <= GRIP && Math.abs(p[1] - (r[1] + r[3])) * zoom <= GRIP) {
            dragRef.current = { kind: 'size', index: s, base: [...r] as PixelRect }
            setGhostRect([...r] as PixelRect)
            return
          }
        }
        if (i !== null) {
          if (!selected.has(i) || dragModsRef.current.additive || dragModsRef.current.toggle) onSelect([i], { col: i, row: 0, w: 1, h: 1 }, dragModsRef.current)
          dragRef.current = { kind: 'move', index: i, x0: p[0], y0: p[1], base: [...rects[i]] as PixelRect }
          return
        }
        dragRef.current = { kind: 'create', x0: p[0], y0: p[1] }
        setGhostRect(boxBetween(p[0], p[1], p[0], p[1]))
        return
      }
      if (i !== null) {
        if (!visible(i)) return
        onSelect([i], { col: i, row: 0, w: 1, h: 1 }, dragModsRef.current)
        return
      }
      if (rectSelect) {
        dragRef.current = { kind: 'box', x0: p[0], y0: p[1] }
        setGhostRect(boxBetween(p[0], p[1], p[0], p[1]))
      }
      return
    }

    const cell = cellAt(e)
    if (!cell) return
    e.preventDefault()
    if (!rectSelect) { emit({ ...cell, w: 1, h: 1 }); return }
    dragRef.current = { kind: 'cells', start: cell }
    setDragRect({ ...cell, w: 1, h: 1 })
  }

  const onMove = (e: React.MouseEvent) => {
    setHovered(indexAt(e))
    const d = dragRef.current
    if (!d) return
    if (d.kind === 'cells') {
      const cell = cellAt(e)
      if (!cell) return
      setDragRect({
        col: Math.min(d.start.col, cell.col),
        row: Math.min(d.start.row, cell.row),
        w: Math.abs(cell.col - d.start.col) + 1,
        h: Math.abs(cell.row - d.start.row) + 1,
      })
      return
    }
    const p = pixelAt(e)
    if (!p) return
    if (d.kind === 'box' || d.kind === 'create') setGhostRect(boxBetween(d.x0, d.y0, p[0], p[1]))
    else if (d.kind === 'move') {
      const [x, y, w, h] = d.base
      const nx = clamp(Math.round(x + p[0] - d.x0), 0, asset.imageWidth - w)
      const ny = clamp(Math.round(y + p[1] - d.y0), 0, asset.imageHeight - h)
      setGhostRect([nx, ny, w, h])
    } else if (d.kind === 'size') {
      setGhostRect(boxBetween(d.base[0], d.base[1], p[0], p[1]))
    }
  }

  // On window rather than the element: a drag or a pan that leaves the grid must still finish. Registered
  // once — everything it touches is a ref.
  useEffect(() => {
    const onWinMove = (e: MouseEvent) => {
      const pan = panRef.current, scroller = scrollRef.current
      if (!pan || !scroller) return
      if (!pan.moved && Math.hypot(e.clientX - pan.x, e.clientY - pan.y) <= PAN_SLOP) return
      pan.moved = true
      scroller.scrollLeft = pan.left - (e.clientX - pan.x)
      scroller.scrollTop = pan.top - (e.clientY - pan.y)
    }
    const onUp = (e: MouseEvent) => {
      const pan = panRef.current
      panRef.current = null
      if (pan) {
        // A right press that never moved is a right click: the host's, on the tile under it.
        const { indexAt: tileAt, onCellContextMenu: onRightClick } = live.current
        if (pan.button === 2 && !pan.moved && onRightClick) {
          const i = tileAt(e)
          if (i !== null) onRightClick(i)
        }
        return
      }
      const d = dragRef.current
      if (!d) return
      dragRef.current = null
      const { emit: emitCells, emitBox: emitRegions, rects: all, regionEdit: edit } = live.current
      if (d.kind === 'cells') {
        const rect = dragRectRef.current
        setDragRect(null)
        // AFTER the state write, never inside its updater: emit() reaches the event bus and sets state in
        // other components.
        if (rect) emitCells(rect)
        return
      }
      const ghostNow = ghostRef.current
      setGhostRect(null)
      if (!ghostNow) return
      if (d.kind === 'box') { emitRegions(ghostNow); return }
      if (!edit) return
      const next = all.map(r => [...r] as PixelRect)
      if (d.kind === 'create') {
        // A click without a drag is not a region.
        if (ghostNow[2] < 2 && ghostNow[3] < 2) return
        next.push(ghostNow)
        edit.onChange(next, 'Add region', next.length - 1)
      } else {
        const before = next[d.index]
        if (before && before.every((v, k) => v === ghostNow[k])) return
        next[d.index] = ghostNow
        edit.onChange(next, d.kind === 'move' ? 'Move region' : 'Size region', d.index)
      }
    }
    window.addEventListener('mousemove', onWinMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onWinMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [])

  // The right button is the pan's (a click without moving is handled on its release, above): no browser or panel menu.
  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
  }

  if (!src) {
    return (
      <div className={cn('flex flex-col items-center justify-center gap-2 text-ui text-muted', className)}>
        <p>This tileset has no atlas image.</p>
        {onImport
          ? <Button size='sm' onClick={onImport}>Import image…</Button>
          : <p>Drop one onto its Atlas slot.</p>}
      </div>
    )
  }

  return (
    <div ref={scrollRef} className={cn('overflow-auto', className)}>
      <div
        ref={wrapRef}
        className='relative select-none'
        style={{ width, height, cursor: panRef.current ? 'grabbing' : peering ? 'pointer' : cursor }}
        onMouseDown={onDown}
        onMouseMove={onMove}
        onMouseLeave={() => setHovered(null)}
        onContextMenu={onContextMenu}
        // Middle-click on some platforms pastes or opens an autoscroll; the pan owns that button here.
        onAuxClick={(e) => { if (e.button === 1) e.preventDefault() }}
      >
        <img
          src={src}
          alt=''
          draggable={false}
          style={{ width, height, imageRendering: 'pixelated', display: 'block' }}
        />
        <canvas ref={canvasRef} className='absolute inset-0 pointer-events-none' style={{ width, height }} />
      </div>
    </div>
  )
}
