import { useEffect, useRef, useState } from 'react'
import { DirectionalLight, LightNode, type CleoEngine, type Scene } from 'cleo'
import { viewRectOf } from '@cleo/app-kit/engine/viewRect'
import { AXIS_CSS_COLORS } from '@cleo/app-kit/gizmo/gizmoHandles'
import { angleBetween, directionOnSphere, horizonPoints, projectOnSphere, quatFacing, sunAngles } from '../../utils/sunDirection'
import { useHistory } from '../HistoryContext'
import { localTrsOf, pushTransformStep, setWorldPose, type LocalTrs } from '../../utils/multiTransform'

// While a directional light's direction changes, a small sphere in the top-left of the view shows where it shines from
// and how it has been moving: the horizon and the world axes as the Studio camera sees them, the sun on the sphere, an
// arrow the way its light travels, the trail it left, and its elevation and heading.
//
// It watches the lights themselves, every frame, rather than any one way of changing them: the rotate gizmo, the
// inspector, an exposed rotation on a placed template's copy (the light inside it), a turned parent, undo, the agent.
// It fades out a moment after the last change, and stays while a drag holds.
//
// While a directional light is SELECTED it stays up, and its sun can be dragged across the sphere to aim the light
// (one undo step per drag): the sphere's near half, as the camera sees it, or its rim.

const SIZE = 132
const R = 50
const CX = SIZE / 2
const CY = SIZE / 2
/** Changes smaller than this (degrees) are noise, not a turn. */
const MIN_TURN = 0.02
/** How long the widget stays after the last change. */
const LINGER_MS = 1500
const TRAIL = 40

interface Props {
  instance: CleoEngine | null
  scene: Scene | null
  /** Scene or template tab, outside Play and Simulate. */
  enabled: boolean
  viewportRef: React.RefObject<HTMLDivElement>
  emitter: { on(e: string, fn: (...a: any[]) => void): unknown; off(e: string, fn: (...a: any[]) => void): unknown }
  /** Studio's selected node: a selected directional light keeps the widget up, to be aimed from it. */
  selectedNode: string | null
  /** Whether a light may be turned here (not a part of a placed template, in a scene). */
  canAim: (light: LightNode) => boolean
}

interface Model {
  name: string
  /** The sun can be dragged: the light is the selected one, and may be turned. */
  aimable: boolean
  elevation: number
  heading: number
  sun: { x: number; y: number; front: boolean }
  trail: { x: number; y: number }[]
  horizon: { x: number; y: number; front: boolean }[]
  axes: { x: number; y: number; front: boolean }[]
  left: number
  top: number
}

export default function SunDirectionWidget({ instance, scene, enabled, viewportRef, emitter, selectedNode, canAim }: Props) {
  const [model, setModel] = useState<Model | null>(null)
  const [shown, setShown] = useState(false)
  const draggingRef = useRef(false)
  const history = useHistory()
  const selectedRef = useRef(selectedNode)
  selectedRef.current = selectedNode
  const canAimRef = useRef(canAim)
  canAimRef.current = canAim
  /** The light whose sun is shown, and an aim drag in progress (what the light was before it). */
  const activeRef = useRef<string | null>(null)
  const aimRef = useRef<{ light: LightNode; before: LocalTrs; pointerId: number } | null>(null)
  const svgRef = useRef<SVGSVGElement>(null)

  useEffect(() => {
    const start = () => { draggingRef.current = true }
    const end = () => { draggingRef.current = false }
    emitter.on('GIZMO_DRAG_START', start)
    emitter.on('GIZMO_DRAG_END', end)
    return () => { emitter.off('GIZMO_DRAG_START', start); emitter.off('GIZMO_DRAG_END', end) }
  }, [emitter])

  useEffect(() => {
    setShown(false)
    if (!enabled || !scene) return
    // The last direction seen per light; a light seen for the first time (or a new scene) only records.
    const last = new Map<string, number[]>()
    let active: string | null = null
    let trail: number[][] = []
    activeRef.current = null
    let lastChange = -Infinity
    let raf = 0
    let visible = false

    const tick = () => {
      raf = requestAnimationFrame(tick)
      const now = performance.now()
      for (const light of scene.lights) {
        if (!(light instanceof LightNode) || !(light.light instanceof DirectionalLight)) continue
        const f = light.worldForward
        const forward = [f[0], f[1], f[2]]
        const before = last.get(light.id)
        last.set(light.id, forward)
        if (!before || angleBetween(before, forward) < MIN_TURN) continue
        if (active !== light.id) { active = light.id; trail = [] }
        trail.push([-forward[0], -forward[1], -forward[2]])
        if (trail.length > TRAIL) trail.shift()
        lastChange = now
      }
      // A selected directional light keeps the widget up (and takes it over), to be aimed by its sun.
      const picked = selectedRef.current ? scene.getNodeById(selectedRef.current) : null
      const pickedLight = picked instanceof LightNode && picked.light instanceof DirectionalLight ? picked : null
      if (pickedLight && active !== pickedLight.id && now - lastChange >= LINGER_MS) { active = pickedLight.id; trail = [] }
      activeRef.current = active
      const want = !!active && (now - lastChange < LINGER_MS || draggingRef.current || !!aimRef.current || pickedLight?.id === active)
      if (want !== visible) { visible = want; setShown(want) }
      if (!want || !active) { if (!want) trail = []; return }

      const light = scene.getNodeById(active) as LightNode | null
      const camera = instance?.scene?.activeCamera?.camera
      const viewport = viewportRef.current
      if (!light || !camera || !viewport) return
      const f = light.worldForward
      const view = camera.viewMatrix
      const host = viewport.getBoundingClientRect()
      const rect = viewRectOf(instance, viewport) ?? host
      // A split view's panes carry their header in the corner: sit below it.
      const split = Math.abs(rect.width - host.width) > 1 || Math.abs(rect.height - host.height) > 1
      const { elevation, heading } = sunAngles(f)
      setModel({
        name: light.name,
        aimable: pickedLight === light && canAimRef.current(light),
        elevation, heading,
        sun: projectOnSphere(view, [-f[0], -f[1], -f[2]]),
        trail: trail.map(d => projectOnSphere(view, d)),
        horizon: horizonPoints(view),
        axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(a => projectOnSphere(view, a)),
        left: rect.left - host.left + 8,
        top: rect.top - host.top + (split ? 44 : 8),
      })
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [enabled, scene, instance, viewportRef])

  /** Turn the aimed light so its sun sits under the pointer on the sphere. */
  const aimAt = (clientX: number, clientY: number) => {
    const aim = aimRef.current
    const svg = svgRef.current
    const camera = instance?.scene?.activeCamera?.camera
    if (!aim || !svg || !camera) return
    const r = svg.getBoundingClientRect()
    const toSun = directionOnSphere(camera.viewMatrix, (clientX - r.left - CX) / R, (clientY - r.top - CY) / R)
    const q = quatFacing([-toSun[0], -toSun[1], -toSun[2]])
    const p = aim.light.worldPosition
    history.silently(() => setWorldPose(aim.light, { position: [p[0], p[1], p[2]] as any, quaternion: q as any }))
  }
  const startAim = (e: React.PointerEvent<SVGSVGElement>) => {
    const id = activeRef.current
    const light = id && scene ? scene.getNodeById(id) : null
    if (!model?.aimable || !(light instanceof LightNode) || e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    aimRef.current = { light, before: localTrsOf(light), pointerId: e.pointerId }
    aimAt(e.clientX, e.clientY)
  }
  const moveAim = (e: React.PointerEvent<SVGSVGElement>) => {
    if (aimRef.current?.pointerId === e.pointerId) aimAt(e.clientX, e.clientY)
  }
  const endAim = (e: React.PointerEvent<SVGSVGElement>) => {
    const aim = aimRef.current
    if (!aim || aim.pointerId !== e.pointerId) return
    aimRef.current = null
    try { e.currentTarget.releasePointerCapture(e.pointerId) } catch { /* released */ }
    if (pushTransformStep(history, scene, `Aim ${aim.light.name}`, [{ node: aim.light, before: aim.before, after: localTrsOf(aim.light) }]))
      history.rebaseline([aim.light])
  }

  if (!enabled || !model) return null
  const at = (p: { x: number; y: number }, r = R) => `${CX + p.x * r},${CY + p.y * r}`
  // The horizon in runs, solid on the near half and dashed on the far one.
  const runs: { front: boolean; points: string[] }[] = []
  for (const p of model.horizon) {
    const run = runs[runs.length - 1]
    if (!run || run.front !== p.front) runs.push({ front: p.front, points: run ? [run.points[run.points.length - 1], at(p)] : [at(p)] })
    else run.points.push(at(p))
  }
  const sun = model.sun
  const sunX = CX + sun.x * R, sunY = CY + sun.y * R
  // The arrow runs from the sun toward the centre: the way the light travels.
  const len = Math.hypot(sunX - CX, sunY - CY)
  const tipX = len > 1 ? CX + (sunX - CX) * 0.18 : CX, tipY = len > 1 ? CY + (sunY - CY) * 0.18 : CY

  return (
    <div data-cleo-overlay aria-hidden
         className='pointer-events-none absolute z-20 rounded-md border border-border-subtle bg-surface-raised/80 px-2 pb-1.5 pt-1 text-xs text-fg shadow transition-opacity duration-300 motion-reduce:transition-none'
         style={{ left: model.left, top: model.top, opacity: shown ? 1 : 0 }}>
      <div className='max-w-[132px] truncate font-medium'>{model.name}</div>
      <svg ref={svgRef} width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`}
           className={model.aimable && shown ? 'pointer-events-auto cursor-grab active:cursor-grabbing' : undefined}
           onPointerDown={startAim} onPointerMove={moveAim} onPointerUp={endAim} onPointerCancel={endAim}
           onMouseDown={e => { if (model.aimable) e.stopPropagation() }}>
        {model.aimable && <title>Drag the sun to aim the light</title>}
        <defs>
          <marker id='cleo-sun-arrow' viewBox='0 0 10 10' refX='8' refY='5' markerWidth='6' markerHeight='6' orient='auto-start-reverse'>
            <path d='M 0 0 L 10 5 L 0 10 z' fill='#ffd76a' />
          </marker>
        </defs>
        <circle cx={CX} cy={CY} r={R} fill='none' stroke='currentColor' strokeOpacity={0.35} />
        {model.axes.map((a, i) => (
          <line key={i} x1={CX} y1={CY} x2={CX + a.x * R * 0.55} y2={CY + a.y * R * 0.55}
                stroke={AXIS_CSS_COLORS[i]} strokeOpacity={a.front ? 0.8 : 0.35} strokeWidth={1.5} />
        ))}
        {runs.map((run, i) => (
          <polyline key={i} points={run.points.join(' ')} fill='none' stroke='currentColor'
                    strokeOpacity={run.front ? 0.7 : 0.3} strokeDasharray={run.front ? undefined : '3 3'} />
        ))}
        {model.trail.slice(1).map((p, i) => (
          <line key={i} x1={CX + model.trail[i].x * R} y1={CY + model.trail[i].y * R} x2={CX + p.x * R} y2={CY + p.y * R}
                stroke='#ffd76a' strokeWidth={2} strokeLinecap='round' strokeOpacity={0.15 + 0.6 * (i / model.trail.length)} />
        ))}
        <line x1={sunX} y1={sunY} x2={tipX} y2={tipY} stroke='#ffd76a' strokeWidth={1.5} markerEnd='url(#cleo-sun-arrow)' />
        <circle cx={sunX} cy={sunY} r={6} fill='#ffd76a' fillOpacity={sun.front ? 1 : 0.45}
                stroke='#b38a1e' strokeWidth={1} />
      </svg>
      <div className='flex justify-between gap-2 tabular-nums text-muted'>
        <span title='Elevation: how high the sun stands above the horizon'>{model.elevation.toFixed(1)}°</span>
        <span title='Heading: where round the horizon it shines from (0° toward +Z, 90° toward +X)'>{model.heading.toFixed(0)}°</span>
      </div>
    </div>
  )
}
