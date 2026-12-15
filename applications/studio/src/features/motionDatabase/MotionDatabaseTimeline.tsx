import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  CameraNode, entrySpans, humanoidSlotsOfSkeleton, mirrorClip, motionSettings,
  type AnimatedModel, type Animation, type MotionDatabaseEntry, type ModelNode, type Node,
} from 'cleo'
import { Button, cn, useContextMenu } from '@cleo/app-kit/ui'
import {
  MarkerLane, RegionLane, TimeRuler, TransportBar, clampZoom, startPointerDrag, zoomStep,
  type LaneMarker, type LaneRegion,
} from '@cleo/app-kit/timeline'
import { useCleoEngine } from '../EngineContext'
import { firstSkinnedModelNode } from '../../utils/animationFields'
import { useTransportKeys } from '../animation/transportKeys'
import { FrameCharacterIcon } from '../animation/groupIcons'
import { rememberPreviewHome, returnPreviewHome } from '../clip/previewHome'
import { framePreviewCamera, previewBounds } from '../demoScene/createAnimationEditorScene'
import { useMotionDatabaseSession } from './MotionDatabaseContext'
import { addSpan, moveSpan, removeSpan, snapToFrame, spansLength, type Span, type SpanLane } from './spans'
import { FitSpanIcon, MirrorIcon, ZoomIcon } from './motionDatabaseIcons'

// The motion database tab's Timeline, in the bottom strip where the Clip Player's is: the entry picked in the Clips
// list plays in the viewport, the camera holding on its hips wherever the capture walks, and its stretches are drawn
// on lanes under a ruler. Ranges (what is searched; none is the whole clip) and Exclude (cut out of them) are made by
// dragging across a lane, moved and resized by dragging, and taken off with Delete or a right-click. The Searched
// strip shows what the search will actually use. Documented in docs/studio/motion-matching.md (Timeline).

const LABEL_W = 76
const RANGE_COLOR = 'rgb(var(--success))'
const EXCLUDE_COLOR = 'rgb(var(--danger))'

const laneLabel = 'flex shrink-0 items-center px-2 text-ui-xs text-muted border-b border-border-subtle bg-surface-raised'

/** The character the tab plays on, its clips, and the joint the camera follows. */
interface Rig { node: ModelNode; model: AnimatedModel; hips: number }

function rigOf(root: Node | null | undefined): Rig | null {
  const node = root ? firstSkinnedModelNode(root) as ModelNode | null : null
  const model = node?.model as AnimatedModel | undefined
  if (!node?.animator || !model?.skin) return null
  const skin = model.skin
  // Read together, so a `root` above the pelvis (both read as hips by name) is not taken for it.
  const byNode = new Map(skin.joints.map((j, i) => [j.nodeIndex, i]))
  const parentOf = (n: number) => {
    let p = skin.nodeParents?.get(n)
    while (p !== undefined && !byNode.has(p)) p = skin.nodeParents?.get(p)
    return p === undefined ? -1 : byNode.get(p)!
  }
  const slots = humanoidSlotsOfSkeleton(skin.joints.map(j => skin.nodeNames?.get(j.nodeIndex) ?? null), skin.joints.map(j => parentOf(j.nodeIndex)))
  return { node, model, hips: Math.max(0, slots.indexOf('hips')) }
}

/** The joint's world position: the model's transform times the joint's model-space matrix. */
function jointWorld(rig: Rig, joint: number): [number, number, number] {
  const W = rig.node.worldTransform, J = rig.node.animator!.getJointModelMatrix(joint)
  if (!J) return [W[12], W[13], W[14]]
  const x = J[12], y = J[13], z = J[14]
  return [W[0] * x + W[4] * y + W[8] * z + W[12], W[1] * x + W[5] * y + W[9] * z + W[13], W[2] * x + W[6] * y + W[10] * z + W[14]]
}

/** The clip the entry plays: its own, or its mirror image, made once and added to the character's clips. */
function entryClip(rig: Rig, entry: MotionDatabaseEntry): { name: string; added: Animation | null } | null {
  const base = rig.model.animations.find(a => a.name === entry.clip)
  if (!base) return null
  if (!entry.mirror) return { name: base.name, added: null }
  const name = `${base.name} (mirror)`
  if (rig.model.animations.some(a => a.name === name)) return { name, added: null }
  const m = mirrorClip(base, rig.model.skin!)
  if (m === base) return { name: base.name, added: null }
  m.name = name
  rig.model.animations.push(m)
  return { name, added: m }
}

export default function MotionDatabaseTimeline() {
  const { instance, editorMode, eventEmitter } = useCleoEngine()
  const { database, selected, commit, driving } = useMotionDatabaseSession()
  const entry = selected !== null ? database?.entries[selected] ?? null : null
  const scene = instance?.scene ?? null

  const [playing, setPlaying] = useState(true)
  const [rate, setRate] = useState(1)
  const [duration, setDuration] = useState(0)
  const [missing, setMissing] = useState(false)
  const [px, setPx] = useState(0)
  const [viewStart, setViewStart] = useState(0)
  const [width, setWidth] = useState(0)
  const [chosen, setChosen] = useState<{ lane: SpanLane; index: number } | null>(null)

  const rigRef = useRef<Rig | null>(null)
  // The hips now, the character's size at rest, and the camera's offset from the hips when the last clip stopped.
  const hipsRef = useRef<[number, number, number] | null>(null)
  const homeRef = useRef<ReturnType<typeof previewBounds>>(null)
  const camOffsetRef = useRef<[number, number, number] | null>(null)
  const timeRef = useRef(0)
  const playingRef = useRef(playing)
  playingRef.current = playing
  const rateRef = useRef(rate)
  rateRef.current = rate
  const scrubRef = useRef(false)
  const areaRef = useRef<HTMLDivElement>(null)
  const playheadRef = useRef<HTMLDivElement>(null)
  const dragKey = useRef<string | null>(null)
  const menu = useContextMenu('Stretch')

  // ---- The player: the entry's clip on the tab's character, the camera on its hips --------------------------------

  const clipKey = entry && !driving ? `${entry.clip}|${entry.mirror ? 1 : 0}` : ''
  const firstPlayed = useMemo(() => (entry ? (entry.ranges?.[0]?.[0] ?? 0) : 0), [clipKey])

  useEffect(() => {
    setMissing(false)
    if (!clipKey || !entry || !scene) return
    const rig = rigOf(scene.root)
    if (!rig) return
    const animator = rig.node.animator!
    const clip = entryClip(rig, entry)
    if (!clip) { setMissing(true); return }
    rigRef.current = rig
    // Nothing selected while a clip plays: the selection's gizmo and outline would sit where the node is, not where
    // the capture has walked to.
    eventEmitter.emit('SELECT_NODE', null)
    const cam = scene.getNodesByName('__editor__Camera').find((n): n is CameraNode => n instanceof CameraNode) ?? null
    const ground = scene.getNodesByName('__editor__ground')[0] ?? null
    const groundHome: [number, number, number] = ground ? [ground.position[0], ground.position[1], ground.position[2]] : [0, 0, 0]

    animator.setStateMachine(null)
    // A capture carries its travel in the hips, so the mesh walks off the node, out of the sphere it is culled by
    // (which stays on the node): the sphere follows the hips while the clip plays here.
    const radius = rig.node.getBoundingSphere().radius
    const sphere = { center: new Float32Array(3), radius }
    const node = rig.node as unknown as { getBoundingSphere: () => { center: Float32Array; radius: number } }
    node.getBoundingSphere = () => { sphere.center.set(jointWorld(rig, rig.hips)); return sphere }
    rememberPreviewHome(rig.node)
    returnPreviewHome(rig.node)
    rig.node.updateTransforms?.()
    animator.showBindPose()
    const home = previewBounds(rig.node)
    homeRef.current = home
    animator.playAnimationByName(clip.name, true, false)
    animator.loop = true
    animator.speed = rateRef.current
    const dur = animator.duration
    setDuration(dur)
    animator.seek(Math.min(dur, Math.max(0, timeRef.current > 0 && timeRef.current < dur ? timeRef.current : firstPlayed)))
    animator.update(0)
    if (!playingRef.current) animator.pause()
    timeRef.current = animator.currentTime

    // The camera keeps its angle and distance and moves with the hips: across, and up and down smoothed, so a
    // stride's bob does not shake the view but a climb is followed. It starts where it stood from the last clip's
    // hips (the character's middle, the first time), so picking another entry keeps the view the user set.
    let last = jointWorld(rig, rig.hips)
    if (cam) {
      const offset = camOffsetRef.current ?? (home ? [cam.position[0] - home.center[0], cam.position[1] - home.center[1], cam.position[2] - home.center[2]] : null)
      if (offset) cam.setPosition([last[0] + offset[0], last[1] + offset[1], last[2] + offset[2]])
    }
    let lift = 0
    const follow = (to: [number, number, number], dt: number) => {
      const dx = to[0] - last[0], dz = to[2] - last[2]
      const k = dt > 0 ? 1 - Math.exp(-dt / 0.35) : 1
      const dy = (to[1] - last[1]) + lift
      const moveY = dy * k
      lift = dy - moveY
      if (cam && Number.isFinite(dx + dz + moveY)) cam.setPosition([cam.position[0] + dx, cam.position[1] + moveY, cam.position[2] + dz])
      // The ground goes under the feet, so a long take never walks off it.
      if (ground) ground.setPosition([Math.round(to[0] * 2) / 2, groundHome[1], Math.round(to[2] * 2) / 2])
      last = to
    }
    if (ground) ground.setPosition([Math.round(last[0] * 2) / 2, groundHome[1], Math.round(last[2] * 2) / 2])
    hipsRef.current = last

    let raf = 0, prev = performance.now()
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - prev) / 1000)
      prev = now
      if (playingRef.current && !scrubRef.current) {
        const t0 = animator.currentTime
        animator.update(dt)
        // A loop starts over where the character stood: root motion would walk it off.
        if (animator.currentTime < t0) returnPreviewHome(rig.node)
      }
      timeRef.current = animator.currentTime
      follow(jointWorld(rig, rig.hips), dt)
      hipsRef.current = last
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      rigRef.current = null
      delete (node as { getBoundingSphere?: unknown }).getBoundingSphere
      animator.stop()
      animator.showBindPose()
      returnPreviewHome(rig.node)
      if (clip.added) rig.model.animations.splice(rig.model.animations.indexOf(clip.added), 1)
      if (ground) ground.setPosition(groundHome)
      // Back over the character at rest, at the same angle and distance, remembered for the next clip.
      if (cam) {
        const offset: [number, number, number] = [cam.position[0] - last[0], cam.position[1] - last[1], cam.position[2] - last[2]]
        camOffsetRef.current = offset
        if (home) cam.setPosition([home.center[0] + offset[0], home.center[1] + offset[1], home.center[2] + offset[2]])
      }
    }
  }, [clipKey, scene])

  // A new entry starts at its first stretch.
  useEffect(() => { timeRef.current = 0; setChosen(null) }, [selected])
  useEffect(() => { const a = rigRef.current?.node.animator; if (a) a.speed = rate }, [rate])

  const seek = useCallback((t: number) => {
    const a = rigRef.current?.node.animator
    if (!a) return
    scrubRef.current = true
    a.seek(Math.min(duration, Math.max(0, t)))
    a.update(0)
    timeRef.current = a.currentTime
    requestAnimationFrame(() => { scrubRef.current = false })
  }, [duration])

  const toggle = () => {
    const a = rigRef.current?.node.animator
    if (!a) return
    if (playing) a.pause(); else a.play()
    setPlaying(!playing)
  }
  // Frame: the preview's own three-quarter view, on the hips wherever the capture has walked to.
  const frame = () => {
    const cam = scene?.getNodesByName('__editor__Camera').find((n): n is CameraNode => n instanceof CameraNode)
    const h = hipsRef.current, home = homeRef.current
    if (cam && h && home) framePreviewCamera(cam, h, home.radius)
  }
  useTransportKeys({ toggle, frame }, editorMode === 'motionDatabase' && !!entry && !driving)

  // ---- The view: zoom and scroll ----------------------------------------------------------------------------------

  useEffect(() => {
    const el = areaRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    setWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [entry !== null])
  useEffect(() => { setPx(0); setViewStart(0) }, [selected])

  const fitPx = width > 0 && duration > 0 ? width / duration : 100
  const scale = px > 0 ? px : fitPx
  const visible = width / scale
  const start = Math.min(Math.max(0, viewStart), Math.max(0, duration - visible))
  const gutter = -start * scale
  const timeAt = (clientX: number) => {
    const r = areaRef.current?.getBoundingClientRect()
    return Math.min(duration, Math.max(0, start + (clientX - (r?.left ?? 0)) / scale))
  }
  const zoomAround = (deltaY: number, at: number) => {
    const next = clampZoom(zoomStep(scale, deltaY, 1.25, Math.min(fitPx, 20), 4000), Math.min(fitPx, 20), 4000)
    setPx(next)
    setViewStart(at - (at - start) * scale / next)
  }
  const onWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey) { zoomAround(e.deltaY, timeAt(e.clientX)); return }
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
    setViewStart(start + d / scale)
  }

  // The playhead, every frame, without re-rendering.
  useEffect(() => {
    let raf = 0
    const tick = () => {
      const el = playheadRef.current
      if (el) el.style.transform = `translateX(${((timeRef.current - start) * scale).toFixed(1)}px)`
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [start, scale])

  // ---- Editing ----------------------------------------------------------------------------------------------------

  const setEntry = (next: MotionDatabaseEntry, label: string, key?: string) => {
    if (!database || selected === null) return
    commit({ ...database, entries: database.entries.map((e, i) => (i === selected ? next : e)) }, label, key)
  }
  const laneName = (lane: SpanLane) => (lane === 'ranges' ? 'range' : 'exclusion')
  const onCreate = (lane: SpanLane) => (r: { start: number; end: number }) => {
    if (!entry) return
    setEntry(addSpan(entry, lane, [r.start, r.end], duration), `Add ${laneName(lane)}`)
  }
  const onChange = (lane: SpanLane) => (id: string, r: { start: number; end: number }, final: boolean) => {
    if (!entry) return
    dragKey.current ??= `mdb.span.${performance.now()}`
    setEntry(moveSpan(entry, lane, Number(id), [r.start, r.end], duration, final), `Move ${laneName(lane)}`, dragKey.current)
    if (final) dragKey.current = null
  }
  const remove = (lane: SpanLane, index: number) => {
    if (!entry) return
    setEntry(removeSpan(entry, lane, index), `Delete ${laneName(lane)}`)
    setChosen(null)
  }
  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, textarea, select')) return
    if ((e.key === 'Delete' || e.key === 'Backspace') && chosen) { e.preventDefault(); remove(chosen.lane, chosen.index) }
    else if (e.key === 'Escape') setChosen(null)
  }

  if (!database) return <div className='p-3 text-ui text-muted'>Open a motion database to edit it.</div>
  if (driving) return <div className='p-3 text-ui text-muted'>Drive is steering the character. Stop it to play a clip here.</div>
  if (!entry) return <div className='p-3 text-ui text-muted'>Pick a clip in the Clips list to play it here and mark the stretches the search uses.</div>
  if (missing) return <div className='p-3 text-ui text-warning'>"{entry.clip}" is not on this database's skeleton, so there is nothing to play.</div>

  const rateFps = motionSettings(database).sampleRate
  const searched = duration > 0 ? entrySpans(entry, duration, 2 / rateFps) : []
  const limits = { min: 0, max: duration, minLength: 1 / 30, snap: (t: number) => snapToFrame(t, duration) }
  const regions = (lane: SpanLane, color: string): LaneRegion[] => (entry[lane] ?? []).map(([a, b], i) => ({
    id: String(i), start: a, end: b, label: `${a.toFixed(2)}–${b.toFixed(2)}`, color,
    selected: chosen?.lane === lane && chosen.index === i,
  }))
  const markers: LaneMarker[] = [
    ...(entry.traverse ? [{ id: 'contact', t: entry.traverse.contact, label: `contact · ${entry.traverse.height.toFixed(2)} m`, locked: true, title: 'Where the hands meet the obstacle' }] : []),
    ...(entry.jump ? [
      { id: 'takeoff', t: entry.jump.takeoff, label: 'take-off', locked: true, title: 'The last foot leaves the ground' },
      { id: 'land', t: entry.jump.land, label: 'landing', locked: true, title: 'The first foot touches the ground again' },
    ] : []),
  ]
  const laneProps = { pxPerSec: scale, gutter, limits }
  const regionTitle = (lane: SpanLane) => (r: LaneRegion) =>
    `${lane === 'ranges' ? 'Searched' : 'Cut out'}: ${r.start.toFixed(2)} to ${r.end.toFixed(2)} s. Drag to move, its edges to resize; Delete or right-click to take it off.`
  const spanMenu = (lane: SpanLane) => (id: string, e: React.MouseEvent) => {
    const i = Number(id), span = entry[lane]?.[i]
    menu.open(e, [
      { kind: 'item', label: 'Play from its start', onSelect: () => { if (span) seek(span[0]) } },
      { kind: 'separator' },
      { kind: 'item', label: 'Delete', danger: true, onSelect: () => remove(lane, i) },
    ])
  }
  const scrubFrom = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    seek(timeAt(e.clientX))
    startPointerDrag(e, { threshold: 0, onMove: dx => seek(timeAt(e.clientX + dx)) })
  }

  return (
    <div className='flex h-full w-full flex-col outline-none' tabIndex={0} onKeyDown={onKeyDown}>
      <div className='flex h-[30px] shrink-0 items-center gap-2 border-b border-border px-2 text-ui'>
        <span className='min-w-0 max-w-[280px] truncate font-semibold' title={entry.clip}>{entry.clip}</span>
        {entry.mirror && <span className='block h-3.5 w-3.5 shrink-0 text-muted' title='Also searched mirrored: what plays here is the mirror image'><MirrorIcon /></span>}
        <span className='shrink-0 text-ui-xs text-dim tabular-nums' title='What the search uses of this clip'>
          searched {spansLength(searched).toFixed(1)} of {duration.toFixed(1)} s
        </span>
        <TransportBar className='ml-auto' mode='seconds' playing={playing} duration={duration}
          onToggle={toggle} onToStart={() => seek(0)} onToEnd={() => seek(duration)}
          onStep={n => seek(timeRef.current + n / 30)} rate={rate} onRate={setRate}
          clock={() => timeRef.current} keys={{ toggle: 'Space' }}>
          <Button size='icon' variant='ghost' title='Frame the character (F)' onClick={frame}>
            <span className='block h-3.5 w-3.5'><FrameCharacterIcon /></span>
          </Button>
        </TransportBar>
        <Button size='icon' variant='ghost' title='Zoom out (Ctrl + wheel)' onClick={() => zoomAround(1, start + visible / 2)}><span className='block h-3.5 w-3.5'><ZoomIcon out /></span></Button>
        <Button size='icon' variant='ghost' title='Zoom in (Ctrl + wheel)' onClick={() => zoomAround(-1, start + visible / 2)}><span className='block h-3.5 w-3.5'><ZoomIcon /></span></Button>
        <Button size='icon' variant='ghost' title='Fit the whole clip' onClick={() => { setPx(0); setViewStart(0) }}><span className='block h-3.5 w-3.5'><FitSpanIcon /></span></Button>
      </div>

      <div className='flex min-h-0 flex-1'>
        <div className='flex shrink-0 flex-col' style={{ width: LABEL_W }}>
          <div className={cn(laneLabel, 'h-[22px]')} />
          <div className={cn(laneLabel, 'h-[14px]')} title='What the search uses: the ranges (or the whole clip) with the exclusions cut out'>Searched</div>
          <div className={cn(laneLabel, 'h-[24px]')} title='Drag across the lane to mark a stretch the search uses. None: the whole clip.'>Ranges</div>
          <div className={cn(laneLabel, 'h-[24px]')} title='Drag across the lane to cut a stretch out of the ranges: a stumble, a pose, a seam.'>Exclude</div>
          {markers.length > 0 && <div className={cn(laneLabel, 'h-[22px]')}>Marks</div>}
        </div>
        <div ref={areaRef} className='relative min-w-0 flex-1 overflow-hidden' onWheel={onWheel}>
          <div className='relative h-[22px] cursor-pointer overflow-hidden' onPointerDown={scrubFrom}>
            <TimeRuler from={start} to={start + visible} pxPerSec={scale} gutter={gutter} grid={{ mode: 'seconds' }} />
          </div>
          <div className='relative h-[14px] cursor-pointer overflow-hidden border-b border-border-subtle bg-surface-sunken' onPointerDown={scrubFrom}>
            {searched.map(([a, b], i) => (
              <div key={i} className='pointer-events-none absolute inset-y-[3px] rounded-sm'
                style={{ left: gutter + a * scale, width: Math.max(1, (b - a) * scale), background: `color-mix(in srgb, ${RANGE_COLOR} 55%, transparent)` }} />
            ))}
          </div>
          <RegionLane regions={regions('ranges', RANGE_COLOR)} height={24} {...laneProps}
            onSelect={id => setChosen(id === null ? null : { lane: 'ranges', index: Number(id) })}
            onCreate={onCreate('ranges')} onChange={onChange('ranges')} onContextMenu={spanMenu('ranges')}
            onBackgroundClick={t => seek(t)} regionTitle={regionTitle('ranges')} />
          <RegionLane regions={regions('exclude', EXCLUDE_COLOR)} height={24} {...laneProps}
            onSelect={id => setChosen(id === null ? null : { lane: 'exclude', index: Number(id) })}
            onCreate={onCreate('exclude')} onChange={onChange('exclude')} onContextMenu={spanMenu('exclude')}
            onBackgroundClick={t => seek(t)} regionTitle={regionTitle('exclude')} />
          {markers.length > 0 && <MarkerLane markers={markers} pxPerSec={scale} gutter={gutter} height={22} />}
          {!entry.ranges?.length && (
            <span className='pointer-events-none absolute left-2 top-[40px] text-ui-2xs text-dim'>No ranges: the whole clip is searched. Drag across Ranges to keep only some of it.</span>
          )}
          <div ref={playheadRef} className='pointer-events-none absolute inset-y-0 left-0 w-px bg-fg' />
        </div>
      </div>
      {menu.element}
    </div>
  )
}
