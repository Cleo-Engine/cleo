import { isUINodeType } from 'cleo'
import type { Node, SceneChange } from 'cleo'

/**
 * Which scene changes the UI layer re-renders its element tree for. React owns structure only, and a re-render is
 * followed by a forced write of every element, so it must not run for changes the UI cannot see: a projectile
 * spawned in Play, a light renamed in Studio.
 *
 * Player-safe: names UI nodes by type, never by class (see uiTypes.ts).
 */

/** Whether `node` or anything below it is a UI node. A world-space health bar lives under a character. */
export function subtreeHasUI(node: Node): boolean {
  if (isUINodeType(node.nodeType)) return true
  for (const child of node.children) if (subtreeHasUI(child)) return true
  return false
}

/**
 * Whether `change` alters the UI element tree of the scene the layer last rendered, which has serial
 * `renderedSerial`. `serialOf` gives a scene's serial without the caller holding the scene.
 *
 * - Only structure, visibility and name changes count; everything else is written by the per-frame sync.
 * - A change from a scene other than the rendered one counts: the application may have switched scenes.
 * - A change with no scene is a subtree still being built, outside any scene: it does not.
 * - Visibility and names count for UI nodes only. A hidden character's UI descendants report their own change.
 * - Structure counts when the subtree it moved, added, removed, spawned or despawned holds UI.
 */
export function changeTouchesUI(
  change: SceneChange | undefined,
  renderedSerial: number,
  serialOf: (scene: SceneChange['scene']) => number,
): boolean {
  if (!change) return true
  if (change.kind !== 'structure' && change.kind !== 'visibility' && change.kind !== 'name') return false
  if (change.scene === null) return false
  if (change.scene !== undefined && serialOf(change.scene) !== renderedSerial) return true
  const node = change.node
  if (!node) return true
  if (change.kind === 'structure') return subtreeHasUI(node)
  return isUINodeType(node.nodeType)
}
