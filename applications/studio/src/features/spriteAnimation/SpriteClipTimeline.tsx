import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { isTextEntryEvent } from 'cleo'
import { cn } from '@cleo/app-kit/ui'
import { TimeRuler, fitZoom, startPointerDrag, useTimelineNavigation, zoomStep } from '@cleo/app-kit/timeline'
import {
  frameAtTime, frameStarts, insertFrames, moveFrames, patchFrames, removeFrames,
} from '../../utils/spriteClipEdits'
import { TileThumb, useAtlasSrc } from '../tileset/TileThumb'
import { useSpriteAnim } from './SpriteAnimContext'

// The selected clip's frames along time, each as wide as it stays on screen. Click a frame to see it (the preview
// pauses on it; Ctrl adds, Shift extends), drag it to reorder, drag its right edge to change how long it shows (whole
// frames of the clip's rate; Ctrl for any time). The ruler scrubs. Delete, Ctrl+D, Ctrl+A and the arrows work while
// the strip has focus. The wheel zooms about the pointer; a right-drag, a sideways wheel or Shift + wheel scrolls.

const GUTTER = 8
const RULER_H = 22
/** The smallest time a frame can be given by dragging with Ctrl. */
const FREE_STEP = 0.01

export default function SpriteClipTimeline() {
  const { asset, tileset, clip: clipName, frames: selected, selectFrames, update, preview } = useSpriteAnim()
  const clip = asset?.set.clips.find(c => c.name === clipName) ?? null
  const scrollRef = useRef<HTMLDivElement>(null)
  const headRef = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ w: 600, h: 100 })
  const viewW = view.w
  /** Pixels per second; null fits the clip to the strip. */
  const [zoom, setZoom] = useState<number | null>(null)
  /** Where a dragged frame would land (an index between frames), while dragging. */
  const [dropAt, setDropAt] = useState<number | null>(null)
  const src = useAtlasSrc(tileset?.textureId ?? '')

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setView({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const starts = clip ? frameStarts(clip) : [0]
  const length = starts[starts.length - 1]
  const pps = zoom ?? fitZoom(viewW, Math.max(length, 0.1), GUTTER, 48)
  const xOf = (t: number) => GUTTER + t * pps
  const contentW = Math.max(viewW, xOf(length) + 120)

  // The playhead, moved every frame without a render.
  const live = useRef({ clip, starts, pps })
  live.current = { clip, starts, pps }

  // The wheel zooms about the pointer (the time under it stays under it, once the strip is laid out at the new zoom),
  // a right-drag pans. Several wheel events can come before the render: the time under the pointer is the first one's.
  const zoomAnchor = useRef<{ t: number; x: number } | null>(null)
  useTimelineNavigation(scrollRef, {
    zoom: (deltaY, clientX) => {
      const el = scrollRef.current
      if (!el) return
      const { pps: z } = live.current
      const x = clientX - el.getBoundingClientRect().left
      const next = zoomStep(z, deltaY)
      if (next === z) return
      zoomAnchor.current = { t: zoomAnchor.current?.t ?? (x + el.scrollLeft - GUTTER) / z, x }
      live.current = { ...live.current, pps: next }
      setZoom(next)
    },
    pan: dx => { if (scrollRef.current) scrollRef.current.scrollLeft += dx },
  }, !!asset && !!clip)
  useLayoutEffect(() => {
    const el = scrollRef.current, a = zoomAnchor.current
    zoomAnchor.current = null
    if (el && a) el.scrollLeft = Math.max(0, GUTTER + a.t * pps - a.x)
  }, [pps])
  useEffect(() => {
    let raf = 0
    const tick = () => {
      raf = requestAnimationFrame(tick)
      const el = headRef.current
      const { clip: c, starts: s, pps: z } = live.current
      const p = preview.player
      if (!el) return
      if (!c || p.clip?.name !== c.name || c.frames.length === 0) { el.style.display = 'none'; return }
      const f = Math.max(0, Math.min(p.head.frame, c.frames.length - 1))
      const t = p.head.finished ? s[s.length - 1] : s[f] + Math.min(p.head.time, s[f + 1] - s[f])
      el.style.display = ''
      el.style.transform = `translateX(${GUTTER + t * z}px)`
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [preview.player])

  if (!asset || !clip) {
    return <div className='h-full flex items-center justify-center text-ui-sm text-dim'>Pick a clip on the left.</div>
  }

  /** Show frame `i` in the preview, paused there. */
  const seekFrame = (i: number, at = 0) => {
    const p = preview.player
    if (p.clip?.name !== clip.name) { p.state = null; p.clip = clip }
    p.head.frame = Math.max(0, Math.min(clip.frames.length - 1, i))
    p.head.time = at
    p.head.finished = false
    p.head.direction = 1
    p.head.elapsed = starts[p.head.frame] + at
    preview.setPlaying(false)
  }

  const seekTime = (clientX: number) => {
    const el = scrollRef.current
    if (!el || clip.frames.length === 0) return
    const t = Math.max(0, Math.min(length - 1e-6, (clientX - el.getBoundingClientRect().left + el.scrollLeft - GUTTER) / pps))
    const f = frameAtTime(clip, t)
    seekFrame(f, t - starts[f])
    selectFrames([f])
  }

  const onRulerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    seekTime(e.clientX)
    startPointerDrag(e, { threshold: 0, onMove: (_dx, _dy, ev) => seekTime(ev.clientX) })
  }

  const clickFrame = (i: number, e: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) => {
    if (e.shiftKey && selected.length) {
      const a = selected[selected.length - 1]
      const [lo, hi] = a < i ? [a, i] : [i, a]
      selectFrames([...new Set([...selected, ...Array.from({ length: hi - lo + 1 }, (_, k) => lo + k)])])
    } else if (e.ctrlKey || e.metaKey) {
      selectFrames(selected.includes(i) ? selected.filter(x => x !== i) : [...selected, i])
    } else selectFrames([i])
    seekFrame(i)
  }

  /** The gap between frames nearest `clientX`: 0 before the first, frames.length after the last. */
  const gapAt = (clientX: number) => {
    const el = scrollRef.current!
    const t = (clientX - el.getBoundingClientRect().left + el.scrollLeft - GUTTER) / pps
    let k = 0
    while (k < clip.frames.length && (starts[k] + starts[k + 1]) / 2 < t) k++
    return k
  }

  const onFrameDown = (i: number, e: React.PointerEvent) => {
    if (e.button !== 0) return
    e.stopPropagation()
    ;(e.currentTarget as HTMLElement).closest<HTMLElement>('[data-strip]')?.focus()
    const moving = selected.includes(i) && !e.ctrlKey && !e.shiftKey ? selected : [i]
    const mods = { ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey }
    let to: number | null = null
    startPointerDrag(e, {
      onMove: (_dx, _dy, ev) => { to = gapAt(ev.clientX); setDropAt(to) },
      onEnd: moved => {
        setDropAt(null)
        if (!moved || to === null) { clickFrame(i, mods); return }
        const picked = [...moving].sort((a, b) => a - b)
        const before = to - picked.filter(x => x < to!).length
        update(a => moveFrames(a, clip.name, picked, to!), picked.length > 1 ? 'Move frames' : 'Move frame')
        selectFrames(picked.map((_, k) => before + k))
      },
    })
  }

  const onEdgeDown = (i: number, e: React.PointerEvent) => {
    if (e.button !== 0) return
    e.stopPropagation()
    const step = 1 / Math.max(0.0001, clip.fps)
    const from = starts[i + 1] - starts[i]
    const targets = selected.includes(i) ? selected : [i]
    startPointerDrag(e, {
      threshold: 0,
      onMove: (dx, _dy, ev) => {
        const raw = from + dx / pps
        const d = ev.ctrlKey ? Math.max(FREE_STEP, Math.round(raw / FREE_STEP) * FREE_STEP) : Math.max(1, Math.round(raw / step)) * step
        update(a => patchFrames(a, clip.name, targets, { duration: +d.toFixed(4) }), 'Frame duration', `duration:${clip.name}`)
      },
    })
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (isTextEntryEvent(e.nativeEvent)) return
    const n = clip.frames.length
    const ctrl = e.ctrlKey || e.metaKey
    const last = selected.length ? selected[selected.length - 1] : -1
    if ((e.key === 'Delete' || e.key === 'Backspace') && selected.length) {
      update(a => removeFrames(a, clip.name, selected), selected.length > 1 ? 'Delete frames' : 'Delete frame')
      selectFrames([])
    } else if (ctrl && e.key.toLowerCase() === 'a') {
      selectFrames(clip.frames.map((_, k) => k))
    } else if (ctrl && e.key.toLowerCase() === 'd' && selected.length) {
      // Copies of the selected frames after the last of them, their timing and events with them.
      const picked = [...selected].sort((a, b) => a - b)
      const at = picked[picked.length - 1] + 1
      update(a => {
        let next = insertFrames(a, clip.name, picked.map(k => clip.frames[k].tile), at)
        picked.forEach((k, j) => {
          const { tile: _tile, ...rest } = clip.frames[k]
          if (Object.keys(rest).length) next = patchFrames(next, clip.name, [at + j], rest)
        })
        return next
      }, 'Duplicate frames')
      selectFrames(picked.map((_, j) => at + j))
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      if (n === 0) return
      const d = e.key === 'ArrowLeft' ? -1 : 1
      if (e.altKey && selected.length) {
        // Alt+arrow moves the selected frames one place.
        const picked = [...selected].sort((a, b) => a - b)
        const to = d < 0 ? picked[0] - 1 : picked[picked.length - 1] + 2
        if (to < 0 || to > n) return
        update(a => moveFrames(a, clip.name, picked, to), 'Move frames')
        selectFrames(picked.map(k => k + d))
      } else {
        const i = Math.max(0, Math.min(n - 1, (last < 0 ? (d > 0 ? -1 : n) : last) + d))
        if (e.shiftKey) selectFrames(selected.includes(i) ? selected : [...selected, i])
        else selectFrames([i])
        seekFrame(i)
      }
    } else if (e.key === 'Escape') {
      selectFrames([])
    } else return
    e.preventDefault()
    e.stopPropagation()
  }

  // The frame boxes fill the strip under the ruler; a tile fits in each between its number and its marks.
  const thumb = Math.max(16, view.h - RULER_H - 8 - 24)
  return (
    <div className='h-full flex flex-col min-h-0'>
      <div ref={scrollRef} className='relative flex-1 min-h-0 overflow-x-auto overflow-y-hidden outline-none focus-visible:ring-1 focus-visible:ring-highlight'
        data-strip tabIndex={0} onKeyDown={onKeyDown}
        onPointerDown={e => { if (e.target === e.currentTarget && e.button === 0) selectFrames([]) }}>
        <div className='relative h-full' style={{ width: contentW }}>
          <TimeRuler from={0} to={contentW / pps} pxPerSec={pps} gutter={GUTTER} height={RULER_H} onPointerDown={onRulerDown}
            format={t => `${+t.toFixed(2)}s`} />
          {clip.frames.length === 0 && (
            <div className='absolute left-3 text-ui-sm text-dim' style={{ top: RULER_H + 18 }}>No frames: pick tiles above and add them.</div>
          )}
          {clip.frames.map((f, i) => {
            const x = xOf(starts[i]), w = Math.max(6, (starts[i + 1] - starts[i]) * pps)
            const on = selected.includes(i)
            const timed = typeof f.duration === 'number'
            return (
              <div key={i}
                className={cn('absolute rounded-sm border bg-control overflow-hidden cursor-grab select-none',
                  on ? 'border-selected bg-primary/20' : 'border-control-hover hover:border-fg/40')}
                style={{ left: x + 1, width: w - 2, top: RULER_H + 4, bottom: 4 }}
                title={`Frame ${i + 1}: tile ${f.tile}, ${((starts[i + 1] - starts[i]) * 1000).toFixed(0)} ms${timed ? ' (its own time)' : ''}`
                  + (f.events?.length ? ` · events: ${f.events.join(', ')}` : '') + (f.hitboxes?.length ? ` · hitboxes: ${f.hitboxes.map(h => h.area).join(', ')}` : '')}
                onPointerDown={e => onFrameDown(i, e)}>
                <span className='absolute left-0.5 top-0 text-ui-2xs tabular-nums text-dim'>{i + 1}</span>
                {timed && <span className='absolute right-2 top-0 text-ui-2xs tabular-nums text-warning'>{Math.round(f.duration! * 1000)}</span>}
                {tileset && w > 14 && (
                  <div className='absolute inset-x-0 top-3 bottom-3 flex items-center justify-center pointer-events-none'>
                    <TileThumb asset={tileset} index={f.tile} src={src} size={Math.min(thumb, w - 6)} />
                  </div>
                )}
                <div className='absolute left-0.5 bottom-0.5 flex gap-0.5 pointer-events-none'>
                  {!!f.events?.length && <span className='h-1.5 w-1.5 rounded-full bg-warning' />}
                  {!!f.hitboxes?.length && <span className='h-1.5 w-1.5 rounded-[1px] bg-danger' />}
                  {!!f.pivot && <span className='h-1.5 w-1.5 rounded-full border border-fg/70' />}
                </div>
                {/* The right edge: how long the frame stays. */}
                <div className='absolute right-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-highlight/40'
                  title='Drag: how long this frame shows, in frames of the clip (Ctrl: any time)'
                  onPointerDown={e => onEdgeDown(i, e)} />
              </div>
            )
          })}
          {dropAt !== null && (
            <div className='absolute w-0.5 bg-highlight pointer-events-none' style={{ left: xOf(starts[dropAt]) - 1, top: RULER_H, bottom: 0 }} />
          )}
          <div ref={headRef} className='absolute top-0 bottom-0 w-px bg-highlight pointer-events-none' style={{ left: 0 }} />
        </div>
      </div>
    </div>
  )
}
