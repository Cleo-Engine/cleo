import { TriggerNode, type Node } from 'cleo'
import { viewportIconKindOf } from './viewportIconKinds'

// What a click in the viewport may pick through the world (Raycaster) and what only through its icon.
//
// A node with a viewport icon is picked by that icon (Renderer.editorIconAt) and never by its box: a GI volume or a
// fog volume encloses the room it serves, the sky atmosphere and the clouds a box a kilometre wide, a light or a
// sound an invisible metre, and each swallowed the clicks aimed at what it surrounds (clicking the sky never
// deselected). The engine's own pick boxes stay as they are for an application's Mouse.pick, which has no icons.

/**
 * Whether the viewport picks `node` only through its icon: every node type that has one (utils/viewportIconKinds),
 * but a 2D scene's trigger, whose box frame is its handle, and an Instanced Model, whose instances are picked as they
 * are drawn (its badge is a handle on the whole set as well).
 */
export function pickedByIcon(node: Node): boolean {
  if (!viewportIconKindOf(node)) return false
  if (node.nodeType === 'instancedModel') return false
  return !(node instanceof TriggerNode && node.is2D)
}
