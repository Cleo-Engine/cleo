import { useEffect, useMemo, useState } from 'react'
import { Camera2DNode, Shape2DNode, SpriteNode, type Node } from 'cleo'
import RectGizmoView from '@cleo/app-kit/gizmo/RectGizmo'
import PointsGizmoView from '@cleo/app-kit/gizmo/PointsGizmo'
import { rectGuides } from '@cleo/app-kit/gizmo/rectGizmoMath'
import type { SnapGrid2D } from '@cleo/app-kit/gizmo/gizmoDrag'
import { useCleoEngine } from '../EngineContext'
import { usePlayback } from '../PlaybackContext'
import { isLockedInCopy } from '../../utils/copyEditing'
import { rectSnapGrid } from '../viewport/snap2D'
import { guideRects, polygonPointsTarget, rect2DTargets } from './rect2DTargets'

/**
 * Studio's rect grips in the 2D view (app-kit RectGizmo): on the selected room, Collider 2D, Character Body 2D, 2D
 * trigger and Camera 2D (frame and dead zone) always, as box volumes show theirs in 3D, and on a sprite (and a polygon
 * Collider 2D's corners' box) in Scale mode. A polygon Collider 2D's corners have their own grips (app-kit
 * PointsGizmo). Outside Play and outside a template instance. Every change announces SCENE_CHANGED, so the inspector
 * follows.
 */

interface Props {
  selectedNodeId: string | null
  viewportRef: React.RefObject<HTMLDivElement>
  /** The 2D drag snap for a drag moving these nodes (EngineViewport's, from the grid on screen); null outside 2D. */
  snapFor: (moving: Node[]) => SnapGrid2D | null
  /** The view is the 2D one. */
  twoD: boolean
}

/** What a change to each kind of node is, for the undo label. */
const editKind = (node: Node) => node instanceof Camera2DNode ? 'camera' : node instanceof SpriteNode ? 'transform' : 'component'

export default function Rect2DGizmo({ selectedNodeId, viewportRef, snapFor, twoD }: Props) {
  const { instance, editorScene, eventEmitter, editorMode, gizmoMode } = useCleoEngine()
  const { isPlayMode } = usePlayback()

  const node = selectedNodeId && editorScene ? editorScene.getNodeById(selectedNodeId) ?? null : null
  const readOnly = editorMode === 'scene' && !!node && isLockedInCopy(node)
  const sceneIs2D = editorScene?.dimension === '2D'
  // A Collider 2D's shape picks its grips: re-read when the inspector (or an undo) changes it.
  const [shape, setShape] = useState(node instanceof Shape2DNode ? node.shape : null)
  useEffect(() => {
    const read = () => setShape(node instanceof Shape2DNode ? node.shape : null)
    read()
    eventEmitter.on('SCENE_CHANGED', read)
    return () => { eventEmitter.off('SCENE_CHANGED', read) }
  }, [eventEmitter, node])
  const targets = useMemo(() => twoD ? rect2DTargets(node, { mode: gizmoMode, sceneIs2D }) : [],
    [node, gizmoMode, sceneIs2D, twoD, shape])
  const corners = useMemo(() => twoD ? polygonPointsTarget(node) : null, [node, twoD, shape])
  const live = twoD && !!node && !isPlayMode && !readOnly
  const snapGrid = (alt: boolean) => { const snap = node ? snapFor([node]) : null; return snap ? rectSnapGrid(snap, alt) : null }
  const edited = (n: Node) => eventEmitter.emit('SCENE_CHANGED', { kind: editKind(n), node: n })

  return <>
    <RectGizmoView instance={instance} bus={eventEmitter} node={node} targets={targets}
      active={live && targets.length > 0} viewportRef={viewportRef} snapGrid={snapGrid}
      guides={() => node && editorScene ? rectGuides(guideRects(editorScene.root, node, sceneIs2D)) : { x: [], y: [] }}
      onEdited={edited} />
    <PointsGizmoView instance={instance} bus={eventEmitter} node={node} target={corners}
      active={live && !!corners} viewportRef={viewportRef} snapGrid={snapGrid} onEdited={edited} />
  </>
}
