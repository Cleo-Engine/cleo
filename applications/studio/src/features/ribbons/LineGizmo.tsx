import { useEffect, useMemo, useState } from 'react'
import { LineNode, TrailNode, type Node } from 'cleo'
import LinePointsGizmoView, { type LinePointsTarget } from '@cleo/app-kit/gizmo/LinePointsGizmo'
import type { SnapGrid2D } from '@cleo/app-kit/gizmo/gizmoDrag'
import { useCleoEngine } from '../EngineContext'
import { usePlayback } from '../PlaybackContext'
import { isLockedInCopy } from '../../utils/copyEditing'
import { rectSnapGrid } from '../viewport/snap2D'

/**
 * Studio's handles for the selected Line's points, and a blade Trail's base and tip: app-kit's context-free
 * LinePointsGizmo (see its header), outside Play and outside a template instance.
 */

/** What of `node` has point handles; null for a node with none. */
export function linePointsTarget(node: Node | null | undefined): LinePointsTarget | null {
  if (node instanceof LineNode) return {
    label: 'Line', color: '#fb923c', editable: true, minPoints: 2,
    points: () => node.points,
    setPoints: points => { node.points = points },
    closed: () => node.closed,
  }
  if (node instanceof TrailNode && node.shape === 'blade') return {
    label: 'Blade', color: '#fb923c', editable: false, minPoints: 2,
    points: () => [[...node.base], [...node.tip]],
    setPoints: points => { node.base = points[0]; node.tip = points[1] },
    closed: () => false,
  }
  return null
}

interface Props {
  selectedNodeId: string | null
  viewportRef: React.RefObject<HTMLDivElement>
  /** The 2D drag snap for a drag moving these nodes; null outside 2D. */
  snapFor: (moving: Node[]) => SnapGrid2D | null
  twoD: boolean
}

export default function LineGizmo({ selectedNodeId, viewportRef, snapFor, twoD }: Props) {
  const { instance, editorScene, eventEmitter, editorMode } = useCleoEngine()
  const { isPlayMode } = usePlayback()
  const node = selectedNodeId && editorScene ? editorScene.getNodeById(selectedNodeId) ?? null : null
  const readOnly = editorMode === 'scene' && !!node && isLockedInCopy(node)
  // A trail's shape decides whether it has handles: re-read when the inspector (or an undo) changes it.
  const [shape, setShape] = useState<string | null>(null)
  useEffect(() => {
    const read = () => setShape(node instanceof TrailNode ? node.shape : null)
    read()
    eventEmitter.on('SCENE_CHANGED', read)
    return () => { eventEmitter.off('SCENE_CHANGED', read) }
  }, [eventEmitter, node])
  const target = useMemo(() => linePointsTarget(node), [node, shape])
  return <LinePointsGizmoView instance={instance} bus={eventEmitter} node={node} target={target} twoD={twoD}
    active={!!target && !isPlayMode && !readOnly} viewportRef={viewportRef}
    snapGrid={alt => { const snap = node ? snapFor([node]) : null; return snap ? rectSnapGrid(snap, alt) : null }}
    onEdited={n => eventEmitter.emit('SCENE_CHANGED', { kind: 'component', node: n })} />
}
