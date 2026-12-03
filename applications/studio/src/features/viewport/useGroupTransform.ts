import { useEffect, useRef } from 'react'
import type { Node, Scene } from 'cleo'
import type { TransformPatch } from '@cleo/app-kit/gizmo/gizmoDrag'
import { useHistory } from '../HistoryContext'
import { actionTargets, selectSet } from '../sceneInspector/panelSelection'
import { isPivotProxy } from './usePivotProxy'
import {
  applyLocalTrs, beginGroupDrag, dragVerb, followPrimary, followersOf, localTrsOf, pushTransformStep, refreshWorld,
  type GroupDrag, type LocalTrs,
} from '../../utils/multiTransform'

// The transform gizmo over a multi-node selection: it drags the primary (the node it hangs on), and every other selected
// node follows (utils/multiTransform), as ONE undo step. With Ctrl held as a move begins, the selection is duplicated
// first and the copies are what moves: the originals stay where they were. That Ctrl is not a fine drag until it is let
// go (app-kit gizmoKeys' FineGate).
//
// The writes are made with recording off and the step is pushed at the end, because the undo recorder diffs one node at
// a time against the snapshot taken when IT was selected: the followers were never selected on their own.

type Emitter = { on(e: string, fn: (...a: any[]) => void): unknown; off(e: string, fn: (...a: any[]) => void): unknown; emit(e: string, ...a: any[]): unknown }

interface Options {
  scene: Scene | null
  emitter: Emitter
  /** Scene or template tab, outside Play: where a selection can be moved as one. */
  enabled: boolean
  duplicateFor: (nodes: readonly Node[]) => Promise<[Node, Node][] | null>
  movable: (node: Node) => boolean
  /** Studio's selected node: with the pivot at the middle, the gizmo hangs on a pivot node instead. */
  selectedNode: string | null
}

interface Session {
  drag: GroupDrag | null
  /** Every node the drag moves, with its local transform when it began (the primary first). */
  moved: { node: Node; before: LocalTrs }[]
  /** Ctrl+move: original → copy, once the copies exist; patches and followers go to the copies from then on. */
  copies: Map<Node, Node> | null
  pending: Promise<void> | null
  batch: boolean
  ended: boolean
  /** The node the selection's primary is (its copy, after a duplicate, is selected as primary). */
  primaryId: string | null
  /** The gizmo is on the selection-pivot node, not on a selected node. */
  pivot: boolean
}

export function useGroupTransform({ scene, emitter, enabled, duplicateFor, movable, selectedNode }: Options) {
  const history = useHistory()
  const sessionRef = useRef<Session | null>(null)
  const live = useRef({ scene, enabled, duplicateFor, movable, history, selectedNode })
  live.current = { scene, enabled, duplicateFor, movable, history, selectedNode }

  useEffect(() => {
    const onStart = (payload?: { nodeId?: string; mode?: GroupDrag['mode']; duplicate?: boolean }) => {
      sessionRef.current = null
      const { scene, enabled, duplicateFor, movable, history, selectedNode } = live.current
      // Only the transform gizmo says which mode it drags in; the box, collision and water handles do not.
      if (!enabled || !scene || !payload?.nodeId || !payload.mode) return
      const primary = scene.getNodeById(payload.nodeId)
      // The pivot at the middle of the selection (usePivotProxy) moves the whole selection; any other node of
      // Studio's own (a collision shape's proxy, a bone's, a socket's) is never a selection.
      const pivot = isPivotProxy(primary)
      if (!primary || (primary.isEditorOwned && !pivot)) return
      const selection = actionTargets(pivot ? selectedNode : primary.id).map(id => scene.getNodeById(id)).filter((n): n is Node => !!n)
      const followers = followersOf(primary, selection, movable)
      const duplicate = !!payload.duplicate && payload.mode === 'position' && (pivot ? followers.length > 0 : movable(primary))
      if (!followers.length && !duplicate) return // one node: the gizmo's own path, recorded as ever

      const subjects = pivot ? followers : [primary, ...followers]
      const session: Session = {
        drag: followers.length ? beginGroupDrag(payload.mode, primary, followers) : null,
        moved: subjects.map(node => ({ node, before: localTrsOf(node) })),
        copies: null, pending: null, batch: duplicate, ended: false,
        primaryId: pivot ? selectedNode : primary.id, pivot,
      }
      sessionRef.current = session
      if (!duplicate) return

      // The copies are made while the drag already runs (copying is asynchronous); until they exist the originals
      // move, then the copies take over where the originals got to and the originals go back.
      history.beginBatch('Duplicate and move')
      session.pending = duplicateFor(subjects).then(pairs => {
        if (!pairs || sessionRef.current !== session) return
        const copies = new Map(pairs)
        history.silently(() => {
          for (const m of session.moved) {
            const copy = copies.get(m.node)
            if (!copy) continue
            applyLocalTrs(copy, localTrsOf(m.node))
            applyLocalTrs(m.node, m.before)
            refreshWorld(copy)
            refreshWorld(m.node)
          }
        })
        session.copies = copies
        session.moved = session.moved.map(m => ({ node: copies.get(m.node) ?? m.node, before: m.before }))
        if (session.drag) {
          const drag = session.drag
          session.drag = {
            ...drag,
            primary: copies.get(drag.primary) ?? drag.primary,
            followers: drag.followers.map(f => ({ ...f, node: copies.get(f.node) ?? f.node })),
          }
        }
        // The gizmo hangs on the copy from here on, so it follows what moves. Mid-drag is fine: the drag keeps its
        // own start pose, and the copy started exactly where the original did. (On the pivot node it stays put.)
        if (!session.ended && !session.pivot) {
          const ids = [...copies.values()].map(n => n.id)
          selectSet(emitter, ids, copies.get(primary)?.id ?? ids[ids.length - 1])
        }
      }).catch(err => console.error('Duplicate and move:', err))
    }

    const onEnd = () => {
      const session = sessionRef.current
      if (!session || session.ended) return
      session.ended = true
      const finish = () => {
        const { scene, history } = live.current
        const label = session.copies ? 'Duplicate and move'
          : `${dragVerb(session.drag?.mode ?? 'position')} ${session.moved.length} nodes`
        pushTransformStep(history, scene, label, session.moved.map(m => ({ node: m.node, before: m.before, after: localTrsOf(m.node) })))
        if (session.batch) history.endBatch()
        history.rebaseline(session.moved.map(m => m.node))
        if (session.copies) {
          const ids = [...session.copies.values()].map(n => n.id)
          const original = session.primaryId ? scene?.getNodeById(session.primaryId) : null
          const primary = (original && session.copies.get(original)) ?? session.moved[0]?.node
          selectSet(emitter, ids, primary?.id ?? null)
        }
        if (sessionRef.current === session) sessionRef.current = null
      }
      if (session.pending) void session.pending.finally(finish)
      else finish()
    }

    emitter.on('GIZMO_DRAG_START', onStart)
    emitter.on('GIZMO_DRAG_END', onEnd)
    return () => {
      emitter.off('GIZMO_DRAG_START', onStart)
      emitter.off('GIZMO_DRAG_END', onEnd)
    }
  }, [emitter])

  /**
   * Apply a gizmo patch when a multi-node or duplicating drag is running: to the primary (or its copy) and every
   * follower, with recording off. False when no such drag runs, for the caller's own single-node path.
   */
  const applyPatch = (nodeId: string, patch: TransformPatch, write: (node: Node, patch: TransformPatch) => void): boolean => {
    const session = sessionRef.current
    const { scene, history } = live.current
    if (!session || session.ended || !scene) return false
    const node = scene.getNodeById(nodeId)
    if (!node) return false
    const target = session.copies?.get(node) ?? node
    history.silently(() => {
      write(target, patch)
      if (session.drag) followPrimary(session.drag)
    })
    return true
  }

  return { applyPatch }
}
