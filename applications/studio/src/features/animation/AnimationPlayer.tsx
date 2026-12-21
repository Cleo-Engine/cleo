import { useEffect, useRef, useState } from 'react'
import { useCleoEngine } from '../EngineContext'
import { getAnimationTarget } from './skeleton'
import { useStateMachine } from './StateMachineContext'
import ClipEventsTrack, { TRACK_GUTTER, TRACK_TAIL } from './ClipEventsTrack'
import { rememberPreviewHome, returnPreviewHome } from '../clip/previewHome'
import { reframePreview } from '../demoScene/createAnimationEditorScene'
import { useTransportKeys } from './transportKeys'
import { ClipIcon, FrameCharacterIcon, TestMachineIcon } from './groupIcons'
import { Button, Select, SegmentedControl, cn } from '@cleo/app-kit/ui'
import { TransportBar } from '@cleo/app-kit/timeline'
import { PauseIcon, PlayIcon, RestartIcon, StopIcon } from '@cleo/app-kit/ui/icons'
import { clamp } from '@cleo/app-kit/utils/math';

// The floating transport over the character in the Overview, Skeleton and Animator parts. The Studio scene is paused
// (animators do not tick), so this drives the animator itself via requestAnimationFrame.
//
// Two ways to play, in the Animator:
// - **Test** runs the animator's graph on the character, the working copy as edited (no save needed), so what the
//   graph does is seen beside it. The graph lights the state it is in; the Parameters panel drives the inputs.
// - **Clip** plays one clip by itself, scrubbed on its track, with the clip's Events track under it.
// Elsewhere only Clip. Events are the CLIP's, written to its `.anim` (ClipEventsTrack). A machine still carrying
// markers from before shows them read-only on the track; they keep firing.
//
// Keys (not while typing, not with a modifier): Space plays or pauses, T switches Test on and off in the Animator,
// and the Frame key (F) frames the character. Space is left to the graph while the pointer works in it (its canvas
// takes Space to pan).

export default function AnimationPlayer() {
  const { editorScene, skeletonTargetId, eventEmitter, editorMode } = useCleoEngine()
  const { sm, fullSm, simulate, setSimulate } = useStateMachine()

  const [clip, setClip] = useState<string>('')
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [loop, setLoop] = useState(true)
  const [speed, setSpeed] = useState(1)

  const playingRef = useRef(false)
  const simulateRef = useRef(false)
  const lastRef = useRef(0)
  const scrubbingRef = useRef(false)
  const trackRef = useRef<HTMLDivElement | null>(null)
  const [, force] = useState(0)

  const target = getAnimationTarget(editorScene, skeletonTargetId)
  const clips = target ? target.model.animations.map(a => a.name) : []
  const inAnimator = editorMode === 'stateMachine'
  // The Animator can test only a machine with something in it.
  const canTest = inAnimator && fullSm.states.length > 0
  const testing = canTest && simulate

  useEffect(() => { playingRef.current = playing }, [playing])
  // Only the Animator runs the machine: the Skeleton and Overview parts play clips on a character that may carry
  // one, and a Test left on in the Animator must not take over their transport.
  useEffect(() => { simulateRef.current = testing }, [testing])

  useEffect(() => {
    const onChanged = () => force(x => x + 1)
    eventEmitter.on('ANIM_SM_CHANGED', onChanged)
    eventEmitter.on('ANIM_CLIPS_CHANGED', onChanged)
    return () => { eventEmitter.off('ANIM_SM_CHANGED', onChanged); eventEmitter.off('ANIM_CLIPS_CHANGED', onChanged) }
  }, [eventEmitter])

  // On (re)entry, park on the first clip's first frame in bind pose (the Animator then starts testing, the Overview
  // plays the idle: the two effects below).
  useEffect(() => {
    if (!target) return
    // Root motion moves the model node itself: remember where it stands, to put it back (see previewHome).
    rememberPreviewHome(target.node)
    returnPreviewHome(target.node)
    const first = target.model.animations[0]?.name ?? ''
    setClip(first)
    if (first) {
      target.animator.playAnimationByName(first, loop, false)
      target.animator.pause()
      target.animator.seek(0)
      setDuration(target.animator.duration)
    }
    target.animator.showBindPose()
    setPlaying(false)
    setTime(0)
    lastRef.current = performance.now()
    // Leave the model in bind pose, where it stood, when exiting.
    return () => { target.animator.showBindPose(); returnPreviewHome(target.node) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skeletonTargetId])

  // In the Animator, start testing once per character as soon as its machine has loaded (the working copy arrives a
  // render after the tab does), so the character beside the graph is already doing what the graph says.
  const autoTestedRef = useRef<string | null>(null)
  useEffect(() => {
    if (!canTest || !target || autoTestedRef.current === skeletonTargetId) return
    autoTestedRef.current = skeletonTargetId
    startTest()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canTest, skeletonTargetId, !!target])

  // Per-frame drive loop.
  useEffect(() => {
    let raf = 0
    const tick = () => {
      const t = getAnimationTarget(editorScene, skeletonTargetId)
      if (t) {
        const now = performance.now()
        const dt = Math.min((now - lastRef.current) / 1000, 0.1)
        lastRef.current = now
        if (playingRef.current && !scrubbingRef.current) {
          const simulating = simulateRef.current && t.animator.hasStateMachine
          if (simulating) t.animator.checkTriggers()
          const before = t.animator.currentTime
          t.animator.update(dt)
          // A looping clip starts over where the character stood. Not while simulating the machine: a state
          // change restarts the clock too, and there the root motion of one state carries into the next.
          if (!simulating && t.animator.loop && t.animator.currentTime < before) returnPreviewHome(t.node)
          setTime(t.animator.currentTime)
          setDuration(t.animator.duration)
        }
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [editorScene, skeletonTargetId])

  // The keys (transportKeys.ts), their actions set below once the handlers exist.
  const keysRef = useRef<{ toggle?: () => void; test?: () => void; frame?: () => void }>({})
  useTransportKeys({
    toggle: () => keysRef.current.toggle?.(), test: canTest ? () => keysRef.current.test?.() : undefined,
    frame: () => keysRef.current.frame?.(),
  })

  // A clip clicked in the Clips panel plays here, by itself (a Test in progress stops).
  const previewClipRef = useRef<(name: string) => void>(() => {})
  useEffect(() => {
    const onPreview = (e: { clip?: string } | undefined) => { if (e?.clip) previewClipRef.current(e.clip) }
    eventEmitter.on('ANIM_PREVIEW_CLIP', onPreview)
    return () => { eventEmitter.off('ANIM_PREVIEW_CLIP', onPreview) }
  }, [eventEmitter])

  // The Overview shows the character alive: its idle (or its first clip) playing, once per character.
  const autoPlayedRef = useRef<string | null>(null)
  useEffect(() => {
    if (editorMode !== 'animOverview' || !target || autoPlayedRef.current === skeletonTargetId) return
    autoPlayedRef.current = skeletonTargetId
    const idle = clips.find(c => /idle/i.test(c)) ?? clips[0]
    if (idle) requestAnimationFrame(() => previewClipRef.current(idle))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editorMode, skeletonTargetId, !!target])

  if (!target) {
    return (
      <div data-cleo-overlay className='absolute bottom-3 left-1/2 -translate-x-1/2 z-20 bg-surface-raised/95 border border-border rounded px-3 py-2 text-ui text-muted'>
        No character to preview on this skeleton.
      </div>
    )
  }

  const animator = target.animator
  /** The clip on screen as the character holds it: `assetId` names the `.anim` its events are written to. */
  const current = target.model.animations.find(a => a.name === clip)
  /** The animator's own markers on this clip — what `liftMachineEvents` could not move (an embedded clip). */
  const legacy = sm.events.filter(e => e.clipName === clip).map(e => ({ time: e.time, name: e.eventName }))

  function startTest() {
    if (!target) return
    returnPreviewHome(target.node)
    setSimulate(true)
    // The working copy goes onto the animator in setSimulate; run it from its entry state.
    requestAnimationFrame(() => {
      target.animator.resetStateMachine()
      target.animator.speed = speed
      lastRef.current = performance.now()
      setPlaying(true)
    })
  }

  const selectClip = (name: string) => {
    returnPreviewHome(target.node)
    setClip(name)
    setSimulate(false)
    animator.playAnimationByName(name, loop, false)
    animator.pause()
    animator.seek(0)
    setDuration(animator.duration)
    setPlaying(false)
    setTime(0)
  }

  previewClipRef.current = (name: string) => {
    if (!clips.includes(name)) return
    selectClip(name)
    animator.playAnimationByName(name, loop, false)
    animator.loop = loop
    animator.speed = speed
    lastRef.current = performance.now()
    setPlaying(true)
  }

  const setTesting = (on: boolean) => {
    if (on === testing) return
    if (on) { startTest(); return }
    animator.pause()
    setPlaying(false)
    selectClip(clip || clips[0] || '')
  }

  const onPlay = () => {
    if (testing) {
      // A paused test carries on where it was; only Restart starts it over.
      animator.play()
    } else if (clip && animator.currentAnimation?.name !== clip) {
      animator.playAnimationByName(clip, loop, false)
    } else {
      animator.play()
    }
    if (!testing) animator.loop = loop
    animator.speed = speed
    lastRef.current = performance.now()
    setPlaying(true)
  }
  const onPause = () => { animator.pause(); setPlaying(false) }
  const onToggle = () => (playing ? onPause() : onPlay())
  const onStop = () => {
    animator.stop()
    animator.showBindPose()
    returnPreviewHome(target.node)
    setPlaying(false)
    setTime(0)
  }
  const onRestart = () => {
    returnPreviewHome(target.node)
    animator.resetStateMachine()
    lastRef.current = performance.now()
    setPlaying(true)
  }
  const onScrub = (v: number) => {
    scrubbingRef.current = true
    // A scrub poses the clip in place (seeking applies no root motion), so where it stands is home.
    returnPreviewHome(target.node)
    if (clip && animator.currentAnimation?.name !== clip) animator.playAnimationByName(clip, loop, false)
    animator.pause()
    animator.seek(v)
    setTime(v)
    setPlaying(false)
    requestAnimationFrame(() => { scrubbingRef.current = false })
  }
  const onRate = (r: number) => { setSpeed(r); animator.speed = r }
  const frame = () => { reframePreview(editorScene, target.node) }

  keysRef.current = { toggle: onToggle, test: canTest ? () => setTesting(!testing) : undefined, frame }

  /** Clientspace X → clip time, clamped to the track. */
  const timeAt = (clientX: number) => {
    const r = trackRef.current?.getBoundingClientRect()
    if (!r || r.width === 0 || duration <= 0) return 0
    return clamp((clientX - r.left) / r.width, 0, 1) * duration
  }

  // Drag listeners go on `window`, not the panel: a pointer that leaves the track mid-drag must keep
  // being tracked.
  const onTrackDown = (e: React.PointerEvent) => {
    onScrub(timeAt(e.clientX))
    const move = (ev: PointerEvent) => onScrub(timeAt(ev.clientX))
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const pct = (t: number) => `${duration > 0 ? clamp(t / duration, 0, 1) * 100 : 0}%`
  const icon = (node: React.ReactNode) => <span className='block h-3.5 w-3.5'>{node}</span>
  const frameButton = (
    <Button size='icon' variant='ghost' title='Frame the character (F)' onClick={frame}>{icon(<FrameCharacterIcon />)}</Button>
  )

  // What the machine is doing: the base layer's state, then the layers playing something (a layer resting in a state
  // with nothing in it is off), the first two by name and the rest counted, all of them in the tooltip.
  const layerIsOn = (layer: NonNullable<typeof fullSm.layers>[number], name: string | null) => {
    const st = name ? layer.states.find(s => s.name === name) : undefined
    return !!st && !!(st.clipName || st.fieldId || st.field || st.poseRef || st.pose)
  }
  const activeLayers = testing
    ? (fullSm.layers ?? []).map(l => ({ layer: l.name, state: animator.layerStateName(l.name), on: false as boolean, def: l }))
      .map(x => ({ ...x, on: layerIsOn(x.def, x.state) })).filter(x => x.on)
    : []
  const layerStates = testing
    ? [{ layer: 'Base', state: animator.currentStateName }, ...activeLayers.slice(0, 2).map(x => ({ layer: x.layer, state: x.state }))]
    : []
  const moreLayers = activeLayers.slice(2)
  const layersTitle = testing
    ? ['Base: ' + (animator.currentStateName ?? '—'), ...(fullSm.layers ?? []).map(l => `${l.name}: ${animator.layerStateName(l.name) ?? '—'}`)].join('\n')
    : ''

  return (
    <div
      data-cleo-overlay
      className='absolute bottom-2 left-2 right-2 mx-auto z-20 flex max-w-[640px] flex-col gap-1.5 rounded-md border border-border bg-surface-raised/95 px-2 py-1.5 shadow-lg'
      onMouseDown={(e) => e.stopPropagation()}>
      <div className='flex min-w-0 items-center gap-1.5 text-ui text-fg'>
        {canTest && (
          <SegmentedControl<'test' | 'clip'> size='sm' joined
            value={testing ? 'test' : 'clip'} onChange={v => setTesting(v === 'test')}
            options={[
              { value: 'test', label: icon(<TestMachineIcon />), title: 'Test the animator (T): run its graph on the character as the application will, unsaved edits included. Drive its parameters in the Parameters panel.' },
              { value: 'clip', label: icon(<ClipIcon />), title: 'Play one clip by itself, with its events' },
            ]} />
        )}

        {testing ? (
          <>
            <div className='flex items-center'>
              <Button size='icon' variant='ghost' title={playing ? 'Pause the test (Space)' : 'Carry on (Space)'} onClick={onToggle}>
                {icon(playing ? <PauseIcon /> : <PlayIcon />)}
              </Button>
              <Button size='icon' variant='ghost' title='Start the test over, from the entry state' onClick={onRestart}>{icon(<RestartIcon />)}</Button>
              <Button size='icon' variant='ghost' title='Stop, and show the bind pose' onClick={() => { onStop(); setSimulate(false) }}>{icon(<StopIcon />)}</Button>
            </div>
            <div className='flex min-w-0 flex-1 items-center gap-1 overflow-hidden text-ui-sm' title={layersTitle}>
              {layerStates.map(l => (
                <span key={l.layer} className='inline-flex min-w-0 shrink items-center gap-1 rounded bg-control px-1.5 py-0.5'>
                  {layerStates.length > 1 && <span className='shrink-0 text-dim'>{l.layer}</span>}
                  <span className='truncate text-highlight'>{l.state ?? '—'}</span>
                </span>
              ))}
              {moreLayers.length > 0 && <span className='shrink-0 text-ui-xs text-dim'>+{moreLayers.length}</span>}
            </div>
            {frameButton}
          </>
        ) : (
          <>
            <Select className='min-w-0 max-w-[180px] flex-1' value={clip} onChange={(e) => selectClip(e.target.value)} title='The clip to play'>
              {clips.length === 0 && <option value=''>No clips</option>}
              {clips.map(c => <option key={c} value={c}>{c}</option>)}
            </Select>
            <TransportBar className='min-w-0' playing={playing} onToggle={onToggle}
              onToStart={() => onScrub(0)} onToEnd={() => onScrub(duration)}
              onStep={n => onScrub(clamp(time + n / 30, 0, duration))}
              onStop={onStop} loop={loop} onLoop={on => { setLoop(on); animator.loop = on }}
              rate={speed} onRate={onRate} time={time} duration={duration} mode='seconds'
              keys={{ toggle: 'Space' }}>
              {frameButton}
            </TransportBar>
          </>
        )}
      </div>

      {!testing && (
        <>
          <div className='flex items-center gap-2 text-ui-sm text-muted'>
            <span className={cn(TRACK_GUTTER, 'shrink-0')} />
            {/* Track: click/drag anywhere to seek. */}
            <div ref={trackRef} className='relative h-4 flex-1 cursor-pointer select-none' onPointerDown={onTrackDown}>
              <div className='absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded bg-control-hover' />
              <div className='absolute left-0 top-1/2 h-1 -translate-y-1/2 rounded bg-primary' style={{ width: pct(time) }} />
              <div className='pointer-events-none absolute top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-fg'
                style={{ left: pct(time) }} />
            </div>
            <span className={cn(TRACK_TAIL, 'shrink-0')} />
          </div>
          <ClipEventsTrack assetId={current?.assetId} clipName={clip || undefined} duration={duration} time={time}
            onSeek={onScrub} embedded={current?.events} legacy={legacy} />
        </>
      )}
    </div>
  )
}
