import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { SoundSlice } from 'cleo'
import { Button, SnapIcon, TextInput, cn, useContextMenu } from '@cleo/app-kit/ui'
import { WaveformView, formatSeconds } from '@cleo/app-kit/audio'
import {
  RegionLane, TimeRuler, TransportBar, WAVE_MAX_PX_PER_SEC, WAVE_MIN_PX_PER_SEC, clampZoom, formatTimeMs, isAdditive,
  pressSelection, rangeBetween, regionEdges, snapTime, startPointerDrag, useTimelineNavigation, zoomStep, type LaneRegion,
  type RegionPart,
} from '@cleo/app-kit/timeline'
import { useSound } from './SoundContext'
import { nextSliceName } from './sliceDetect'

// The sound tab's main area: a timeline of the one file. An overview with the window being looked at, a ruler, the
// waveform (zoomable down to single samples) with the loop region, the fades and the selection drawn on it, a lane
// for the loop region and one for the slices, and the transport.
//
// Click to put the cursor (where play starts), drag to select; Space plays and pauses, Enter goes back to the start,
// S makes a slice of the selection, L makes it the loop region, Delete removes the chosen slices, F fits the file,
// Home and End move the cursor, Esc clears the selection. The wheel zooms about the pointer; a right-drag, a sideways
// wheel or Shift + wheel scrolls. Ctrl + click on a slice adds it to the chosen ones (or takes it out), and dragging
// one of them moves them all.

const ZoomGlyph = ({ out }: { out?: boolean }) => (
  <svg viewBox='0 0 24 24' className='h-3.5 w-3.5' fill='none' stroke='currentColor' strokeWidth='2' strokeLinecap='round' aria-hidden>
    <circle cx='10.5' cy='10.5' r='6' /><path d='M15 15l5 5' /><path d={out ? 'M7.5 10.5h6' : 'M7.5 10.5h6M10.5 7.5v6'} />
  </svg>
)
const FitGlyph = () => (
  <svg viewBox='0 0 24 24' className='h-3.5 w-3.5' fill='none' stroke='currentColor' strokeWidth='2' strokeLinecap='round' strokeLinejoin='round' aria-hidden>
    <path d='M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4' />
  </svg>
)
const SaveGlyph = () => (
  <svg viewBox='0 0 24 24' className='h-3.5 w-3.5' fill='none' stroke='currentColor' strokeWidth='2' strokeLinejoin='round' aria-hidden>
    <path d='M5 4h11l3 3v13H5z' /><path d='M8 4v5h7V4M8 20v-6h8v6' />
  </svg>
)

const chip = 'rounded bg-surface px-1.5 py-0.5 text-ui-xs tabular-nums text-muted'

export default function SoundTabView() {
  const {
    asset, source, peaks, rename, save, dirty, patch, duration, playing, play, stop, pause, playSlice, chosenSlices,
    chooseSlice, chooseSlices, cursor, setCursor, selection, setSelection, readPosition,
  } = useSound()
  const menu = useContextMenu('Slice')
  const areaRef = useRef<HTMLDivElement>(null)
  /** The ruler, the waveform and the lanes: where the wheel zooms and a right-drag pans. */
  const timelineRef = useRef<HTMLDivElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const playheadRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [waveHeight, setWaveHeight] = useState(160)
  const [pxPerSec, setPxPerSec] = useState(0)
  const [viewStart, setViewStart] = useState(0)
  const [snap, setSnap] = useState(true)
  const [hover, setHover] = useState<number | null>(null)

  useEffect(() => {
    const el = areaRef.current
    if (!el) return
    const observer = new ResizeObserver(() => { setWidth(el.clientWidth); setWaveHeight(el.clientHeight) })
    observer.observe(el)
    setWidth(el.clientWidth)
    setWaveHeight(el.clientHeight)
    return () => observer.disconnect()
  }, [asset?.id])

  const fitPx = width > 0 && duration > 0 ? width / duration : 100
  const minPx = Math.min(WAVE_MIN_PX_PER_SEC * 10, fitPx)
  const px = pxPerSec > 0 ? pxPerSec : fitPx
  const visible = width / px
  const maxStart = Math.max(0, duration - visible)
  const start = Math.min(Math.max(0, viewStart), maxStart)
  const gutter = -start * px
  // A new sample opens fitted.
  useEffect(() => { setPxPerSec(0); setViewStart(0) }, [asset?.id])

  const timeAt = useCallback((clientX: number) => {
    const rect = areaRef.current?.getBoundingClientRect()
    return Math.min(duration, Math.max(0, start + (clientX - (rect?.left ?? 0)) / px))
  }, [duration, start, px])

  const settings = asset?.settings
  const slices = useMemo(() => settings?.slices ?? [], [settings?.slices])
  const loopRegion = settings?.loop ? { start: settings.loopStart, end: settings.loopEnd > settings.loopStart ? settings.loopEnd : duration } : null

  const snapTargets = useMemo(() => [
    0, duration, cursor, ...regionEdges(slices), ...(loopRegion ? [loopRegion.start, loopRegion.end] : []),
  ], [duration, cursor, slices, loopRegion?.start, loopRegion?.end])
  const snapT = useCallback((t: number, except: number[] = []) => (snap
    ? snapTime(t, snapTargets.filter(x => !except.includes(x)), px, 6) : t), [snap, snapTargets, px])

  // The view as last set, ahead of the render it brings: a wheel or a drag sends several events a frame, and each must
  // go on from where the one before left the view.
  const view = useRef({ px, start })
  view.current = { px, start }

  const zoomAround = useCallback((factorDeltaY: number, anchorT: number) => {
    const { px: p, start: s } = view.current
    const next = clampZoom(zoomStep(p, factorDeltaY, 1.25, minPx, WAVE_MAX_PX_PER_SEC), minPx, WAVE_MAX_PX_PER_SEC)
    const nextStart = anchorT - (anchorT - s) * p / next
    view.current = { px: next, start: nextStart }
    setPxPerSec(next)
    setViewStart(nextStart)
  }, [minPx])

  const fit = useCallback(() => { setPxPerSec(0); setViewStart(0) }, [])

  useTimelineNavigation(timelineRef, {
    zoom: (deltaY, clientX) => {
      const rect = areaRef.current?.getBoundingClientRect()
      const { px: p, start: s } = view.current
      zoomAround(deltaY, Math.min(duration, Math.max(0, s + (clientX - (rect?.left ?? 0)) / p)))
    },
    pan: dx => {
      const { px: p, start: s } = view.current
      const next = Math.min(Math.max(0, s + dx / p), Math.max(0, duration - width / p))
      view.current = { px: p, start: next }
      setViewStart(next)
    },
  }, !!asset && !(asset.source.kind === 'audio' && !source))

  // The playhead, every frame, from the voice itself.
  useEffect(() => {
    let raf = 0
    const tick = () => {
      const el = playheadRef.current
      const t = readPosition()
      if (el) {
        el.style.display = t === null ? 'none' : ''
        if (t !== null) el.style.transform = `translateX(${((t - start) * px).toFixed(1)}px)`
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [readPosition, start, px])

  // ---- Editing -----------------------------------------------------------------------------------------

  const writeSlices = useCallback((next: SoundSlice[], label: string, coalesce = false) =>
    patch({ slices: next.length ? next : undefined }, { label, coalesce }), [patch])

  const sliceFromSelection = useCallback(() => {
    if (!settings) return
    const range = selection ?? { start: cursor, end: Math.min(duration, cursor + 0.5) }
    if (range.end - range.start < 0.001) return
    const name = nextSliceName(slices, 'Slice')
    writeSlices([...slices, { name, start: round(range.start), end: round(range.end) }].sort((a, b) => a.start - b.start), 'Add slice')
    chooseSlice(name)
  }, [settings, selection, cursor, duration, slices, writeSlices, chooseSlice])

  // A press on a slice: Ctrl + press adds it to the chosen slices (or takes it out), a press on a chosen one keeps them
  // all, to drag together. What the drag moves, and from where, is kept here: the lane's handlers are the ones of the
  // render before the press.
  const dragged = useRef<{ names: readonly string[]; from: readonly SoundSlice[] }>({ names: [], from: [] })
  const pressSlice = (name: string | null, e: React.PointerEvent) => {
    if (!name) { if (!isAdditive(e)) chooseSlices([]); return }
    const names = pressSelection(chosenSlices, name, isAdditive(e))
    dragged.current = { names, from: slices }
    chooseSlices(names)
  }
  /** A slice dragged: moved alone or resized, or (a moved one of several chosen) all of them by the same time. */
  const dragSlice = (name: string, range: { start: number; end: number }, final: boolean, part: RegionPart) => {
    const { names, from } = dragged.current
    const was = from.find(s => s.name === name)
    if (part !== 'move' || names.length < 2 || !names.includes(name) || !was) {
      writeSlices(slices.map(s => (s.name === name ? { ...s, start: round(range.start), end: round(range.end) } : s)), 'Move slice', !final)
      return
    }
    // Kept inside the file, every one of them.
    const moving = from.filter(s => names.includes(s.name))
    const dt = Math.min(Math.max(range.start - was.start, -Math.min(...moving.map(s => s.start))), duration - Math.max(...moving.map(s => s.end)))
    writeSlices(from.map(s => (names.includes(s.name) ? { ...s, start: round(s.start + dt), end: round(s.end + dt) } : s)), 'Move slices', !final)
  }

  const loopFromRange = useCallback((range: { start: number; end: number } | null) => {
    if (!range || range.end - range.start < 0.001) return
    patch({ loop: true, loopStart: round(range.start), loopEnd: round(range.end) }, { label: 'Loop region' })
  }, [patch])

  const deleteSlices = useCallback((names: readonly string[]) => {
    if (!names.length) return
    writeSlices(slices.filter(s => !names.includes(s.name)), names.length > 1 ? 'Delete slices' : 'Delete slice')
    chooseSlices([])
  }, [slices, writeSlices, chooseSlices])

  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, textarea, select')) return
    const key = e.key
    if (key === ' ') { e.preventDefault(); if (playing) pause(); else play() }
    else if (key === 'Enter') { e.preventDefault(); stop(); setCursor(0) }
    else if (key === 's' || key === 'S') { e.preventDefault(); sliceFromSelection() }
    else if (key === 'l' || key === 'L') { e.preventDefault(); loopFromRange(selection) }
    else if (key === 'Delete' || key === 'Backspace') { e.preventDefault(); deleteSlices(chosenSlices) }
    else if (key === 'f' || key === 'F') { e.preventDefault(); fit() }
    else if (key === 'Home') { e.preventDefault(); setCursor(0); setViewStart(0) }
    else if (key === 'End') { e.preventDefault(); setCursor(duration); setViewStart(duration) }
    else if (key === 'Escape') setSelection(null)
  }

  // A press on the waveform: click puts the cursor (and plays on from there if playing), drag selects.
  const onWavePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    rootRef.current?.focus()
    const t0 = snapT(timeAt(e.clientX))
    const anchor = e.shiftKey && selection ? (Math.abs(t0 - selection.start) < Math.abs(t0 - selection.end) ? selection.end : selection.start) : t0
    startPointerDrag(e, {
      onMove: (dx) => setSelection(rangeBetween(anchor, snapT(timeAt(e.clientX + dx)))),
      onEnd: moved => {
        if (moved) return
        setSelection(null)
        setCursor(t0)
        if (playing) setTimeout(play, 0)
      },
    })
  }

  // A fade handle dragged: the fade's length follows the pointer.
  const dragFade = (which: 'in' | 'out') => (e: React.PointerEvent) => {
    // The left button: a right-drag pans the timeline.
    if (!settings || e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    const base = which === 'in' ? settings.fadeIn : settings.fadeOut
    startPointerDrag(e, {
      threshold: 0,
      onMove: dx => {
        const v = Math.max(0, Math.min(Math.min(10, duration), base + (which === 'in' ? dx : -dx) / px))
        patch(which === 'in' ? { fadeIn: round(v) } : { fadeOut: round(v) }, { label: which === 'in' ? 'Fade in' : 'Fade out', coalesce: true })
      },
    })
  }

  if (!asset || !settings) return null
  const missing = asset.source.kind === 'audio' && !source
  const xOf = (t: number) => (t - start) * px
  const sliceRegions: LaneRegion[] = slices.map((s, i) => ({
    id: s.name, start: s.start, end: s.end, label: s.name, selected: chosenSlices.includes(s.name),
    color: i % 2 ? 'rgb(var(--primary))' : 'rgb(var(--accent))',
  }))
  const loopRegions: LaneRegion[] = loopRegion ? [{ id: 'loop', start: loopRegion.start, end: loopRegion.end, label: 'Loop', color: 'rgb(var(--highlight))' }] : []
  const lanes = { pxPerSec: px, gutter, limits: { min: 0, max: duration, minLength: 0.005, snap: (t: number) => snapT(t) } }

  return (
    <div ref={rootRef} tabIndex={0} onKeyDown={onKeyDown}
      className='absolute inset-0 flex flex-col bg-surface-sunken text-fg outline-none'>
      {/* Toolbar */}
      <div className='flex h-[30px] shrink-0 items-center gap-1.5 border-b border-border bg-surface-raised px-2'>
        <TextInput className='w-44' value={asset.name} onChange={rename} title='Sound name' />
        <span className={chip} title='Length'>{formatSeconds(duration)}</span>
        {peaks && <span className={chip} title='Sample rate'>{(peaks.sampleRate / 1000).toFixed(peaks.sampleRate % 1000 ? 1 : 0)} kHz</span>}
        {peaks && <span className={chip} title='Channels'>{peaks.channels === 1 ? 'mono' : peaks.channels === 2 ? 'stereo' : `${peaks.channels} ch`}</span>}
        {source?.mime && <span className={chip} title='Format'>{source.mime.replace('audio/', '')}</span>}
        {selection && <span className={cn(chip, 'text-highlight')} title='Selection length'>{formatSeconds(selection.end - selection.start)}</span>}
        <div className='flex-1' />
        <Button size='icon' variant='ghost' active={snap} aria-pressed={snap} title={snap ? 'Snapping to edges, the cursor and the loop points' : 'Snap to edges, the cursor and the loop points'}
          onClick={() => setSnap(v => !v)}><span className='block h-3.5 w-3.5'><SnapIcon /></span></Button>
        <Button size='icon' variant='ghost' title='Zoom out (or the wheel)' onClick={() => zoomAround(1, start + visible / 2)}><ZoomGlyph out /></Button>
        <Button size='icon' variant='ghost' title='Zoom in (or the wheel)' onClick={() => zoomAround(-1, start + visible / 2)}><ZoomGlyph /></Button>
        <Button size='icon' variant='ghost' title='Fit the whole file (F)' onClick={fit}><FitGlyph /></Button>
        <Button size='icon' variant='ghost' title={dirty ? 'Save this sound (Ctrl+S)' : 'Saved'} disabled={!dirty} onClick={save}
          className='relative'><SaveGlyph />{dirty && <span className='absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-warning' />}</Button>
      </div>

      {missing ? (
        <div className='flex flex-1 items-center justify-center p-4 text-center text-ui text-muted'>
          The audio file this sample reads is missing. Its settings are intact: replace the file in Properties.
        </div>
      ) : (
        <>
          {/* Overview: the whole file, and the window being looked at. */}
          <Overview peaks={peaks} duration={duration} start={start} visible={visible} onScroll={setViewStart} />

          <div ref={timelineRef} className='flex min-h-0 flex-1 flex-col'>
          <div className='relative h-[22px] shrink-0 overflow-hidden'
            onPointerDown={e => { if (e.button !== 0) return; setCursor(snapT(timeAt(e.clientX))); setSelection(null) }}>
            <TimeRuler from={start} to={start + visible} pxPerSec={px} gutter={gutter} grid={{ mode: 'seconds', fine: true }} />
          </div>

          <div ref={areaRef} className='relative min-h-0 flex-1 cursor-text overflow-hidden'
            onPointerDown={onWavePointerDown}
            onPointerMove={e => setHover(timeAt(e.clientX))} onPointerLeave={() => setHover(null)}>
            <WaveformView pyramid={peaks?.pyramid ?? null} channels={peaks?.data} viewStart={start} pxPerSec={px}
              height={waveHeight} colorToken='--highlight' />
            {/* Outside the loop region is dimmed: what plays is the normal state. */}
            {loopRegion && <>
              <div className='pointer-events-none absolute inset-y-0 bg-scrim/30' style={{ left: 0, width: Math.max(0, xOf(loopRegion.start)) }} />
              <div className='pointer-events-none absolute inset-y-0 right-0 bg-scrim/30' style={{ left: Math.max(0, xOf(loopRegion.end)) }} />
            </>}
            {selection && (
              <div className='pointer-events-none absolute inset-y-0 border-x border-highlight/70 bg-highlight/15'
                style={{ left: xOf(selection.start), width: Math.max(1, (selection.end - selection.start) * px) }} />
            )}
            <FadeShapes fadeIn={settings.fadeIn} fadeOut={settings.fadeOut} duration={duration} xOf={xOf} height={waveHeight}
              onDrag={dragFade} />
            {hover !== null && (
              <div className='pointer-events-none absolute inset-y-0 w-px bg-fg/25' style={{ left: xOf(hover) }}>
                <span className='absolute left-1 top-1 whitespace-nowrap rounded bg-surface px-1 text-ui-2xs tabular-nums text-muted'>{formatTimeMs(hover)}</span>
              </div>
            )}
            <div className='pointer-events-none absolute inset-y-0 w-px bg-warning' style={{ left: xOf(cursor) }} title='Cursor' />
            <div ref={playheadRef} className='pointer-events-none absolute inset-y-0 left-0 w-px bg-fg' style={{ display: 'none' }} />
            {!peaks && (
              <div className='pointer-events-none absolute inset-0 flex items-center justify-center text-ui text-muted'>
                {duration > 0 ? 'Waveform unavailable for this format' : 'Decoding…'}
              </div>
            )}
          </div>

          <div className='relative shrink-0 overflow-hidden bg-surface' title='Loop region: drag across the lane to make one, drag it or its edges to move it'>
            <RegionLane regions={loopRegions} height={20} {...lanes}
              onChange={(_id, range, final) => patch({ loopStart: round(range.start), loopEnd: round(range.end) }, { label: 'Loop region', coalesce: !final })}
              onCreate={range => loopFromRange(range)}
              onContextMenu={(_id, e) => menu.open(e, [{ kind: 'item', label: 'Turn the loop off', onSelect: () => patch({ loop: false }, { label: 'Loop off' }) }])}
              regionTitle={() => 'The loop region'} />
            {loopRegions.length === 0 && <LaneLabel text='Loop' />}
          </div>
          <div className='relative shrink-0 overflow-hidden bg-surface'>
            <RegionLane regions={sliceRegions} height={22} {...lanes}
              onSelect={pressSlice}
              onRegionClick={(id, e) => { if (!isAdditive(e)) chooseSlices([id]) }}
              onChange={dragSlice}
              onCreate={range => {
                const name = nextSliceName(slices, 'Slice')
                writeSlices([...slices, { name, start: round(range.start), end: round(range.end) }].sort((a, b) => a.start - b.start), 'Add slice')
                chooseSlice(name)
              }}
              onRename={(id, label) => {
                if (slices.some(s => s.name === label)) return
                writeSlices(slices.map(s => (s.name === id ? { ...s, name: label } : s)), 'Rename slice')
                if (chosenSlices.includes(id)) chooseSlices(chosenSlices.map(n => (n === id ? label : n)))
              }}
              onContextMenu={(id, e) => {
                // Delete takes the chosen slices when the one right-clicked is among them.
                const these = chosenSlices.includes(id) ? chosenSlices : [id]
                menu.open(e, [
                  { kind: 'item', label: 'Play', onSelect: () => playSlice(id) },
                  { kind: 'item', label: 'Use as the loop region', onSelect: () => loopFromRange(slices.find(s => s.name === id) ?? null) },
                  { kind: 'separator' },
                  { kind: 'item', label: these.length > 1 ? `Delete (${these.length})` : 'Delete', danger: true, onSelect: () => deleteSlices(these) },
                ])
              }}
              regionTitle={r => `${r.label}: ${formatSeconds(r.end - r.start)}. Drag to move, edges to resize, double-click to rename, Ctrl + click to choose several.`} />
            {sliceRegions.length === 0 && <LaneLabel text='Slices' />}
          </div>
          </div>
        </>
      )}

      <div className='flex h-[30px] shrink-0 items-center border-t border-border px-2'>
        <TransportBar mode='seconds' playing={playing} duration={duration}
          onToggle={() => (playing ? pause() : play())}
          onToStart={() => { stop(); setCursor(0); setViewStart(0) }}
          onToEnd={() => { stop(); setCursor(duration); setViewStart(duration) }}
          onStep={steps => setCursor(Math.min(duration, Math.max(0, cursor + steps * Math.max(0.001, 8 / px))))}
          onStop={() => { stop(); setCursor(0) }}
          loop={settings.loop} onLoop={on => patch({ loop: on }, { label: on ? 'Loop on' : 'Loop off' })}
          clock={() => readPosition() ?? cursor}
          keys={{ toggle: 'Space', toStart: 'Home', toEnd: 'End' }} />
      </div>
      {menu.element}
    </div>
  )
}

/** An empty lane's name, faint, so it can be found. */
const LaneLabel = ({ text }: { text: string }) => (
  <span className='pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-ui-2xs text-dim'>{text}</span>
)

/** The whole file small, with a box over the part the timeline shows; drag the box (or click) to move there. */
function Overview({ peaks, duration, start, visible, onScroll }: {
  peaks: ReturnType<typeof useSound>['peaks']; duration: number; start: number; visible: number; onScroll: (t: number) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const observer = new ResizeObserver(() => setWidth(el.clientWidth))
    observer.observe(el)
    setWidth(el.clientWidth)
    return () => observer.disconnect()
  }, [])
  const px = width > 0 && duration > 0 ? width / duration : 1
  const onPointerDown = (e: React.PointerEvent) => {
    const rect = ref.current?.getBoundingClientRect()
    if (!rect) return
    const at = (x: number) => (x - rect.left) / px - visible / 2
    onScroll(at(e.clientX))
    startPointerDrag(e, { threshold: 0, onMove: dx => onScroll(at(e.clientX + dx)) })
  }
  return (
    <div ref={ref} className='relative h-7 shrink-0 cursor-pointer border-b border-border bg-surface' onPointerDown={onPointerDown}
      title='The whole file: click or drag to move the view'>
      <WaveformView pyramid={peaks?.pyramid ?? null} viewStart={0} pxPerSec={px} height={28} colorToken='--text-dim' />
      {visible < duration && (
        <div className='pointer-events-none absolute inset-y-0 rounded-sm border border-highlight bg-highlight/10'
          style={{ left: start * px, width: Math.max(4, visible * px) }} />
      )}
    </div>
  )
}

/** The fades as shaded ramps at each end of the waveform, each with a handle that drags its length. */
function FadeShapes({ fadeIn, fadeOut, duration, xOf, height, onDrag }: {
  fadeIn: number; fadeOut: number; duration: number; xOf: (t: number) => number; height: number
  onDrag: (which: 'in' | 'out') => (e: React.PointerEvent) => void
}) {
  const x0 = xOf(0), xIn = xOf(Math.min(fadeIn, duration)), xEnd = xOf(duration), xOut = xOf(Math.max(0, duration - fadeOut))
  const handle = 'absolute top-0 h-3 w-3 -translate-x-1/2 cursor-ew-resize rounded-sm border border-highlight bg-surface hover:bg-highlight'
  return (
    <>
      <svg className='pointer-events-none absolute inset-0 h-full w-full overflow-visible'>
        {fadeIn > 0 && <path d={`M${x0},0 L${xIn},0 Q${x0 + (xIn - x0) * 0.35},${height * 0.6} ${x0},${height} Z`} style={{ fill: 'rgb(var(--scrim) / 0.35)' }} />}
        {fadeIn > 0 && <path d={`M${x0},${height} Q${x0 + (xIn - x0) * 0.35},${height * 0.6} ${xIn},0`} fill='none' strokeWidth={1.2} style={{ stroke: 'rgb(var(--highlight))' }} />}
        {fadeOut > 0 && <path d={`M${xEnd},0 L${xOut},0 Q${xEnd - (xEnd - xOut) * 0.35},${height * 0.6} ${xEnd},${height} Z`} style={{ fill: 'rgb(var(--scrim) / 0.35)' }} />}
        {fadeOut > 0 && <path d={`M${xOut},0 Q${xEnd - (xEnd - xOut) * 0.35},${height * 0.6} ${xEnd},${height}`} fill='none' strokeWidth={1.2} style={{ stroke: 'rgb(var(--highlight))' }} />}
      </svg>
      <div className={handle} style={{ left: Math.max(xIn, x0 + 6) }} title={`Fade in: ${formatSeconds(fadeIn)}. Drag to change.`} onPointerDown={onDrag('in')} />
      <div className={handle} style={{ left: Math.min(xOut, xEnd - 6) }} title={`Fade out: ${formatSeconds(fadeOut)}. Drag to change.`} onPointerDown={onDrag('out')} />
    </>
  )
}

const round = (v: number) => Math.round(v * 1000) / 1000
