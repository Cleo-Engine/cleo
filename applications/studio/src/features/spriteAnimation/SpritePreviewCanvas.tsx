import { useEffect, useRef, useState } from 'react'
import { cn } from '@cleo/app-kit/ui'
import { token } from '@cleo/app-kit/utils/cssTokens'
import { stepSpritePreview } from '../../utils/spriteAnimPreview'
import { tileRect } from '../../utils/tilesets'
import { useAtlasImage } from '../tileset/TileThumb'
import { useSpriteAnim } from './SpriteAnimContext'

// The preview: the frame on screen drawn at a whole-number zoom on a checkerboard, stepped every animation frame
// while playing. Onion skin shows the frames either side faintly; the pivot is a cross where the sprite stands; a
// frame's hitboxes are drawn at their place from it. With `pickPivot`, a click there sets the pivot.

export interface SpritePreviewCanvasProps {
  onion?: boolean
  showHitboxes?: boolean
  /** While set, a click on the picture sets the pivot (art pixels, snapped), through this. */
  pickPivot?: ((pivot: [number, number]) => void) | null
  className?: string
}

/** The pivot `[0..1, 0..1]` (from the bottom-left) a sprite of this clip shows at `frame`. */
function pivotOf(clip: { pivot?: [number, number]; frames: { pivot?: [number, number] }[] } | null, frame: number): [number, number] {
  return clip?.frames[frame]?.pivot ?? clip?.pivot ?? [0.5, 0.5]
}

export default function SpritePreviewCanvas({ onion = false, showHitboxes = true, pickPivot, className }: SpritePreviewCanvasProps) {
  const { asset, tileset, preview } = useSpriteAnim()
  const image = useAtlasImage(tileset?.textureId ?? '')
  const boxRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [events, setEvents] = useState<{ key: number; text: string }[]>([])
  /** A whole zoom set with the wheel, or null to fit the frame. */
  const [zoom, setZoom] = useState<number | null>(null)
  const live = useRef({ asset, tileset, image, onion, showHitboxes, playing: preview.playing, player: preview.player, size, zoom })
  live.current = { asset, tileset, image, onion, showHitboxes, playing: preview.playing, player: preview.player, size, zoom }
  /** Where the last drawn frame sat on the canvas, for a pivot click. */
  const placedRef = useRef<{ x: number; y: number; w: number; h: number; z: number } | null>(null)
  /** The fitted zoom, in CSS pixels per art pixel, where the wheel starts from. */
  const fitRef = useRef(1)

  useEffect(() => {
    const el = boxRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    let raf = 0
    let last = performance.now()
    let eventKey = 0
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw)
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now
      const { asset: a, tileset: ts, image: img, player, playing, size: s } = live.current
      const canvas = canvasRef.current
      if (!canvas || !a) return
      if (playing) stepSpritePreview(player, a.set, dt, player.state !== null)
      if (player.fired.length) {
        const fresh = player.fired.splice(0).map(f => ({ key: ++eventKey, text: f.event }))
        setEvents(prev => [...prev, ...fresh].slice(-4))
      }
      const dpr = window.devicePixelRatio || 1
      const W = Math.max(1, Math.round(s.w * dpr)), H = Math.max(1, Math.round(s.h * dpr))
      if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H }
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, W, H)
      const clip = player.clip
      if (!ts || !img || !clip || clip.frames.length === 0) { placedRef.current = null; return }
      const frame = Math.max(0, Math.min(player.head.frame, clip.frames.length - 1))
      const r = tileRect(ts, clip.frames[frame].tile)
      // The wheel's zoom, else the largest whole zoom that fits the tile with room around it; at least 1.
      const fit = Math.max(1, Math.floor(Math.min((W * 0.9) / r.w, (H * 0.9) / r.h)))
      const z = live.current.zoom !== null ? Math.max(1, Math.round(live.current.zoom * dpr)) : fit
      fitRef.current = Math.max(1, Math.round(fit / dpr))
      const dw = r.w * z, dh = r.h * z
      const dx = Math.round((W - dw) / 2), dy = Math.round((H - dh) / 2)
      placedRef.current = { x: dx / dpr, y: dy / dpr, w: dw / dpr, h: dh / dpr, z: z / dpr }
      ctx.imageSmoothingEnabled = false
      const blit = (index: number, alpha: number) => {
        const t = tileRect(ts, index)
        ctx.globalAlpha = alpha
        // Each frame stands on the same pivot, so a frame of another size sits where the sprite would show it.
        const [px, py] = pivotOf(clip, frame)
        const ox = dx + px * dw, oy = dy + (1 - py) * dh
        ctx.drawImage(img, t.x, t.y, t.w, t.h, Math.round(ox - px * t.w * z), Math.round(oy - (1 - py) * t.h * z), t.w * z, t.h * z)
      }
      if (live.current.onion && clip.frames.length > 1) {
        const n = clip.frames.length
        blit(clip.frames[(frame - 1 + n) % n].tile, 0.22)
        blit(clip.frames[(frame + 1) % n].tile, 0.12)
      }
      blit(clip.frames[frame].tile, 1)
      ctx.globalAlpha = 1
      // The pivot.
      const [px, py] = pivotOf(clip, frame)
      const cx = Math.round(dx + px * dw) + 0.5, cy = Math.round(dy + (1 - py) * dh) + 0.5
      ctx.strokeStyle = token('--warning', 0.9)
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(cx - 6 * dpr, cy); ctx.lineTo(cx + 6 * dpr, cy)
      ctx.moveTo(cx, cy - 6 * dpr); ctx.lineTo(cx, cy + 6 * dpr)
      ctx.stroke()
      // The frame's hitboxes: world units from the character, at the tileset's pixels per unit (one tile tall without).
      if (live.current.showHitboxes) {
        const ppu = ts.pixelsPerUnit && ts.pixelsPerUnit > 0 ? ts.pixelsPerUnit : r.h
        ctx.strokeStyle = token('--danger', 0.95)
        ctx.fillStyle = token('--danger', 0.18)
        for (const h of clip.frames[frame].hitboxes ?? []) {
          if (!h.rect) continue
          const [hx, hy, hw, hh] = h.rect
          const x = cx + (hx - hw / 2) * ppu * z, y = cy - (hy + hh / 2) * ppu * z
          ctx.fillRect(x, y, hw * ppu * z, hh * ppu * z)
          ctx.strokeRect(x, y, hw * ppu * z, hh * ppu * z)
        }
      }
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [])

  // Each event shows for a moment, newest last.
  useEffect(() => {
    if (events.length === 0) return
    const id = window.setTimeout(() => setEvents(prev => prev.slice(1)), 900)
    return () => window.clearTimeout(id)
  }, [events])

  const onPointerDown = (e: React.PointerEvent) => {
    const placed = placedRef.current
    if (!pickPivot || !placed || e.button !== 0) return
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const artW = placed.w / placed.z, artH = placed.h / placed.z
    const ax = Math.round(((e.clientX - rect.left - placed.x) / placed.w) * artW)
    const ay = Math.round(((e.clientY - rect.top - placed.y) / placed.h) * artH)
    pickPivot([Math.min(1, Math.max(0, ax / artW)), Math.min(1, Math.max(0, 1 - ay / artH))])
  }

  return (
    <div ref={boxRef} className={cn('relative overflow-hidden cleo-texture-checker', className)}
      style={{ cursor: pickPivot ? 'crosshair' : undefined }} onPointerDown={onPointerDown}
      onWheel={e => setZoom(z => Math.max(1, Math.min(32, (z ?? fitRef.current) + (e.deltaY < 0 ? 1 : -1))))}
      onDoubleClick={() => setZoom(null)}
      title='Wheel: zoom in whole steps · double-click: fit'>
      <canvas ref={canvasRef} className='absolute inset-0 w-full h-full' style={{ imageRendering: 'pixelated' }} />
      {!tileset && (
        <div className='absolute inset-0 flex items-center justify-center p-4 text-center text-ui text-muted'>
          Pick the tileset the frames come from.
        </div>
      )}
      {tileset && asset && !(preview.player.clip?.frames.length) && (
        <div className='absolute inset-0 flex items-center justify-center p-4 text-center text-ui text-muted pointer-events-none'>
          No frames yet: pick tiles on the right and add them.
        </div>
      )}
      {zoom !== null && <span className='absolute right-2 top-2 rounded px-1 text-ui-2xs tabular-nums text-dim bg-surface-raised/80 pointer-events-none'>{zoom}x</span>}
      <div className='absolute left-2 bottom-2 flex flex-col items-start gap-0.5 pointer-events-none'>
        {events.map(e => (
          <span key={e.key} className='rounded px-1.5 py-0.5 text-ui-xs bg-surface-raised/90 border border-control text-warning'>{e.text}</span>
        ))}
      </div>
    </div>
  )
}
