import { useMemo, useRef, useState } from 'react'
import { FACE_CONTROL_GROUPS } from 'cleo'
import { Select, cn } from '@cleo/app-kit/ui'
import { JOINED_DIVIDER_CLASS, JOINED_GROUP_CLASS } from '@cleo/app-kit/ui/SegmentedControl'
import { CloseIcon, KeysIcon } from '@cleo/app-kit/ui/icons'
import { startPointerDrag } from '@cleo/app-kit/timeline'
import { clamp } from '@cleo/app-kit/utils/math'
import { useAssetLibrary } from '../AssetLibraryContext'
import { useCleoEngine } from '../EngineContext'
import { useClipAssetEdit } from './useClipEvents'
import { TRACK_GUTTER, TRACK_TAIL } from './ClipEventsTrack'
import {
  curveValueAt, curvesPatch, movedKey, withKey, withKeys, withoutCurve, withoutKey, type ClipCurve,
} from './clipCurveEdit'
import { facePoses, resolvePoseControls } from '../../utils/poseAssets'
import type { AnimationAsset, StoredClip } from '../../utils/animationAssets'

// The Face rows: one clip's named curves (face controls such as `happy` or `jawOpen`, and morph weights by name),
// one row each under the Foot lock rows, in the same row layout so keys sit over the frames they name. Each row draws
// its curve between 0 (bottom) and 1 (top).
//
//   + a control         a row for it, with a key at the playhead
//   Key a face pose     a key at the playhead on every control a face pose holds
//   drag a key          moves it in time and value; right-click removes it
//   double-click        a key there, at the height clicked
//   row buttons         key the row at the playhead (its value there), remove the row
//
// Written to the clip's `.anim` on release (one write, one undo step); a clip the Creator makes is shown, not edited.

const GROUP_LABEL: Record<string, string> = { expressions: 'Expressions', visemes: 'Visemes', eyes: 'Blinks and looks', channels: 'Standard channels' }
const ITEM = 'flex items-center justify-center w-[22px] h-[18px] text-muted hover:text-fg hover:bg-control disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-muted disabled:cursor-default'
const ROW_H = 26
/** Times snap to this many frames a second. */
const FPS = 60
const snap = (t: number) => Math.round(t * FPS) / FPS

type Drag = { name: string; curves: ClipCurve[] }

export default function ClipFaceTrack({ asset, clipName, duration, time, onSeek, locked }: {
  asset: AnimationAsset
  clipName: string | undefined
  duration: number
  time: number
  onSeek?: (time: number) => void
  /** Shown, not edited (a clip the Creator makes: its next bake would undo the edit). */
  locked?: string
}) {
  const { animations, poseAssets } = useAssetLibrary()
  const { faces } = useCleoEngine()
  const edit = useClipAssetEdit()
  // The library's record, not the context's copy: a write here must show at once.
  const clip: StoredClip | undefined = clipName ? animations.find(a => a.id === asset.id)?.clips.find(c => c.name === clipName) : undefined
  const [drag, setDrag] = useState<Drag | null>(null)
  const tracks = useRef(new Map<string, HTMLDivElement | null>())
  const curves: ClipCurve[] = drag?.curves ?? clip?.curves ?? []

  // The controls a row can be added for: the built-in ones by group, then every face's own.
  const custom = useMemo(() => [...new Set(faces.flatMap(f => (f.custom ?? []).map(c => c.name)))].sort(), [faces])
  const poses = useMemo(() => facePoses(poseAssets), [poseAssets])
  if (!clip) return null

  const end = Math.max(duration, 1e-3)
  const pct = (t: number) => `${clamp(t / end, 0, 1) * 100}%`
  const rectOf = (name: string) => tracks.current.get(name)?.getBoundingClientRect()
  const pointAt = (name: string, clientX: number, clientY: number) => {
    const r = rectOf(name)
    if (!r || r.width === 0) return { t: 0, v: 0 }
    return { t: clamp((clientX - r.left) / r.width, 0, 1) * end, v: clamp(1 - (clientY - r.top) / r.height, 0, 1) }
  }
  const write = (next: ClipCurve[], label: string) => { if (!locked) edit(asset.id, clip.name, { curves: curvesPatch(next) }, label) }
  const has = new Set(curves.map(c => c.name))

  const addControl = (name: string) => {
    if (!name || has.has(name)) return
    write(withKey(curves, name, snap(time), 1), `Add face row ${name}`)
  }
  const keyPose = (id: string) => {
    const hit = poses.find(p => p.pose.id === id)
    if (!hit) return
    write(withKeys(curves, resolvePoseControls(poseAssets, hit.pose) ?? {}, snap(time)), `Key face pose ${hit.pose.name}`)
  }

  // A key: a drag moves it (time and value), a press without one scrubs to it.
  const onKeyDown = (e: React.PointerEvent, name: string, index: number) => {
    e.stopPropagation()
    if (e.button !== 0) return
    const c = curves.find(x => x.name === name)
    if (!c) return
    const t0 = c.input[index]
    if (locked) { onSeek?.(t0); return }
    const base = curves
    let last: ClipCurve[] | null = null
    startPointerDrag(e, {
      onMove: (_dx, _dy, ev) => {
        const p = pointAt(name, ev.clientX, ev.clientY)
        last = movedKey(base, name, index, snap(p.t), p.v, end)
        setDrag({ name, curves: last })
      },
      onEnd: moved => {
        setDrag(null)
        if (moved && last) write(last, 'Move face key')
        else onSeek?.(t0)
      },
    })
  }
  // Empty track: a press scrubs (drag to keep scrubbing), as on the Events row.
  const onTrackDown = (e: React.PointerEvent, name: string) => {
    if (e.button !== 0) return
    onSeek?.(pointAt(name, e.clientX, e.clientY).t)
    startPointerDrag(e, { threshold: 0, onMove: (_dx, _dy, ev) => onSeek?.(pointAt(name, ev.clientX, ev.clientY).t) })
  }
  const onTrackDouble = (e: React.MouseEvent, name: string) => {
    const p = pointAt(name, e.clientX, e.clientY)
    write(withKey(curves, name, snap(p.t), p.v), 'Add face key')
  }

  return (
    <>
      <div className='flex items-center gap-2 text-ui-sm'>
        <span className={cn(TRACK_GUTTER, 'shrink-0 text-right text-ui-2xs text-muted')}
              title='The clip’s face: a row per face control (or morph) it moves. Every face plays the controls on its own morphs and bones.'>Face</span>
        <div className='flex-1 min-w-0 flex items-center gap-1'>
          <Select value='' className='flex-1 min-w-0' disabled={!!locked} title={locked ?? 'A row for a face control, keyed at 1 at the playhead'}
                  onChange={e => addControl(e.target.value)}>
            <option value=''>Add a control…</option>
            {FACE_CONTROL_GROUPS.map(g => (
              <optgroup key={g.group} label={GROUP_LABEL[g.group] ?? g.group}>
                {g.controls.filter(c => !has.has(c)).map(c => <option key={c} value={c}>{c}</option>)}
              </optgroup>
            ))}
            {custom.some(c => !has.has(c)) && (
              <optgroup label='Faces’ own'>
                {custom.filter(c => !has.has(c)).map(c => <option key={c} value={c}>{c}</option>)}
              </optgroup>
            )}
          </Select>
          <Select value='' className='flex-1 min-w-0' disabled={!!locked || !poses.length}
                  title={locked ?? (poses.length ? 'Key every control a face pose holds at the playhead' : 'No face poses yet: save one from a Face tab (Try it ▸ Save as pose)')}
                  onChange={e => keyPose(e.target.value)}>
            <option value=''>{poses.length ? 'Key a face pose…' : 'No face poses'}</option>
            {poses.map(p => <option key={p.pose.id} value={p.pose.id}>{p.pose.name}</option>)}
          </Select>
        </div>
        <span className={cn(TRACK_TAIL, 'shrink-0')} />
      </div>

      {curves.map(c => {
        const value = curveValueAt(c, time)
        // The curve, held flat beyond its first and last keys, across the whole clip.
        const xs = c.input.map(t => clamp(t / end, 0, 1) * 1000)
        const ys = c.output.map(v => (1 - clamp(v, 0, 1)) * 100)
        const pts = [`0,${ys[0]}`, ...xs.map((x, i) => `${x},${ys[i]}`), `1000,${ys[ys.length - 1]}`]
        const line = c.interpolation === 'STEP'
          ? [`0,${ys[0]}`, ...xs.flatMap((x, i) => (i ? [`${x},${ys[i - 1]}`, `${x},${ys[i]}`] : [`${x},${ys[i]}`])), `1000,${ys[ys.length - 1]}`].join(' ')
          : pts.join(' ')
        return (
          <div key={c.name} className='flex items-center gap-2 text-ui-sm'>
            <span className={cn(TRACK_GUTTER, 'shrink-0 text-right text-ui-2xs text-fg truncate')}
                  title={`${c.name}: ${value.toFixed(2)} at the playhead. Drag a key to move it, double-click to add one, right-click a key to remove it.`}>
              {c.name}
            </span>
            <div ref={el => { tracks.current.set(c.name, el) }} style={{ height: ROW_H }}
                 className={cn('relative flex-1 select-none rounded-sm bg-control/40', locked ? 'cursor-default' : 'cursor-crosshair')}
                 onPointerDown={e => onTrackDown(e, c.name)} onDoubleClick={e => { if (!locked) onTrackDouble(e, c.name) }}>
              <svg className='absolute inset-0 w-full h-full pointer-events-none' viewBox='0 0 1000 100' preserveAspectRatio='none'>
                <polygon points={`0,100 ${line} 1000,100`} className='fill-primary/15' />
                <polyline points={line} className='fill-none stroke-primary' strokeWidth={1.5} vectorEffect='non-scaling-stroke' />
              </svg>
              {c.input.map((t, i) => (
                <div key={i} className={cn('absolute w-2 h-2 -translate-x-1/2 -translate-y-1/2 rotate-45 border border-primary bg-panel',
                                         locked ? 'cursor-default' : 'cursor-grab active:cursor-grabbing hover:bg-primary')}
                     style={{ left: pct(t), top: `${(1 - clamp(c.output[i], 0, 1)) * 100}%` }}
                     title={`${c.name} ${c.output[i].toFixed(2)} at ${t.toFixed(3)}s${locked ? '' : ': drag to move, right-click to remove'}`}
                     onPointerDown={e => onKeyDown(e, c.name, i)}
                     onContextMenu={e => { e.preventDefault(); e.stopPropagation(); write(withoutKey(curves, c.name, i), 'Remove face key') }} />
              ))}
              <div className='absolute top-0 bottom-0 w-px bg-fg/40 pointer-events-none' style={{ left: pct(time) }} />
            </div>
            <div className={cn(TRACK_TAIL, 'shrink-0 flex justify-start')}>
              <div className={JOINED_GROUP_CLASS}>
                <button type='button' className={ITEM} disabled={!!locked} title={locked ?? `Key ${c.name} at the playhead (${value.toFixed(2)})`}
                        onClick={() => write(withKey(curves, c.name, snap(time), value), 'Add face key')}>
                  <span className='w-3 h-3'><KeysIcon /></span>
                </button>
                <button type='button' className={cn(ITEM, JOINED_DIVIDER_CLASS)} disabled={!!locked} title={locked ?? `Remove the ${c.name} row`}
                        onClick={() => write(withoutCurve(curves, c.name), `Remove face row ${c.name}`)}>
                  <span className='w-3 h-3'><CloseIcon /></span>
                </button>
              </div>
            </div>
          </div>
        )
      })}
    </>
  )
}
