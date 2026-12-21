import { Raycaster, SpriteNode, Vec, stampCovers, type CleoEngine, type Node, type Scene, type TilemapNode } from 'cleo'
import { pickedByIcon } from '../../utils/viewportPick'
import { spriteDrawnAt } from '../../utils/spriteAlphaPick'
import { isLocked } from '../../utils/nodeLock'
import { pickTarget } from '../../utils/copyEditing'

// What a click in the scene or template viewport selects, for the click itself and for the hover card
// (NodeHoverCard.tsx), so the card always names what a click there would select.

/** What {@link pickNodeAt} found: the node (null for empty space), and the instance hit when it is an Instanced Model. */
export interface ViewportPick {
  node: Node | null
  instance: { nodeId: string; index: number } | null
}

type Ray = { origin: Vec.vec3; direction: Vec.vec3 }

/**
 * The landscape or tilemap under a ray, or null: the pick for the two node types the generic raycaster skips. A
 * tilemap only counts when the cell under the cursor holds a tile: its plane is infinite, so any plane hit would make
 * deselecting impossible in a 2D scene.
 */
export function pickGroundNode(scene: Scene, ray: Ray): Node | null {
  let best: Node | null = null
  let bestDistance = Infinity

  for (const landscape of Array.from(scene.landscapes) as any[]) {
    if (!landscape.visible || isLocked(landscape)) continue
    const point = landscape.terrain?.raycast(ray.origin, ray.direction)
    if (!point) continue
    const distance = Vec.vec3.distance(ray.origin, point)
    if (distance < bestDistance) { bestDistance = distance; best = landscape }
  }

  // A template's tilemap shown stamped (TilemapNode.editorStamp) first, so a click on a house selects the house
  // rather than the map it is stamped onto: it is hit where its cells land on its host's grid.
  const tilemaps = (Array.from(scene.tilemaps) as TilemapNode[]).sort((a, b) => Number(!!b.editorStamp) - Number(!!a.editorStamp))
  for (const node of tilemaps) {
    if (!node.visible || isLocked(node)) continue
    const stamp = node.editorStamp
    const plane = stamp ? stamp.host : node
    const dz = ray.direction[2]
    if (Math.abs(dz) < 1e-6) continue
    const t = (plane.worldPosition[2] - ray.origin[2]) / dz
    if (t <= 0 || t >= bestDistance) continue
    const x = ray.origin[0] + ray.direction[0] * t
    const y = ray.origin[1] + ray.direction[1] * t
    plane.tilemap.setOrigin(plane.worldPosition)
    const [col, row] = plane.tilemap.worldToCell(x, y)
    const painted = stamp
      ? stampCovers(node.tilemap, stamp.anchor, col, row)
      : node.tilemap.layers.some((_, i) => node.tilemap.getTile(i, col, row) !== null)
    if (painted) { bestDistance = t; best = node }
  }

  return best
}

/**
 * The node a click at (`x`, `y`) of the view selects (CSS pixels from the top-left of the view the active camera draws
 * into, `width` by `height`): null for empty space, undefined when there is no camera to pick through or the pointer is
 * on a crowd's "+n" badge (it fans out under the pointer, and its icons are clicked then). In scene mode a placed
 * template copy behaves as one object: a hit on any of its children is its root, unless its Editable Children is on,
 * or the copy (or a part of it) is `selected` already: then the part itself (copyEditing.ts pickTarget).
 */
export function pickNodeAt(instance: CleoEngine, scene: Scene, mode: string, x: number, y: number, width: number, height: number,
  selected?: Node | null): ViewportPick | undefined {
  const camera = instance.scene?.activeCamera?.camera
  if (!camera) return undefined
  const asPicked = (node: Node) => (mode === 'scene' ? pickTarget(node, selected) : node)
  // A viewport icon first: icons draw over the scene, so the one under the pointer is what was clicked. It is how a
  // volume, the sky, a light or a sound is picked (utils/viewportPick.ts). A locked node (utils/nodeLock.ts) is never
  // picked: the click goes through to what is behind it.
  const icon = instance.renderer.editorIconAt(x, y, camera)
  if (icon && !(icon.owner && isLocked(icon.owner))) return icon.owner ? { node: asPicked(icon.owner), instance: null } : undefined
  const ray = Raycaster.screenToRay(x, y, width, height, camera)
  // Never a gizmo (the gizmo has its own grab raycast), nor the nodes picked only through their icons, nor the scene's
  // root: a plain node picks by a metre's box round its origin, and a template's tab has its template there, under
  // the root's box, which took every click on its middle.
  const nodes = Array.from(scene.nodes).filter(n => n !== scene.root && !(n as any).isGizmo && !pickedByIcon(n) && !isLocked(n))
  // A sprite is hit only where its image is drawn (utils/spriteAlphaPick.ts): its empty corners click through.
  const hit = Raycaster.raycast(ray, nodes)
    .find(h => !(h.node instanceof SpriteNode) || spriteDrawnAt(h.node, ray.origin, ray.direction, camera))
  if (hit) return { node: asPicked(hit.node), instance: hit.instance !== undefined ? { nodeId: hit.node.id, index: hit.instance } : null }
  // Nothing ordinary was hit. Terrain and tilemaps are deliberately skipped by Raycaster.raycast (a terrain has its
  // own analytic picker; a tilemap's box spans everything it has ever painted), so they get their own pass here.
  return { node: pickGroundNode(scene, ray), instance: null }
}
