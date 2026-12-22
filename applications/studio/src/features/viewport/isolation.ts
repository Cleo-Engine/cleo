import { isEditorOnlyNode, type Node, type Scene } from 'cleo'

// Isolate (Shift+H): only the selection is drawn, with the scene's lights and environment, until isolation ends (Shift+H
// again, the viewport's isolate chip, another scene, Play). Everything else that draws is hidden in Studio, as H hides
// it: node visibility is Studio's view and never saved, so nothing of it reaches the scene file or an application.

const DRAWN_TYPES = new Set(['model', 'cloth', 'sprite', 'animatedSprite', 'particleSystem', 'spriteEffect', 'decal', 'landscape',
  'tilemap', 'waterVolume', 'fluidVolume', 'pointCloud', 'splats', 'volumeScan', 'mapTiles'])

interface Isolation { scene: Scene; hidden: Node[]; roots: string[] }

let current: Isolation | null = null
const listeners = new Set<() => void>()
const notify = () => { for (const l of [...listeners]) l() }

/** Whether isolation is on (in `scene`, when given). */
export function isIsolated(scene?: Scene | null): boolean {
  return !!current && (!scene || current.scene === scene)
}

export function subscribeIsolation(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/**
 * The nodes isolating `roots` hides: every node that draws (a model, a sprite, an effect, a landscape...) outside them,
 * other than their ancestors (which carry them), and not already hidden. A light, a sound or the sky draws nothing of
 * its own here and stays. Pure, for the test.
 */
export function nodesToHide(scene: Scene, roots: readonly Node[]): Node[] {
  const keep = new Set(roots)
  const above = new Set<Node>()
  for (const r of roots) for (let p = r.parent; p; p = p.parent) above.add(p)
  const out: Node[] = []
  const walk = (n: Node) => {
    if (keep.has(n) || n.isEditorOwned || isEditorOnlyNode(n)) return
    if (!above.has(n) && DRAWN_TYPES.has(n.nodeType)) {
      if (n.authoredVisible) out.push(n)
      return
    }
    for (const c of n.children) walk(c)
  }
  walk(scene.root)
  return out
}

/**
 * Show only `roots` (and the scene's lights and environment). `quietly` runs the visibility writes so they neither mark
 * the tab unsaved nor become undo steps (Studio's withoutDirty + history.silently). Ends an isolation already on.
 */
export function isolate(scene: Scene, roots: readonly Node[], quietly: (fn: () => void) => void): void {
  endIsolation(quietly)
  if (!roots.length) return
  const hidden = nodesToHide(scene, roots)
  quietly(() => { for (const n of hidden) n.visible = false })
  current = { scene, hidden, roots: roots.map(r => r.id) }
  notify()
}

/** Show again everything isolation hid (what is still in the scene and still hidden). */
export function endIsolation(quietly: (fn: () => void) => void): void {
  const was = current
  if (!was) return
  current = null
  quietly(() => { for (const n of was.hidden) if (!n.authoredVisible && n.scene === was.scene) n.visible = true })
  notify()
}
