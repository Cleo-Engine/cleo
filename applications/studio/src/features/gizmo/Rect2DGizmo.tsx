import { useMemo } from 'react'
import { Camera2DNode, SpriteNode, type Node } from 'cleo'
import RectGizmoView from '@cleo/app-kit/gizmo/RectGizmo'
import { rectGuides } from '@cleo/app-kit/gizmo/rectGizmoMath'
import type { SnapGrid2D } from '@cleo/app-kit/gizmo/gizmoDrag'
import { useCleoEngine } from '../EngineContext'
import { usePlayback } from '../PlaybackContext'
import { isLockedInCopy } from '../../utils/copyEditing'
import { rectSnapGrid } from '../viewport/snap2D'
import { guideRects, rect2DTargets } from './rect2DTargets'

/**
 * Studio's rect grips in the 2D view (app-kit RectGizmo): on the selected room, Collider 2D, Character Body 2D, 2D
 * trigger and Camera 2D (frame and dead zone) always, as box volumes show theirs in 3D, and on a sprite in Scale mode.
 * Outside Play and outside a template instance. Every change announces SCENE_CHANGED, so the inspector follows.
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
  const targets = useMemo(() => twoD ? rect2DTargets(node, { mode: gizmoMode, sceneIs2D }) : [],
    [node, gizmoMode, sceneIs2D, twoD])

  return <RectGizmoView instance={instance} bus={eventEmitter} node={node} targets={targets}
    active={twoD && !!node && !isPlayMode && !readOnly && targets.length > 0} viewportRef={viewportRef}
    snapGrid={alt => { const snap = node ? snapFor([node]) : null; return snap ? rectSnapGrid(snap, alt) : null }}
    guides={() => node && editorScene ? rectGuides(guideRects(editorScene.root, node, sceneIs2D)) : { x: [], y: [] }}
    onEdited={n => eventEmitter.emit('SCENE_CHANGED', { kind: editKind(n), node: n })} />
}
