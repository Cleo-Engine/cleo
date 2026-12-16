import type { GizmoMode } from '@cleo/app-kit/gizmo/types'

// What the 2D view's gizmo may do to a node. The 2D world's rectangles (a tilemap's cells, a room, a 2D camera's view,
// a 2D body's box, a 2D trigger's box) are world-aligned and sized by their own fields, whatever the node's rotation
// and scale: turning or scaling one would change nothing the application uses, or worse, only how it looks. So the
// gizmo offers Move alone for them, and says why on the greyed-out modes. A Collider 2D or a Light Occluder 2D shaped
// as a circle, capsule or polygon is the exception: its outline turns and scales with the node, so it does all three.

export type BlockedModes = Partial<Record<GizmoMode, string>>

export interface CapsNode {
  nodeType: string
  name?: string
  /** A Collider 2D's or Light Occluder 2D's outline: anything but a box turns and scales. */
  shape?: string
}

const KIND: Record<string, string> = {
  tilemap: 'A tilemap',
  room2D: 'A room',
  camera2D: 'A Camera 2D',
  characterBody2D: 'A Character Body 2D',
  body2D: 'A Collider 2D',
  lightOccluder2D: 'A Light Occluder 2D',
  trigger: 'A 2D trigger',
}

const SIZE_FIELD: Record<string, string> = {
  tilemap: 'its cell size',
  room2D: 'its Size',
  camera2D: 'its Zoom',
  characterBody2D: 'its Size',
  body2D: 'its Size',
  lightOccluder2D: 'its Size',
  trigger: 'its Size',
}

/**
 * The gizmo modes the 2D view refuses `node`, each with the reason shown on its button; empty when all are allowed.
 * A Trigger is a 2D box only in a 2D scene (`sceneIs2D`); in a 3D one it turns and scales like any volume.
 */
export function transformCaps2D(node: CapsNode | null | undefined, sceneIs2D = true): BlockedModes {
  const kind = node ? KIND[node.nodeType] : undefined
  if (!node || !kind || (node.nodeType === 'trigger' && !sceneIs2D)) return {}
  if ((node.nodeType === 'body2D' || node.nodeType === 'lightOccluder2D') && node.shape && node.shape !== 'box') return {}
  return {
    rotation: `${kind} stays square to the 2D world: it does not turn`,
    scale: `${kind} is sized by ${SIZE_FIELD[node.nodeType]}, not by scale${node.nodeType === 'tilemap' ? '' : ': drag its grips'}`,
  }
}

/** The modes refused to any of `nodes` (a selection moves, turns and scales together). */
export function transformCaps2DOf(nodes: Iterable<CapsNode | null | undefined>, sceneIs2D = true): BlockedModes {
  const out: BlockedModes = {}
  for (const node of nodes) {
    const caps = transformCaps2D(node, sceneIs2D)
    for (const mode of Object.keys(caps) as GizmoMode[]) out[mode] ??= caps[mode]
  }
  return out
}

/** The mode the gizmo shows: `mode`, or Move when the selection refuses it. */
export function effectiveGizmoMode2D(mode: GizmoMode, blocked: BlockedModes): GizmoMode {
  return blocked[mode] ? 'position' : mode
}
