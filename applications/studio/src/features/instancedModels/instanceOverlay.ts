import { markEditorOwned, type ModelNode, type Scene } from 'cleo'
import { mat4, quat, vec3 } from 'gl-matrix'
import { wireModel } from '../../utils/editorHelpers'

// What the Instanced Model tools draw over the view: a wire box round each selected instance (and round the whole set
// for the node), a ring for the Paint and Erase brush, and the box of the instance Place would put down. Studio's
// own nodes: editor-only (drawn over the scene, unlit), editor-owned and `__editor__`-named (never saved, never an
// undo step, never dirtying the tab), added and changed only through `quietly`.

/** A box in the world: a frame (`T · R · uniform S`) and the half extents and centre of the box in it. */
export interface OverlayBox {
  frame: mat4
  min: ArrayLike<number>
  max: ArrayLike<number>
}

const BOX_LINES = (() => {
  const positions: [number, number, number][] = []
  for (let i = 0; i < 8; i++) positions.push([(i & 1) ? 0.5 : -0.5, (i & 2) ? 0.5 : -0.5, (i & 4) ? 0.5 : -0.5])
  return { positions, indices: [0, 1, 2, 3, 4, 5, 6, 7, 0, 2, 1, 3, 4, 6, 5, 7, 0, 4, 1, 5, 2, 6, 3, 7] }
})()

const RING_LINES = (() => {
  const positions: [number, number, number][] = []
  const indices: number[] = []
  const n = 48
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2
    positions.push([Math.cos(a), 0, Math.sin(a)])
    indices.push(i, (i + 1) % n)
  }
  // A short stalk up the normal, so the ring reads as standing on the surface.
  positions.push([0, 0, 0], [0, 0.25, 0])
  indices.push(n, n + 1)
  return { positions, indices }
})()

/** Colours: a selected instance, the node's whole set, and the brush (Paint green, Erase red, Place the accent). */
export const OVERLAY_COLOR = {
  selected: [1, 0.85, 0.3] as [number, number, number],
  set: [0.55, 0.6, 0.7] as [number, number, number],
  paint: [0.45, 0.95, 0.55] as [number, number, number],
  erase: [1, 0.4, 0.35] as [number, number, number],
  place: [0.7, 0.6, 1] as [number, number, number],
}

export class InstanceOverlay {
  private readonly boxes = new Map<string, ModelNode[]>()
  private ring: ModelNode | null = null
  private ringColor = ''

  constructor(private readonly scene: Scene, private readonly quietly: (fn: () => void) => void) {}

  /** Show `boxes` in the group `group` (the rest of its pool hidden), drawn in `color`. */
  public setBoxes(group: string, boxes: readonly OverlayBox[], color: [number, number, number]): void {
    let pool = this.boxes.get(group)
    if (!pool) this.boxes.set(group, pool = [])
    this.quietly(() => {
      while (pool!.length < boxes.length) {
        const node = markEditorOwned(wireModel(`__editor__instance${group}Box`, BOX_LINES, color))
        node.visible = false
        this.scene.addNode(node)
        pool!.push(node)
      }
      const t = vec3.create(), r = quat.create(), centre = vec3.create()
      for (let i = 0; i < pool!.length; i++) {
        const node = pool![i], box = boxes[i]
        if (!box) { if (node.visible) node.visible = false; continue }
        const s = Math.cbrt(Math.abs(mat4.determinant(box.frame))) || 1
        mat4.getTranslation(t, box.frame)
        mat4.getRotation(r, box.frame)
        quat.normalize(r, r)
        // The box's own centre, turned and scaled into the frame.
        vec3.set(centre, (box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2)
        vec3.transformQuat(centre, centre, r)
        vec3.scaleAndAdd(t, t, centre, s)
        node.setPosition([t[0], t[1], t[2]])
        node.setQuaternion(r)
        node.setScale([Math.max(1e-3, (box.max[0] - box.min[0]) * s), Math.max(1e-3, (box.max[1] - box.min[1]) * s),
                       Math.max(1e-3, (box.max[2] - box.min[2]) * s)])
        if (!node.visible) node.visible = true
      }
    })
  }

  /** The brush ring at `point`, square to `normal`, `radius` across (null hides it). */
  public setRing(point: ArrayLike<number> | null, normal: ArrayLike<number>, radius: number, color: [number, number, number]): void {
    this.quietly(() => {
      const key = color.join(',')
      if (this.ring && this.ringColor !== key) { this.scene.removeNode(this.ring); this.ring = null }
      if (!point) { if (this.ring?.visible) this.ring.visible = false; return }
      if (!this.ring) {
        this.ring = markEditorOwned(wireModel('__editor__instanceBrush', RING_LINES, color))
        this.ringColor = key
        this.scene.addNode(this.ring)
      }
      const q = quat.rotationTo(quat.create(), [0, 1, 0], vec3.normalize(vec3.create(), normal as vec3))
      // Lifted a hair off the surface, so the ring is not lost in it.
      this.ring.setPosition([point[0] + normal[0] * 0.02, point[1] + normal[1] * 0.02, point[2] + normal[2] * 0.02])
      this.ring.setQuaternion(q)
      this.ring.setScale([radius, radius, radius])
      if (!this.ring.visible) this.ring.visible = true
    })
  }

  /** Hide everything (kept for the next show). */
  public hide(): void {
    this.quietly(() => {
      for (const pool of this.boxes.values()) for (const n of pool) if (n.visible) n.visible = false
      if (this.ring?.visible) this.ring.visible = false
    })
  }

  /** Remove every node this overlay made. Safe to call twice. */
  public dispose(): void {
    this.quietly(() => {
      for (const pool of this.boxes.values()) for (const n of pool) { try { this.scene.removeNode(n) } catch { /* gone with the scene */ } }
      if (this.ring) { try { this.scene.removeNode(this.ring) } catch { /* gone with the scene */ } }
    })
    this.boxes.clear()
    this.ring = null
  }
}
