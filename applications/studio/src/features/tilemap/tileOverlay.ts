import { Geometry, Material, Model, ModelNode, TILE_NONE, TILE_SOLID, cellCorners, isEditorOwnedName, markEditorOnly } from 'cleo'
import type { GridSpec, Node, Scene } from 'cleo'
import { tileCollisionLines } from './tileCollisionLines'

// What Tilemap mode draws over a map: the brush's footprint under the cursor, the shape a Line, Rectangle, Select or
// Room drag will make, and the selected cells. All of it is line segments in the map's own plane (x right, y up, the
// map's origin at 0), drawn by one editor-only node per overlay that is reused while it has room.

/** Line segments in a map's plane, flat: x0, y0, x1, y1, x0, y0, ... */
export type Segments = number[]

/** Past this many cells on a grid that is not orthogonal, only the cells on the set's edge are outlined. */
const EACH_CELL_MAX = 4096

/**
 * The outline of a set of cells, in the map's own space: on an orthogonal grid the edges of the region they make
 * (runs joined, so a rectangle is four lines however big), on the others each cell's own outline.
 */
export function cellsOutline(grid: Required<GridSpec>, cells: readonly (readonly [number, number])[]): Segments {
  if (!cells.length) return []
  const keys = new Set<string>()
  let minCol = Infinity, minRow = Infinity, maxCol = -Infinity, maxRow = -Infinity
  for (const [c, r] of cells) {
    keys.add(`${c},${r}`)
    if (c < minCol) minCol = c
    if (c > maxCol) maxCol = c
    if (r < minRow) minRow = r
    if (r > maxRow) maxRow = r
  }
  const out: Segments = []
  if (grid.kind === 'orthogonal') {
    const lines = tileCollisionLines((c, r) => (keys.has(`${c},${r}`) ? TILE_SOLID : TILE_NONE),
      { minCol, minRow, maxCol, maxRow }, grid.cellWidth, grid.cellHeight).solid
    for (let i = 0; i < lines.indices.length; i += 2) {
      const a = lines.positions[lines.indices[i]], b = lines.positions[lines.indices[i + 1]]
      out.push(a[0], a[1], b[0], b[1])
    }
    return out
  }
  const inside = (c: number, r: number) => keys.has(`${c},${r}`)
  const corners = new Float32Array(12)
  for (const [c, r] of cells) {
    if (cells.length > EACH_CELL_MAX && inside(c - 1, r) && inside(c + 1, r) && inside(c, r - 1) && inside(c, r + 1)) continue
    const at = cellCorners(grid, c, r, corners)
    const n = grid.kind === 'hexagonal' ? 6 : 4
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n
      out.push(at[i * 2], at[i * 2 + 1], at[j * 2], at[j * 2 + 1])
    }
  }
  return out
}

/** Whether `root` is among `node`'s ancestors: false for a node stranded under a root a parse swapped out. */
function isUnder(node: Node, root: Node): boolean {
  for (let n = node.parent; n; n = n.parent) if (n === root) return true
  return false
}

export interface OverlayHost {
  scene: () => Scene | null
  /** Studio's bracket that keeps a change out of the undo history and the unsaved mark. */
  withoutDirty: <T>(fn: () => T) => T
}

/**
 * One overlay's lines: a scene node named with the __editor__ prefix (out of selection, the scene tree and every
 * serialization), marked editor-only (drawn in the overlay layer the post chain never sees). Built, swapped, shown and
 * hidden under `withoutDirty`, so none of it is an undo step that would clear the redo stack between strokes; swapped
 * with the synchronous `removeNode`, never `remove()`, which leaves the detach to a later frame outside the bracket.
 *
 * The node keeps a fixed number of segments, the unused ones folded to nothing, and is rebuilt only when a shape needs
 * more, or when the scene's root was swapped from under it (openScene parses INTO the same Scene).
 */
export class LineOverlay {
  private node: ModelNode | null = null
  private capacity = 0

  /** `name` is the node's whole name, with the __editor__ prefix. */
  constructor(private readonly name: string, private readonly color: [number, number, number], private readonly host: OverlayHost) {
    if (!isEditorOwnedName(name)) throw new Error(`an overlay's node must be named as editor chrome: ${name}`)
  }

  /** Draw `segments` on the plane through `origin`, lifted `lift` toward the view. Nothing to draw hides it. */
  show(segments: Segments, origin: ArrayLike<number>, lift = 0.02): void {
    const count = segments.length / 4
    if (!count) { this.hide(); return }
    const node = this.ensure(count)
    if (!node) return
    const geometry = node.model.geometry
    // Written in place: `positions` is the geometry's live buffer. Re-uploaded in the layout the node packed it with
    // (`vertexAttributes`), never a fixed list: the Basic material packs only position + uv, and a wider write
    // overflows the buffer under WebGPU.
    const positions = geometry.positions
    positions.fill(0)
    for (let i = 0; i < count; i++) {
      positions[i * 6] = segments[i * 4]
      positions[i * 6 + 1] = segments[i * 4 + 1]
      positions[i * 6 + 3] = segments[i * 4 + 2]
      positions[i * 6 + 4] = segments[i * 4 + 3]
    }
    if (node.initialized) node.model.mesh.updateVertexData(geometry.getData([...node.vertexAttributes]))
    node.setPosition([origin[0], origin[1], (origin[2] ?? 0) + lift])
    this.setShown(node, true)
  }

  hide(): void {
    if (this.node) this.setShown(this.node, false)
  }

  /** `visible` is an unconditional structural emit (it re-traverses every live Scene): written only on a change. */
  private setShown(node: ModelNode, shown: boolean): void {
    const { withoutDirty } = this.host
    if (node.visible !== shown) withoutDirty(() => { node.visible = shown })
  }

  /** Take the node out of its scene (leaving the mode, or the scene changing). */
  dispose(): void {
    const node = this.node
    this.node = null
    this.capacity = 0
    const editorScene = this.host.scene()
    if (node && editorScene) this.host.withoutDirty(() => editorScene.removeNode(node))
  }

  private ensure(count: number): ModelNode | null {
    const editorScene = this.host.scene()
    if (!editorScene) return null
    const current = this.node
    if (current && count <= this.capacity && isUnder(current, editorScene.root)) return current
    const capacity = Math.max(16, 2 ** Math.ceil(Math.log2(count)))
    return this.host.withoutDirty(() => {
      if (current) editorScene.removeNode(current)
      const positions: [number, number, number][] = []
      const indices: number[] = []
      for (let i = 0; i < capacity * 2; i++) { positions.push([0, 0, 0]); indices.push(i) }
      // Normals and uvs only to satisfy the vertex layout (see editorHelpers' lineGeometry).
      const geometry = new Geometry(positions, positions.map(() => [0, 0, 1] as [number, number, number]),
        positions.map(() => [0, 0] as [number, number]), [], [], indices, false)
      const node = new ModelNode(this.name,
        new Model(geometry, Material.Basic({ color: this.color }, { wireframe: true, castShadow: false })))
      markEditorOnly(node)
      node.visible = false
      editorScene.addNode(node)
      this.node = node
      this.capacity = capacity
      return node
    })
  }
}
