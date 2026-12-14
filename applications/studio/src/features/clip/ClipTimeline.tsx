import { useEffect, useRef, useState } from 'react'
import { useCleoEngine } from '../EngineContext'
import { useClip } from './ClipContext'
import { getAnimationTarget } from '../animation/skeleton'
import { applyPreviewClips } from './clipPreview'
import { rememberPreviewHome, returnPreviewHome } from './previewHome'
import { takeClipPlay } from './clipSelection'
import { noteClipPlayhead } from './clipPlayhead'
import ClipEventsTrack, { TRACK_GUTTER, TRACK_TAIL } from '../animation/ClipEventsTrack'
import ClipFootLocksTrack from '../animation/ClipFootLocksTrack'
import ClipFaceTrack from '../animation/ClipFaceTrack'
import type { AnimationAsset } from '../../utils/animationAssets'
import { Button, cn } from '@cleo/app-kit/ui'
import { TransportBar } from '@cleo/app-kit/timeline'
import { useTransportKeys } from '../animation/transportKeys'
import { reframePreview } from '../demoScene/createAnimationEditorScene'
import { FrameCharacterIcon } from '../animation/groupIcons'
import { clamp } from '@cleo/app-kit/utils/math'

// The Clip Player's transport, in the bottom strip beside Logger and Assets: the clip, play / pause / stop,
// loop and speed, the scrubber, and the clip's Events track under it.
//
// It is `renderer: 'always'` in the dock (see assertRenderers): the rAF loop below is what poses the
// character, and dockview would otherwise unmount it the moment the user looked at the Logger.

/**
 * What decides the pose a clip asset produces: every clip's curves, edit stack, root-motion flag and foot-lock
 * windows (foot placement holds the feet by them), by identity. Events are left out on purpose — an events write
 * replaces the asset object, and re-binding the preview for it would stop playback for a change that moves no bone.
 */
function poseParts(asset: AnimationAsset | null): unknown[] {
  return asset ? asset.clips.flatMap(c => [c.name, c.samplers, c.channels, c.edits, c.rootMotion, c.footLocks, c.curves]) : []
}
const sameParts = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((x, i) => x === b[i])

export default function ClipTimeline() {
  const { editorScene, skeletonTargetId, eventEmitter, models, activeTab, clipPreviewModelId, editorMode } = useCleoEngine()
  // The preview character's skeleton, for its retarget corrections when it is not the clip's own (modelsForClip).
  const previewRigId = models.find(m => m.id === clipPreviewModelId(activeTab.id))?.rigId
  const { asset, clipName, selectClip, creatorManaged } = useClip()

  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [loop, setLoop] = useState(true)
  const [speed, setSpeed] = useState(1)
  // Bumped when the character's clips were replaced under the preview, so the bind effect runs again.
  const [, setRebind] = useState(0)
  const assetIdRef = useRef<string | null>(null)

  const playingRef = useRef(false)
  const lastRef = useRef(0)
  const scrubbingRef = useRef(false)
  const timeRef = useRef(0)
  const trackRef = useRef<HTMLDivElement | null>(null)

  const target = getAnimationTarget(editorScene, skeletonTargetId)

  useEffect(() => { playingRef.current = playing }, [playing])
  useEffect(() => { timeRef.current = time; noteClipPlayhead(time) }, [time])
  useEffect(() => { assetIdRef.current = asset?.id ?? null }, [asset?.id])

  /**
   * Put the asset's clips on the preview character when the clip, the character or the clips' motion
   * changes — not on an events write. The playhead is kept, so a change to the clip (removing its legacy
   * edits, switching root motion) is seen on the same frame.
   */
  const applied = useRef<{ key: string; parts: unknown[] }>({ key: '', parts: [] })
  useEffect(() => {
    if (!target || !asset) return
    const key = `${asset.id}:${clipName ?? ''}:${skeletonTargetId ?? ''}:${previewRigId ?? ''}`
    const parts = poseParts(asset)
    if (applied.current.key === key && sameParts(applied.current.parts, parts)) return
    applied.current = { key, parts }
    // A clip change starts where the character stands, not where the last clip's root motion took it.
    rememberPreviewHome(target.node)
    returnPreviewHome(target.node)
    const bound = applyPreviewClips(target, asset, clipName, { time: timeRef.current, loop, targetRigId: previewRigId })
    setDuration(target.animator.duration)
    if (bound && bound !== clipName) selectClip(bound)
    lastRef.current = performance.now()
    // Picked in the Clips list: it plays from its start, once the session names the clip bound (a re-pointed tab
    // binds once on its new asset before the clip's name catches up). Otherwise it waits, posed where the playhead was.
    if ((!bound || bound === clipName) && takeClipPlay()) {
      target.animator.seek(0)
      target.animator.play()
      setTime(0)
      setPlaying(true)
    } else setPlaying(false)
  })

  // Leave the character in bind pose, and where it stood, on the way out, as every other animation surface does.
  useEffect(() => () => {
    const t = getAnimationTarget(editorScene, skeletonTargetId)
    t?.animator.showBindPose()
    if (t) returnPreviewHome(t.node)
  }, [editorScene, skeletonTargetId])

  useEffect(() => {
    const onChanged = () => {
      const t = getAnimationTarget(editorScene, skeletonTargetId)
      setDuration(t?.animator.duration ?? 0)
      // Clips re-applied to the character (a skeleton's links, a model rebuilt) drop the ones this asset put on it
      // when the preview's skeleton does not link it: bind again. Only then: an events write emits this too, and
      // re-binding for it would stop playback for a change that moves no bone.
      const id = assetIdRef.current
      if (t && id && !t.model.animations.some(a => a.assetId === id)) {
        applied.current = { key: '', parts: [] }
        setRebind(n => n + 1)
      }
    }
    eventEmitter.on('ANIM_CLIPS_CHANGED', onChanged)
    return () => { eventEmitter.off('ANIM_CLIPS_CHANGED', onChanged) }
  }, [eventEmitter, editorScene, skeletonTargetId])

  // Per-frame drive loop. The tab's scene has `animationsEnabled = false`, so nothing else ticks it.
  useEffect(() => {
    let raf = 0
    const tick = () => {
      const t = getAnimationTarget(editorScene, skeletonTargetId)
      if (t) {
        const now = performance.now()
        const dt = Math.min((now - lastRef.current) / 1000, 0.1)
        lastRef.current = now
        if (playingRef.current && !scrubbingRef.current) {
          const before = t.animator.currentTime
          t.animator.update(dt)
          // A loop starts over where the character stood: root motion would walk it out of the picture.
          if (t.animator.loop && t.animator.currentTime < before) returnPreviewHome(t.node)
          setTime(t.animator.currentTime)
          setDuration(t.animator.duration)
        }
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [editorScene, skeletonTargetId])

  // Space and F, as over every part's character (transportKeys.ts). The actions are set once the handlers exist.
  const keysRef = useRef<{ toggle?: () => void; frame?: () => void }>({})
  useTransportKeys({ toggle: () => keysRef.current.toggle?.(), frame: () => keysRef.current.frame?.() }, editorMode === 'animation')

  if (!asset) return <div className='p-3 text-ui text-muted'>No animation open.</div>
  if (!target) {
    return (
      <div className='p-3 text-ui text-muted'>
        {asset.rigId
          ? 'No character on this clip’s skeleton, so there is nothing to play it on. Link a model to the skeleton to see it.'
          : 'This animation is not linked to a skeleton, so there is no skeleton to play it on.'}
      </div>
    )
  }

  const animator = target.animator
  const clips = asset.clips.map(c => c.name)

  const onPlay = () => {
    if (clipName && animator.currentAnimation?.name !== clipName) animator.playAnimationByName(clipName, loop, false)
    else animator.play()
    animator.loop = loop
    animator.speed = speed
    lastRef.current = performance.now()
    setPlaying(true)
  }
  const onPause = () => { animator.pause(); setPlaying(false) }
  const onStop = () => { animator.stop(); animator.showBindPose(); returnPreviewHome(target.node); setPlaying(false); setTime(0) }

  const onScrub = (v: number) => {
    scrubbingRef.current = true
    // A scrub poses the clip in place (seeking applies no root motion), so where it stands is home.
    returnPreviewHome(target.node)
    if (clipName && animator.currentAnimation?.name !== clipName) animator.playAnimationByName(clipName, loop, false)
    animator.pause()
    animator.seek(v)
    setTime(v)
    setPlaying(false)
    // Cleared next frame, not synchronously: the rAF loop may already be mid-tick and would otherwise
    // advance the clock straight past where the pointer just put it.
    requestAnimationFrame(() => { scrubbingRef.current = false })
  }

  /** Client-space X to clip time, clamped to the track. */
  const timeAt = (clientX: number) => {
    const r = trackRef.current?.getBoundingClientRect()
    if (!r || r.width === 0 || duration <= 0) return 0
    return clamp((clientX - r.left) / r.width, 0, 1) * duration
  }

  // Drag listeners go on `window`, not the track: a pointer that leaves it mid-drag must keep being read.
  const onTrackDown = (e: React.PointerEvent) => {
    onScrub(timeAt(e.clientX))
    const move = (ev: PointerEvent) => onScrub(timeAt(ev.clientX))
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const pct = (t: number) => `${duration > 0 ? clamp(t / duration, 0, 1) * 100 : 0}%`
  const onToggle = () => (playing ? onPause() : onPlay())
  const frame = () => { reframePreview(editorScene, target.node) }
  keysRef.current = { toggle: clipName ? onToggle : undefined, frame }

  return (
    <div className='flex flex-col gap-2 p-3 h-full overflow-auto'>
      {/* The clip by name (another is picked in the Clips list on the left), and the transport every part shares. */}
      <div className='flex flex-wrap items-center gap-2 text-ui text-fg'>
        <span className='min-w-0 max-w-[260px] truncate font-semibold' title={asset.name !== clipName ? `${clipName} in ${asset.name}` : clipName ?? ''}>
          {clipName ?? 'No clip'}
        </span>
        {clips.length > 1 && <span className='text-ui-xs text-dim'>one of {clips.length} in {asset.name}</span>}
        <TransportBar className='ml-auto' playing={playing} onToggle={onToggle}
          onToStart={() => onScrub(0)} onToEnd={() => onScrub(duration)}
          onStep={n => onScrub(clamp(time + n / 30, 0, duration))}
          onStop={onStop} loop={loop} onLoop={on => { setLoop(on); animator.loop = on }}
          rate={speed} onRate={r => { setSpeed(r); animator.speed = r }}
          time={time} duration={duration} mode='seconds' keys={{ toggle: 'Space' }}>
          <Button size='icon' variant='ghost' title='Frame the character (F)' onClick={frame}>
            <span className='block h-3.5 w-3.5'><FrameCharacterIcon /></span>
          </Button>
        </TransportBar>
      </div>

      <div className='flex items-center gap-2 text-ui-sm text-muted'>
        <span className={cn(TRACK_GUTTER, 'shrink-0')} />
        <div ref={trackRef} className='relative flex-1 h-4 cursor-pointer select-none' onPointerDown={onTrackDown}>
          <div className='absolute inset-x-0 top-1/2 -translate-y-1/2 h-1 rounded bg-control-hover' />
          <div className='absolute left-0 top-1/2 -translate-y-1/2 h-1 rounded bg-primary' style={{ width: pct(time) }} />
          <div className='absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2 h-2 rounded-full bg-fg pointer-events-none'
            style={{ left: pct(time) }} />
        </div>
        <span className={cn(TRACK_TAIL, 'shrink-0')} />
      </div>

      {/* The clip's events: they fire wherever it plays. Written to the .anim, so nothing to save. */}
      <ClipEventsTrack assetId={asset.id} clipName={clipName ?? undefined} duration={duration} time={time} onSeek={onScrub} />
      {/* When each foot is planted and may be locked by foot placement, also on the .anim. */}
      <ClipFootLocksTrack asset={asset} clipName={clipName ?? undefined} duration={duration} time={time} onSeek={onScrub} />
      {/* The clip's face: a row per control it moves (its named curves), also on the .anim. */}
      <ClipFaceTrack asset={asset} clipName={clipName ?? undefined} duration={duration} time={time} onSeek={onScrub}
        locked={creatorManaged ? 'Made in the Creator: change its face there (Video ▸ Face)' : undefined} />
    </div>
  )
}
