import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button, Glyph, Hint, cn } from '@cleo/app-kit/ui'
import type { TilesetAsset } from '../../utils/tilesets'
import { tileRect } from '../../utils/tilesets'
import {
  TILE_SHAPE_PRESETS, insertShapePoint, removeShapePoint, snapTileShape, tileShapeFromAlpha, tileShapeHull, tileShapeIssue,
} from '../../utils/tileShapes'
import { useAtlasImage } from './TileThumb'
import { atlasPixels } from './emptyTiles'

// The outline a body meets on a tile with a custom collision shape, drawn over the tile: drag a corner to move it
// (it lands on the tile's pixels; Ctrl places it freely), click the dot halfway along an edge to add a corner there,
// right-click a corner to take it away. The presets and "From alpha" (the outline around the tile's opaque pixels)
// replace the whole outline. Each finished drag or click is one undo step.

/** The editor's longer side, in CSS pixels. */
const EDITOR_SIZE = 132
/** At or under this many pixels a side, the tile's pixel grid is drawn under the outline. */
const PIXEL_GRID_MAX = 32

/** A preset's outline as a small icon. */
function PresetGlyph({ points }: { points: readonly number[] }) {
  const d = []
  for (let i = 0; i + 1 < points.length; i += 2) d.push(`${4 + points[i] * 16} ${20 - points[i + 1] * 16}`)
  return (
    <Glyph>
      <rect x='4' y='4' width='16' height='16' strokeOpacity='0.35' />
      <path d={`M${d.join('L')}z`} fill='currentColor' fillOpacity='0.35' />
    </Glyph>
  )
}

/** An outline read from a picture's opaque pixels: here and on a Collider 2D's "From sprite". */
export const AlphaIcon = () => (
  <Glyph>
    <path d='M8 18c-3-1-4-5-2-8s5-5 8-5 6 3 5 7-4 7-8 7z' strokeDasharray='2.5 2' />
    <path d='M7 17l3-9h4l3 9' />
  </Glyph>
)

interface TileShapeEditorProps {
  asset: TilesetAsset
  tile: number
  /** The tile's outline; absent: the whole tile. */
  shape: readonly number[] | undefined
  /** A finished change: one undo step. */
  onChange: (shape: number[]) => void
}

export default function TileShapeEditor({ asset, tile, shape, onChange }: TileShapeEditorProps) {
  const r = tileRect(asset, tile)
  const w = Math.max(1, r.w), h = Math.max(1, r.h)
  const committed = shape && shape.length >= 6 ? shape : TILE_SHAPE_PRESETS[0].points
  // The outline while a corner is held; the committed one otherwise.
  const [live, setLive] = useState<number[] | null>(null)
  const points = live ?? committed
  const svgRef = useRef<SVGSVGElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const drag = useRef<{ index: number; pointerId: number } | null>(null)
  const image = useAtlasImage(asset.textureId)

  useEffect(() => { setLive(null); drag.current = null }, [tile, asset.id])

  const scale = EDITOR_SIZE / Math.max(w, h)
  const viewW = Math.round(w * scale), viewH = Math.round(h * scale)
  const handle = 4.5 / scale // in tile pixels: a constant size on screen

  useLayoutEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const dpr = window.devicePixelRatio || 1
    canvas.width = Math.round(viewW * dpr)
    canvas.height = Math.round(viewH * dpr)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, viewW, viewH)
    if (!image) return
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(image, r.x, r.y, r.w, r.h, 0, 0, viewW, viewH)
  }, [image, r.x, r.y, r.w, r.h, viewW, viewH])

  const toLocal = (e: React.PointerEvent, fine: boolean): [number, number] => {
    const box = svgRef.current!.getBoundingClientRect()
    const u = (e.clientX - box.left) / Math.max(1, box.width)
    const v = 1 - (e.clientY - box.top) / Math.max(1, box.height)
    if (fine) return [Math.min(1, Math.max(0, u)), Math.min(1, Math.max(0, v))]
    const [x, y] = snapTileShape([u, v], w, h)
    return [x, y]
  }

  const startDrag = (e: React.PointerEvent, index: number, from: number[]) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    svgRef.current?.setPointerCapture(e.pointerId)
    drag.current = { index, pointerId: e.pointerId }
    setLive(from)
  }
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d || d.pointerId !== e.pointerId || !live) return
    const [x, y] = toLocal(e, e.ctrlKey || e.metaKey)
    if (live[d.index * 2] === x && live[d.index * 2 + 1] === y) return
    const next = [...live]
    next[d.index * 2] = x
    next[d.index * 2 + 1] = y
    setLive(next)
  }
  const onUp = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d || d.pointerId !== e.pointerId) return
    drag.current = null
    const next = live
    setLive(null)
    if (next && next.some((v, i) => v !== committed[i])) onChange(next)
  }

  const fromAlpha = () => {
    const pixels = image ? atlasPixels(image) : null
    if (!pixels) return
    const outline = tileShapeFromAlpha(pixels, [r.x, r.y, r.w, r.h])
    if (outline) onChange(outline)
  }

  const issue = tileShapeIssue(points)
  const hull = issue ? tileShapeHull(points) : null
  const n = points.length / 2
  const at = (i: number): [number, number] => [points[i * 2] * w, (1 - points[i * 2 + 1]) * h]
  const path = (pts: readonly number[]) => {
    const d = []
    for (let i = 0; i + 1 < pts.length; i += 2) d.push(`${pts[i] * w} ${(1 - pts[i + 1]) * h}`)
    return `M${d.join('L')}z`
  }

  return (
    <div className='space-y-1.5'>
      <div className='flex gap-2'>
        <div className='relative shrink-0 rounded border border-border cleo-texture-checker' style={{ width: viewW + 2, height: viewH + 2 }}>
          <canvas ref={canvasRef} className='absolute left-0 top-0 opacity-80' style={{ width: viewW, height: viewH }} />
          <svg ref={svgRef} className='absolute left-0 top-0 touch-none overflow-visible' width={viewW} height={viewH} viewBox={`0 0 ${w} ${h}`}
            onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
            onContextMenu={(e) => e.preventDefault()}>
            {w <= PIXEL_GRID_MAX && h <= PIXEL_GRID_MAX && (
              <path className='text-border-subtle' stroke='currentColor' strokeWidth={0.5 / scale} fill='none'
                d={[...Array(w - 1)].map((_, i) => `M${i + 1} 0V${h}`).join('') + [...Array(h - 1)].map((_, i) => `M0 ${i + 1}H${w}`).join('')} />
            )}
            {hull && <path d={path(hull)} fill='none' className='text-warning' stroke='currentColor' strokeWidth={1.2 / scale} strokeDasharray={`${3 / scale} ${2 / scale}`} />}
            <path d={path(points)} className={issue ? 'text-warning' : 'text-accent'} fill='currentColor' fillOpacity={0.25}
              stroke='currentColor' strokeWidth={1.5 / scale} />
            {[...Array(n)].map((_, i) => {
              const [ax, ay] = at(i), [bx, by] = at((i + 1) % n)
              return (
                <circle key={`m${i}`} cx={(ax + bx) / 2} cy={(ay + by) / 2} r={handle * 0.7} className='text-accent cursor-copy'
                  fill='var(--color-surface, #222)' stroke='currentColor' strokeWidth={1 / scale}
                  onPointerDown={(e) => startDrag(e, i + 1, insertShapePoint(points, i))}>
                  <title>Add a corner here (drag to place it)</title>
                </circle>
              )
            })}
            {[...Array(n)].map((_, i) => {
              const [x, y] = at(i)
              return (
                <circle key={`p${i}`} cx={x} cy={y} r={handle} className='text-accent cursor-move' fill='currentColor'
                  stroke='black' strokeWidth={0.75 / scale}
                  onPointerDown={(e) => startDrag(e, i, [...points])}
                  onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); if (n > 3) onChange(removeShapePoint(points, i)) }}>
                  <title>Drag to move (Ctrl: off the pixel grid); right-click to remove</title>
                </circle>
              )
            })}
          </svg>
        </div>
        <div className='flex flex-wrap content-start gap-0.5'>
          {TILE_SHAPE_PRESETS.map(p => (
            <Button key={p.id} variant='ghost' size='icon' className={cn('h-6 w-6 p-0.5')} title={p.label}
              onClick={() => onChange([...p.points])}>
              <PresetGlyph points={p.points} />
            </Button>
          ))}
          <Button variant='ghost' size='icon' className='h-6 w-6 p-0.5' disabled={!image}
            title='From alpha: the outline around the tile’s opaque pixels' onClick={fromAlpha}>
            <AlphaIcon />
          </Button>
        </div>
      </div>
      {issue && <Hint>{issue}</Hint>}
    </div>
  )
}
