import type { Node, Scene } from 'cleo'
import type { OpHistory } from './sceneNodeOps'

// Locked nodes cannot be picked in the viewport (a click, a box, a right-click go through them to what is behind), so a
// floor or a wall can be worked around without grabbing it. They are still selected from the Scene panel, and move like
// any node then. A node variable, so it is kept with the scene and its templates.

export const LOCK_VAR = '__locked'

/** Whether `node` itself is locked. */
export function isLockedSelf(node: Node): boolean {
  return node.getVariable(LOCK_VAR) === true
}

/** Whether `node` or any node above it is locked: what the viewport's picking asks. */
export function isLocked(node: Node): boolean {
  for (let n: Node | null = node; n; n = n.parent) if (isLockedSelf(n)) return true
  return false
}

/**
 * Lock or unlock nodes, as ONE undo step. Written with recording off and the step pushed whole; `changed` tells Studio
 * (the tree redraws its lock buttons, the tab is marked unsaved).
 */
export function setLocked(nodes: readonly Node[], locked: boolean, history: OpHistory, scene: Scene | null,
                          changed: (node: Node) => void): boolean {
  const targets = nodes.filter(n => isLockedSelf(n) !== locked)
  if (!targets.length) return false
  const ids = targets.map(n => n.id)
  const put = (value: boolean) => {
    for (const [i, id] of ids.entries()) {
      const n = scene?.getNodeById(id) ?? targets[i]
      if (value) n.setVariable(LOCK_VAR, true); else n.removeVariable(LOCK_VAR)
      changed(n)
    }
  }
  history.silently(() => put(locked))
  history.push({
    label: targets.length === 1 ? `${locked ? 'Lock' : 'Unlock'} ${targets[0].name}` : locked ? 'Lock' : 'Unlock',
    undo: () => put(!locked),
    redo: () => put(locked),
  })
  return true
}
