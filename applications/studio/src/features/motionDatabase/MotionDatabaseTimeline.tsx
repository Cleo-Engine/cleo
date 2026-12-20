import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  CameraNode, InputSystem, entrySpans, humanoidSlotsOfSkeleton, mirrorClip, motionSettings,
  type AnimatedModel, type Animation, type MotionDatabaseEntry, type ModelNode, type Node,
} from 'cleo'
import { Button, ComboPanel, Popover, WarningIcon, cn, useContextMenu } from '@cleo/app-kit/ui'
import { boostFactor, withMiddleDrag } from '@cleo/app-kit/engine/viewCamera'
import { cancelCursorZoom } from '@cleo/app-kit/engine/cursorZoom'
import {
  MarkerLane, RegionLane, TimeRuler, TransportBar, clampZoom, isAdditive, pressSelection, startPointerDrag, useTimelineNavigation,
  zoomStep, type LaneMarker, type LaneRegion,
} from '@cleo/app-kit/timeline'
import { useCleoEngine, viewCameraPrefs } from '../EngineContext'
import { firstSkinnedModelNode } from '../../utils/animationFields'
import { useTransportKeys } from '../animation/transportKeys'
import { FrameCharacterIcon } from '../animation/groupIcons'
import { rememberPreviewHome, returnPreviewHome } from '../clip/previewHome'
import { framePreviewCamera, previewBounds } from '../demoScene/createAnimationEditorScene'
import { useMotionDatabaseSession } from './MotionDatabaseContext'
import {
  addToLane, isTagLane, isValueLane, laneSpans, laneTag, moveInLane, removeFromLane, setLaneValue, settleLanes, shiftPicked, snapToFrame,
  spansLength, stretchTags, tagLane, type Lane, type Picked, type ValueLane,
} from './spans'
import { AddIcon, FitSpanIcon, MirrorIcon, ZoomIcon } from './motionDatabaseIcons'
import { databaseTags } from '../../utils/motionDatabases'
import { tagUseText, unusedTagReason } from './tagUse'
import { overLimitReason, tagSuggestions, tagsFull, useDatabaseTagUse } from './useTagUse'
import { clampOrbit, orbitFromCamera, orbitLimits, orbitPose, stepFollowOrbit, type FollowOrbit, type Vec3 } from './followOrbit'

// The motion database tab's Timeline, in the bottom strip where the Clip Player's is: the entry picked in the Clips
// list plays in the viewport, the camera a turntable about its hips wherever the capture walks (followOrbit.ts), and
// its stretches are drawn on lanes under a ruler: Ranges (what is searched; none is the whole clip), Exclude (cut out
// of them), Bias (a cost), No entry (never switched to), Play through (never left early) and one lane per attribute
// the database has, its stretches carrying their values, then one lane per stretch tag the entry has (its stretches the
// frames that carry the tag; "+ Tag" adds a lane to drag them on). A stretch is made by dragging across a lane, moved and
// resized by dragging, its value edited with a double-click, and taken off with Delete or a right-click; Ctrl + click
// picks several, which move and go together. The wheel zooms, a right-drag pans. The Searched strip shows what the search will actually
// use, the Marks lane where a vault's hands meet its obstacle and a jump leaves and lands (dragged to set them).
// Documented in docs/studio/motion-matching.md (Timeline).

const LABEL_W = 84
const LANE_H = 20
const RANGE_COLOR = 'rgb(var(--success))'
const EXCLUDE_COLOR = 'rgb(var(--danger))'
const BIAS_COLOR = 'rgb(var(--warning))'
const NO_ENTRY_COLOR = 'rgb(var(--text-muted))'
const HOLD_COLOR = 'rgb(var(--primary))'
const VALUE_COLOR = 'rgb(var(--accent))'
const TAG_COLOR = 'rgb(var(--highlight))'

/** A lane of the Timeline: its stretches, how it is drawn, and what its tooltips say (and a warning on its label). */
interface LaneSpec { lane: Lane; label: string; color: string; title: string; noun: string; warn?: string | null }

const samePick = (a: Picked, b: Picked) => a.lane === b.lane && a.index === b.index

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
  const { asset, database, selected, commit, driving } = useMotionDatabaseSession()
  const use = useDatabaseTagUse(asset?.id)
  const entry = selected !== null ? database?.entries[selected] ?? null : null
  const scene = instance?.scene ?? null

  const [playing, setPlaying] = useState(true)
  const [rate, setRate] = useState(1)
  const [duration, setDuration] = useState(0)
  const [missing, setMissing] = useState(false)
  const [px, setPx] = useState(0)
  const [viewStart, setViewStart] = useState(0)
  const [width, setWidth] = useState(0)
  // The stretches picked, lane by lane (Ctrl + click picks several).
  const [picked, setPicked] = useState<Picked[]>([])
  const [renameReq, setRenameReq] = useState<{ lane: Lane; id: string } | null>(null)
  // Stretch tags given a lane with "+ Tag" that have no stretch yet (a lane with stretches is the entry's own).
  const [addedTags, setAddedTags] = useState<string[]>([])

  const rigRef = useRef<Rig | null>(null)
  // The hips now, the character's size at rest, and the turntable the camera stands on (kept from clip to clip).
  const hipsRef = useRef<[number, number, number] | null>(null)
  const homeRef = useRef<ReturnType<typeof previewBounds>>(null)
  const orbitRef = useRef<FollowOrbit | null>(null)
  const timeRef = useRef(0)
  const playingRef = useRef(playing)
  playingRef.current = playing
  const rateRef = useRef(rate)
  rateRef.current = rate
  const scrubRef = useRef(false)
  const playheadRef = useRef<HTMLDivElement>(null)
  const dragKey = useRef<string | null>(null)
  // A drag's start: the entry as it was, which every move of the drag is laid on afresh.
  const dragFrom = useRef<MotionDatabaseEntry | null>(null)
  const rulerRef = useRef<HTMLDivElement>(null)
  const rowsRef = useRef<HTMLDivElement>(null)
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

    // The camera is a turntable about the hips (followOrbit.ts): it turns around them, tilts, moves nearer or
    // farther, and pans no farther from them than the character's own size. The point it turns about follows the
    // hips across, and up and down smoothed, so a stride's bob does not shake the view but a climb is followed. Its
    // angle, distance and pan carry over from the last clip (from where the preview framed the character, the first
    // time), so picking another entry keeps the view the user set.
    let last = jointWorld(rig, rig.hips)
    const focus: Vec3 = [last[0], last[1], last[2]]
    const limits = orbitLimits(home?.radius ?? 1)
    const orbit: FollowOrbit = orbitRef.current ?? orbitFromCamera(cam ? cam.position : [0, 1.5, -3], home?.center ?? last, limits)
    clampOrbit(orbit, limits)
    orbitRef.current = orbit
    const place = () => {
      if (!cam) return
      const pose = orbitPose(orbit, focus)
      cam.setPosition(pose.position)
      cam.setRotation(pose.rotation)
    }
    // In place of the free view camera while the clip plays, put back when it stops. A view switch that installs the
    // free one again (a dimension change) is undone on the next frame.
    let freeUpdate = cam?.onUpdate
    const turntable = (dt: number) => {
      if (!cam) return
      // Only the view being worked in takes the drags (a split viewport navigates its focused pane).
      if (scene.activeCamera === cam) {
        const input = InputSystem.instance
        const prefs = viewCameraPrefs()
        const { look, pan } = withMiddleDrag(input.vector('EditorCamera/Look'), input.vector('EditorCamera/Pan'), input.vector('EditorCamera/MiddleDrag'), prefs)
        const r = instance?.renderer
        stepFollowOrbit(orbit, { look, pan, wheel: input.value('EditorCamera/Zoom') }, {
          dt, lookSensitivity: prefs.lookSensitivity, boost: boostFactor(prefs),
          heightPx: r?.editingPaneRect?.h ?? r?.canvas.clientHeight ?? 600, fov: cam.camera.fov,
        }, limits)
      }
      place()
    }
    if (cam) { cancelCursorZoom(cam); cam.onUpdate = turntable }
    const follow = (to: [number, number, number], dt: number) => {
      if (!Number.isFinite(to[0] + to[1] + to[2])) return
      const k = dt > 0 ? 1 - Math.exp(-dt / 0.35) : 1
      focus[0] = to[0]
      focus[1] += (to[1] - focus[1]) * k
      focus[2] = to[2]
      // The ground goes under the feet, so a long take never walks off it.
      if (ground) ground.setPosition([Math.round(to[0] * 2) / 2, groundHome[1], Math.round(to[2] * 2) / 2])
      last = to
    }
    if (ground) ground.setPosition([Math.round(last[0] * 2) / 2, groundHome[1], Math.round(last[2] * 2) / 2])
    place()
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
      if (cam && cam.onUpdate !== turntable) { freeUpdate = cam.onUpdate; cam.onUpdate = turntable }
      place()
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
      // The free view camera back, over the character at rest, at the same angle, distance and pan.
      if (cam) {
        if (cam.onUpdate === turntable && freeUpdate) cam.onUpdate = freeUpdate
        if (home) {
          const pose = orbitPose(orbit, home.center)
          cam.setPosition(pose.position)
          cam.setRotation(pose.rotation)
        }
      }
    }
  }, [clipKey, scene])

  // A new entry starts at its first stretch.
  useEffect(() => { timeRef.current = 0; setPicked([]); setAddedTags([]) }, [selected])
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
  // Frame: the preview's own three-quarter view, on the hips wherever the capture has walked to, the pan undone.
  const frame = () => {
    const cam = scene?.getNodesByName('__editor__Camera').find((n): n is CameraNode => n instanceof CameraNode)
    const h = hipsRef.current, home = homeRef.current
    if (!cam || !h || !home) return
    framePreviewCamera(cam, h, home.radius)
    if (orbitRef.current) Object.assign(orbitRef.current, orbitFromCamera(cam.position, h, orbitLimits(home.radius)))
  }
  useTransportKeys({ toggle, frame }, editorMode === 'motionDatabase' && !!entry && !driving)

  // ---- The view: zoom and scroll ----------------------------------------------------------------------------------

  useEffect(() => {
    const el = rulerRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    setWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [entry !== null, missing, driving])
  useEffect(() => { setPx(0); setViewStart(0) }, [selected])

  const fitPx = width > 0 && duration > 0 ? width / duration : 100
  const scale = px > 0 ? px : fitPx
  const visible = width / scale
  const start = Math.min(Math.max(0, viewStart), Math.max(0, duration - visible))
  const gutter = -start * scale
  const timeAt = (clientX: number) => {
    const r = rulerRef.current?.getBoundingClientRect()
    return Math.min(duration, Math.max(0, start + (clientX - (r?.left ?? 0)) / scale))
  }
  const zoomAround = (deltaY: number, at: number) => {
    const next = clampZoom(zoomStep(scale, deltaY, 1.25, Math.min(fitPx, 20), 4000), Math.min(fitPx, 20), 4000)
    setPx(next)
    setViewStart(at - (at - start) * scale / next)
  }
  // The wheel zooms about the pointer, a right-drag pans: every timeline's navigation (app-kit timelineNavigation).
  useTimelineNavigation(rowsRef, {
    zoom: (deltaY, clientX) => zoomAround(deltaY, timeAt(clientX)),
    pan: dx => setViewStart(start + dx / scale),
  }, !!entry && !driving && !missing)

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
  const attributes = database ? motionSettings(database).attributes : []
  const allTags = database ? databaseTags(database) : []
  const ownTags = entry?.tags ?? []
  const laneTags = entry ? [...new Set([...stretchTags(entry), ...addedTags])] : []
  const lanes: LaneSpec[] = [
    { lane: 'ranges', label: 'Ranges', color: RANGE_COLOR, noun: 'range', title: 'Drag across the lane to mark a stretch the search uses. None: the whole clip.' },
    { lane: 'exclude', label: 'Exclude', color: EXCLUDE_COLOR, noun: 'exclusion', title: 'Drag across the lane to cut a stretch out of the ranges: a stumble, a pose, a seam.' },
    { lane: 'bias', label: 'Bias', color: BIAS_COLOR, noun: 'bias', title: 'Stretches made less likely (a positive cost) or more (negative): double-click one to set its cost.' },
    { lane: 'noEntry', label: 'No entry', color: NO_ENTRY_COLOR, noun: 'no-entry stretch', title: 'Stretches never switched to: they play on from before them, but no switch starts in them.' },
    { lane: 'playThrough', label: 'Play through', color: HOLD_COLOR, noun: 'play-through stretch', title: 'Stretches played to their end once in them: a plant-and-turn, a stop, finished as captured.' },
    ...attributes.map(a => ({
      lane: `value:${a.name}` as Lane, label: a.name, color: VALUE_COLOR, noun: `${a.name} value`,
      title: `Stretches where the frames' ${a.name} is other than the clip's (${a.default} elsewhere): double-click one to set it.`,
    })),
    ...laneTags.map(t => ({
      lane: tagLane(t), label: t, color: TAG_COLOR, noun: `"${t}" stretch`,
      warn: overLimitReason(t, allTags) ?? unusedTagReason(t, use),
      title: ownTags.includes(t)
        ? `"${t}" tags the whole clip already (its chip): stretches here add nothing until the chip is taken off.`
        : `Stretches whose frames carry the tag "${t}", besides the clip's own tags: drag across the lane to tag one. ${tagUseText(t, use)}`,
    })),
  ]
  const specOf = (lane: Lane) => lanes.find(l => l.lane === lane)!
  const valueText = (lane: Lane, v: number) => (lane === 'bias' ? `${v > 0 ? '+' : ''}${+v.toFixed(2)}` : `${+v.toFixed(2)}`)
  const newValue = (lane: Lane) => (lane === 'bias' ? 0.5 : attributes.find(a => `value:${a.name}` === lane)?.default ?? 0)

  const onCreate = (spec: LaneSpec) => (r: { start: number; end: number }) => {
    if (!entry) return
    setEntry(addToLane(entry, spec.lane, [r.start, r.end], duration, newValue(spec.lane)), `Add ${spec.noun}`)
    setPicked([])
    // Its lane stays while the entry is shown, even once its last stretch is deleted.
    if (isTagLane(spec.lane) && !addedTags.includes(laneTag(spec.lane))) setAddedTags([...addedTags, laneTag(spec.lane)])
  }
  // A drag: the stretch alone, or (a move of one picked among several) every picked stretch by the same time, laid on
  // the entry as the drag found it; on release the lanes are put in order and the picks follow their stretches.
  const onChange = (spec: LaneSpec) => (id: string, r: { start: number; end: number }, final: boolean, part?: string) => {
    if (!entry) return
    const index = Number(id)
    dragKey.current ??= `mdb.span.${performance.now()}`
    dragFrom.current ??= entry
    const from = dragFrom.current
    const orig = laneSpans(from, spec.lane)[index]
    if (!orig) return
    const moving = part ? part === 'move' : Math.abs((r.end - r.start) - (orig[1] - orig[0])) < 1e-6
    const group = moving && picked.length > 1 && picked.some(p => samePick(p, { lane: spec.lane, index }))
    let next: MotionDatabaseEntry
    let picks: Picked[] = picked
    if (group) {
      const shifted = shiftPicked(from, picked, r.start - orig[0], duration)
      next = final ? settleLanes(shifted.entry, picked.map(p => p.lane)) : shifted.entry
      if (final) picks = shifted.followed(next)
    } else {
      next = moveInLane(from, spec.lane, index, [r.start, r.end], duration, final)
      if (final) {
        const at = laneSpans(next, spec.lane).findIndex(s => Math.abs(s[0] - Math.max(0, Math.min(r.start, r.end))) < 1e-3)
        picks = at >= 0 ? [{ lane: spec.lane, index: at }] : []
      }
    }
    setEntry(next, `Move ${group ? 'stretches' : spec.noun}`, dragKey.current)
    if (final) { dragKey.current = null; dragFrom.current = null; setPicked(picks) }
  }
  const removePicked = (also?: Picked) => {
    if (!entry) return
    const all = also && !picked.some(p => samePick(p, also)) ? [also] : picked
    if (!all.length) return
    let next = entry
    for (const lane of new Set(all.map(p => p.lane))) next = removeFromLane(next, lane, all.filter(p => p.lane === lane).map(p => p.index))
    setEntry(next, all.length > 1 ? `Delete ${all.length} stretches` : `Delete ${specOf(all[0].lane)?.noun ?? 'stretch'}`)
    setPicked([])
  }
  const onRename = (spec: LaneSpec) => (id: string, label: string) => {
    if (!entry || !isValueLane(spec.lane)) return
    const v = Number(label.replace(/[^\d.+-eE]/g, ''))
    if (!Number.isFinite(v)) return
    setEntry(setLaneValue(entry, spec.lane as ValueLane, Number(id), v), `Set ${spec.noun}`)
  }
  const onMarker = (id: string, t: number) => {
    if (!entry) return
    const at = snapToFrame(t, duration)
    if (id === 'contact' && entry.traverse) setEntry({ ...entry, traverse: { ...entry.traverse, contact: at } }, 'Move contact')
    else if (id === 'takeoff' && entry.jump) setEntry({ ...entry, jump: { ...entry.jump, takeoff: Math.min(at, entry.jump.land) } }, 'Move take-off')
    else if (id === 'land' && entry.jump) setEntry({ ...entry, jump: { ...entry.jump, land: Math.max(at, entry.jump.takeoff) } }, 'Move landing')
  }
  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, textarea, select')) return
    if ((e.key === 'Delete' || e.key === 'Backspace') && picked.length) { e.preventDefault(); removePicked() }
    else if (e.key === 'Escape') setPicked([])
  }

  if (!database) return <div className='p-3 text-ui text-muted'>Open a motion database to edit it.</div>
  if (driving) return <div className='p-3 text-ui text-muted'>Drive is steering the character. Stop it to play a clip here.</div>
  if (!entry) return <div className='p-3 text-ui text-muted'>Pick a clip in the Clips list to play it here and mark the stretches the search uses.</div>
  if (missing) return <div className='p-3 text-ui text-warning'>"{entry.clip}" is not on this database's skeleton, so there is nothing to play.</div>

  const rateFps = motionSettings(database).sampleRate
  const searched = duration > 0 ? entrySpans(entry, duration, 2 / rateFps) : []
  const limits = { min: 0, max: duration, minLength: 1 / 30, snap: (t: number) => snapToFrame(t, duration) }
  const regionsOf = (spec: LaneSpec): LaneRegion[] => laneSpans(entry, spec.lane).map((sp, i) => ({
    id: String(i), start: sp[0], end: sp[1], color: spec.color,
    label: isValueLane(spec.lane) ? valueText(spec.lane, sp[2]) : isTagLane(spec.lane) ? laneTag(spec.lane) : `${sp[0].toFixed(2)}–${sp[1].toFixed(2)}`,
    selected: picked.some(p => samePick(p, { lane: spec.lane, index: i })),
  }))
  const markers: LaneMarker[] = [
    ...(entry.traverse ? [{ id: 'contact', t: entry.traverse.contact, label: `contact · ${entry.traverse.height.toFixed(2)} m`, title: 'Where the hands meet the obstacle: drag to move it' }] : []),
    ...(entry.jump ? [
      { id: 'takeoff', t: entry.jump.takeoff, label: 'take-off', title: 'The last foot leaves the ground: drag to move it' },
      { id: 'land', t: entry.jump.land, label: 'landing', title: 'The first foot touches the ground again: drag to move it' },
    ] : []),
  ]
  const laneProps = { pxPerSec: scale, gutter, limits }
  const regionTitle = (spec: LaneSpec) => (r: LaneRegion) =>
    `${spec.label}: ${r.start.toFixed(2)} to ${r.end.toFixed(2)} s${isValueLane(spec.lane) ? `, ${r.label}` : ''}. Drag to move, its edges to resize${isValueLane(spec.lane) ? ', double-click to set its value' : ''}; Ctrl + click picks several; Delete or right-click to take it off.`
  const spanMenu = (spec: LaneSpec) => (id: string, e: React.MouseEvent) => {
    const i = Number(id), span = laneSpans(entry, spec.lane)[i]
    const here = { lane: spec.lane, index: i }
    const many = picked.length > 1 && picked.some(p => samePick(p, here))
    menu.open(e, [
      { kind: 'item', label: 'Play from its start', onSelect: () => { if (span) seek(span[0]) } },
      ...(isValueLane(spec.lane) ? [{ kind: 'item' as const, label: spec.lane === 'bias' ? 'Set its cost' : 'Set its value', onSelect: () => setRenameReq({ lane: spec.lane, id }) }] : []),
      { kind: 'separator' },
      { kind: 'item', label: many ? `Delete the ${picked.length} picked` : 'Delete', danger: true, onSelect: () => removePicked(here) },
    ])
  }
  const scrubFrom = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    seek(timeAt(e.clientX))
    startPointerDrag(e, { threshold: 0, onMove: dx => seek(timeAt(e.clientX + dx)) })
  }
  const row = (label: React.ReactNode, title: string, height: number, body: React.ReactNode, key?: string) => (
    <div key={key} className='flex shrink-0' style={{ height }}>
      <div className={cn(laneLabel, 'truncate')} style={{ width: LABEL_W }} title={title}>{label}</div>
      <div className='relative min-w-0 flex-1 overflow-hidden'>{body}</div>
    </div>
  )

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
        <Button size='icon' variant='ghost' title='Zoom out (wheel)' onClick={() => zoomAround(1, start + visible / 2)}><span className='block h-3.5 w-3.5'><ZoomIcon out /></span></Button>
        <Button size='icon' variant='ghost' title='Zoom in (wheel)' onClick={() => zoomAround(-1, start + visible / 2)}><span className='block h-3.5 w-3.5'><ZoomIcon /></span></Button>
        <Button size='icon' variant='ghost' title='Fit the whole clip' onClick={() => { setPx(0); setViewStart(0) }}><span className='block h-3.5 w-3.5'><FitSpanIcon /></span></Button>
      </div>

      <div ref={rowsRef} className='relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden'>
        {row(null, '', 22,
          <div ref={rulerRef} className='h-full cursor-pointer' onPointerDown={scrubFrom}>
            <TimeRuler from={start} to={start + visible} pxPerSec={scale} gutter={gutter} grid={{ mode: 'seconds' }} />
          </div>)}
        {row('Searched', 'What the search uses: the ranges (or the whole clip) with the exclusions cut out', 14,
          <div className='h-full cursor-pointer border-b border-border-subtle bg-surface-sunken' onPointerDown={scrubFrom}>
            {searched.map(([a, b], i) => (
              <div key={i} className='pointer-events-none absolute inset-y-[3px] rounded-sm'
                style={{ left: gutter + a * scale, width: Math.max(1, (b - a) * scale), background: `color-mix(in srgb, ${RANGE_COLOR} 55%, transparent)` }} />
            ))}
          </div>)}
        {lanes.map(spec => row(spec.warn ? (
          <span className='flex min-w-0 items-center gap-0.5 text-warning'><span className='block h-3 w-3 shrink-0'><WarningIcon /></span><span className='truncate'>{spec.label}</span></span>
        ) : spec.label, spec.warn ?? spec.title, LANE_H,
          <>
            <RegionLane regions={regionsOf(spec)} height={LANE_H} {...laneProps}
              onSelect={(id, e) => setPicked(id === null ? (isAdditive(e) ? picked : []) : pressSelection(picked, { lane: spec.lane, index: Number(id) }, isAdditive(e), samePick))}
              onRegionClick={(id, e) => { if (!isAdditive(e)) setPicked([{ lane: spec.lane, index: Number(id) }]) }}
              onCreate={onCreate(spec)} onChange={onChange(spec)} onContextMenu={spanMenu(spec)}
              onRename={isValueLane(spec.lane) ? onRename(spec) : undefined}
              renameRequest={renameReq?.lane === spec.lane ? { id: renameReq.id } : null}
              onBackgroundClick={t => seek(t)} regionTitle={regionTitle(spec)} />
            {spec.lane === 'ranges' && !entry.ranges?.length && (
              <span className='pointer-events-none absolute left-2 top-[3px] text-ui-2xs text-dim'>No ranges: the whole clip is searched. Drag across to keep only some of it.</span>
            )}
            {isTagLane(spec.lane) && !laneSpans(entry, spec.lane).length && (
              <span className='pointer-events-none absolute left-2 top-[3px] text-ui-2xs text-dim'>Drag across the lane over the frames that are “{laneTag(spec.lane)}”.</span>
            )}
          </>, spec.lane))}
        {row(
          <Popover
            trigger={<span className='flex items-center gap-1'><span className='block h-3 w-3'><AddIcon /></span>Tag</span>}
            triggerClassName='flex h-full w-full items-center text-muted hover:text-fg'
            title={tagsFull(allTags) ? `Tag stretches of the clip with a tag: pick one. ${tagsFull(allTags)}` : 'Tag stretches of the clip: pick a tag or type a new one, then drag across its lane'}
            className='p-0'>
            {close => (
              <ComboPanel value='' noun='tag' allowEmpty={false} allowCustom={!tagsFull(allTags)}
                choices={tagSuggestions(allTags, use).filter(c => !laneTags.includes(c.value))}
                customLabel={typed => `New tag "${typed}"`}
                onPick={v => { const t = v.trim(); if (t && !laneTags.includes(t)) setAddedTags([...addedTags, t]); close() }} />
            )}
          </Popover>,
          'Stretch tags: tag only some of the clip (a walk, a crouch, a run in one take), each tag on a lane of its own', LANE_H,
          <span className='pointer-events-none absolute left-2 top-[3px] text-ui-2xs text-dim'>
            {laneTags.length ? 'Another tag for stretches of the clip.' : 'Tag only stretches of the clip: a take that walks, crouches and runs, each part its own tag.'}
          </span>, 'add-tag')}
        {markers.length > 0 && row('Marks', 'Where a vault’s or climb’s hands meet its obstacle, and where a jump leaves the ground and lands: drag one to move it', 22,
          <MarkerLane markers={markers} pxPerSec={scale} gutter={gutter} height={22}
            snap={(_id, t) => snapToFrame(t, duration)} onMove={onMarker} />)}
        <div className='pointer-events-none absolute inset-y-0 overflow-hidden' style={{ left: LABEL_W, right: 0 }}>
          <div ref={playheadRef} className='absolute inset-y-0 left-0 w-px bg-fg' />
        </div>
      </div>
      {menu.element}
    </div>
  )
}
