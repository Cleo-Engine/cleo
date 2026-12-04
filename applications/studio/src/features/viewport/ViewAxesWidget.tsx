import { useEffect, useRef, useState } from 'react'
import type { CleoEngine, Node, Scene } from 'cleo'
import { viewRectOf } from '@cleo/app-kit/engine/viewRect'
import { AXIS_CSS_COLORS } from '@cleo/app-kit/gizmo/gizmoHandles'
import { axisEnds, lookAlongAxis, type AxisEnd } from './viewAxes'
import { editorCameraOf, glideEditorCamera } from './cameraBookmarks'
import { selectionBounds } from './frameNode'
import { actionTargets } from '../sceneInspector/panelSelection'

// The view axes: a small gizmo in the bottom-left corner of the view being edited, showing which way the world's X, Y
// and Z point as the Studio camera sees them, as Blender's and Unity's do. Clicking an axis end glides the camera round
// to look along it from that side (+Y: from above), round the selection, or round the point ahead of it when nothing
// is selected. In a split view it sits in the focused pane, and an orthographic preset pane only shows it.

/** The gizmo's box, and the length of an axis in it. */
export const VIEW_AXES_SIZE = 76
const R = 26
const C = VIEW_AXES_SIZE / 2
const LABELS = ['X', 'Y', 'Z']

interface Props {
  instance: CleoEngine | null
  scene: Scene | null
  viewportRef: React.RefObject<HTMLDivElement>
  /** A 3D scene or template tab, outside Play. */
  enabled: boolean
  selectedNode: string | null
}

interface Model {
  ends: AxisEnd[]
  left: number
  top: number
  /** The camera can be turned from here: Studio's own perspective camera. */
  clickable: boolean
}

export default function ViewAxesWidget({ instance, scene, viewportRef, enabled, selectedNode }: Props) {
  const [model, setModel] = useState<Model | null>(null)
  const selectedRef = useRef(selectedNode)
  selectedRef.current = selectedNode

  useEffect(() => {
    setModel(null)
    if (!enabled) return
    let raf = 0
    let last = ''
    const tick = () => {
      raf = requestAnimationFrame(tick)
      const camera = instance?.scene?.activeCamera?.camera
      const viewport = viewportRef.current
      if (!camera || !viewport) return
      const host = viewport.getBoundingClientRect()
      const rect = viewRectOf(instance, viewport) ?? host
      const ends = axisEnds(camera.viewMatrix)
      const left = Math.round(rect.left - host.left + 8)
      const top = Math.round(rect.bottom - host.top - VIEW_AXES_SIZE - 8)
      const clickable = editorCameraOf(instance)?.camera.type === 'perspective'
      // Drawn again only when it changed: the camera standing still costs nothing.
      const key = `${ends.map(e => `${e.x.toFixed(3)},${e.y.toFixed(3)}`).join(';')}|${left},${top},${clickable}`
      if (key === last) return
      last = key
      setModel({ ends, left, top, clickable })
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [enabled, instance, viewportRef])

  const lookAlong = (end: AxisEnd) => {
    const camera = editorCameraOf(instance)
    if (!camera || camera.camera.type !== 'perspective') return
    const nodes = actionTargets(selectedRef.current)
      .map(id => scene?.getNodeById(id))
      .filter((n): n is Node => !!n)
    const pivot = nodes.length ? selectionBounds(nodes)?.center ?? null : null
    const pose = lookAlongAxis(end.axis, end.sign,
      { position: camera.worldPosition, forward: camera.worldForward, yaw: camera.rotation[1] }, pivot)
    glideEditorCamera(camera, pose)
  }

  if (!enabled || !model) return null
  return (
    <div data-cleo-overlay
         className='group pointer-events-none absolute z-20'
         style={{ left: model.left, top: model.top, width: VIEW_AXES_SIZE, height: VIEW_AXES_SIZE }}>
      <svg width={VIEW_AXES_SIZE} height={VIEW_AXES_SIZE} viewBox={`0 0 ${VIEW_AXES_SIZE} ${VIEW_AXES_SIZE}`} aria-label='View axes'>
        <circle cx={C} cy={C} r={C - 2} className={model.clickable ? 'pointer-events-auto' : undefined}
                fill='rgb(var(--surface-raised))' fillOpacity={0.25}
                onMouseDown={e => e.stopPropagation()} />
        {model.ends.map(end => {
          const color = AXIS_CSS_COLORS[end.axis]
          const x = C + end.x * R, y = C + end.y * R
          const positive = end.sign > 0
          const name = `${positive ? '' : '-'}${LABELS[end.axis]}`
          const from = end.axis === 1 ? (positive ? 'above' : 'below') : `the ${positive ? '+' : '-'}${LABELS[end.axis]} side`
          return (
            <g key={name}
               className={model.clickable ? 'pointer-events-auto cursor-pointer [&:hover>circle]:brightness-125' : undefined}
               onMouseDown={e => { e.stopPropagation(); e.preventDefault() }}
               onClick={() => { if (model.clickable) lookAlong(end) }}>
              {model.clickable && <title>{`${name}: look from ${from}`}</title>}
              {positive && <line x1={C} y1={C} x2={x} y2={y} stroke={color} strokeWidth={2} strokeLinecap='round' />}
              {positive
                ? <circle cx={x} cy={y} r={7.5} fill={color} />
                : <circle cx={x} cy={y} r={6} fill={color} fillOpacity={0.3} stroke={color} strokeWidth={1.2} />}
              {positive && (
                <text x={x} y={y} textAnchor='middle' dominantBaseline='central' fontSize={9} fontWeight={700}
                      fill='rgb(var(--bg))' className='select-none'>{LABELS[end.axis]}</text>
              )}
            </g>
          )
        })}
      </svg>
    </div>
  )
}
