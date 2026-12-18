// Which storey each element stands on: every element under a storey in the model's spatial structure (contained in it,
// or aggregated into something that is) belongs to it.

import type { IfcLines } from './lines'
import { text } from './lines'

export interface IfcSpatialNode { expressID: number; type: string; children: IfcSpatialNode[] }

export interface Storeys {
  /** Each storey's name, in the order the structure lists them. */
  names: string[]
  /** Each element's storey, an index into `names`; -1 for none. */
  of: number[]
}

export async function readStoreys(lines: IfcLines, elementOf: Map<number, number>, elementCount: number): Promise<Storeys> {
  const names: string[] = []
  const of = new Array<number>(elementCount).fill(-1)
  let root: IfcSpatialNode | null = null
  try {
    root = await lines.api.properties.getSpatialStructure(lines.model)
  } catch {
    lines.issues.note('no-spatial-structure', 'warning', 'The model\'s spatial structure could not be read, so no element has a storey.')
    return { names, of }
  }
  const walk = (n: IfcSpatialNode, current: number) => {
    let here = current
    if (String(n.type).toUpperCase() === 'IFCBUILDINGSTOREY') {
      here = names.length
      names.push(text(lines.get(n.expressID)?.Name) || `Storey ${names.length + 1}`)
    }
    const e = elementOf.get(n.expressID)
    if (e !== undefined && here >= 0) of[e] = here
    for (const c of n.children ?? []) walk(c, here)
  }
  if (root) walk(root, -1)
  return { names, of }
}
