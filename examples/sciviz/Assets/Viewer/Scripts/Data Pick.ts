import { Input, type Node } from 'cleo'
import { drawsSomething } from '@/Prefabs/Common Controls/Core/Scripts/Framing'

/** The node types that hold the data: what the probe reads and a label pins to. */
export const DATA_TYPES: ReadonlySet<string> = new Set(['volumeScan', 'pointCloud', 'splats'])

/** Where the pointer meets the data. */
export interface DataHit {
  node: Node
  point: [number, number, number]
  distance: number
  /** Which point of a point cloud. */
  instance?: number
}

/** Whether `node` holds data the tools read. */
export function isDataNode(node: Node): boolean {
  return DATA_TYPES.has(node.nodeType) && drawsSomething(node)
}

/** The data nodes of a scene, in tree order. */
export function dataNodes(root: Node | null): Node[] {
  const out: Node[] = []
  const walk = (node: Node) => {
    if (isDataNode(node)) out.push(node)
    for (const child of node.children) walk(child)
  }
  if (root) walk(root)
  return out
}

/** The nearest data under the pointer, or null (over UI, outside the view, or over nothing). */
export function pickData(): DataHit | null {
  const mouse = Input.mouse
  if (mouse.overUI || !mouse.overCanvas) return null
  const hit = mouse.pick({ filter: (n: Node) => n.visible && isDataNode(n) })
  if (!hit) return null
  return { node: hit.node, point: [hit.point[0], hit.point[1], hit.point[2]], distance: hit.distance, instance: hit.instance }
}
