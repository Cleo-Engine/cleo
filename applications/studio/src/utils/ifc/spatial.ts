// Which level each element stands on: every element under a level in the model's spatial structure (contained in it,
// or aggregated into something that is) belongs to it. A level is a building's storey, or, in IFC4X3's
// infrastructure, a facility's part (a bridge's deck, a road's carriageway); a facility with no parts is its own level.
// With more than one building or facility, each level is named after its own (`Tower A › Level 3`).

import type { IfcLines } from './lines'
import { text } from './lines'

export interface IfcSpatialNode { expressID: number; type: string; children: IfcSpatialNode[] }

export interface Storeys {
  /** Each level's name, in the order the structure lists them. */
  names: string[]
  /** Each element's level, an index into `names`; -1 for none. */
  of: number[]
}

const LEVELS = new Set([
  'IFCBUILDINGSTOREY', 'IFCFACILITYPART', 'IFCFACILITYPARTCOMMON', 'IFCBRIDGEPART', 'IFCROADPART', 'IFCRAILWAYPART', 'IFCMARINEPART',
])
const FACILITIES = new Set(['IFCBUILDING', 'IFCFACILITY', 'IFCBRIDGE', 'IFCROAD', 'IFCRAILWAY', 'IFCMARINEFACILITY'])

const kindOf = (n: IfcSpatialNode) => String(n.type).toUpperCase()

function hasLevel(n: IfcSpatialNode): boolean {
  return (n.children ?? []).some(c => LEVELS.has(kindOf(c)) || hasLevel(c))
}

export async function readStoreys(lines: IfcLines, elementOf: Map<number, number>, elementCount: number): Promise<Storeys> {
  const names: string[] = []
  const of = new Array<number>(elementCount).fill(-1)
  let root: IfcSpatialNode | null = null
  try {
    root = await lines.api.properties.getSpatialStructure(lines.model)
  } catch {
    lines.issues.note('no-spatial-structure', 'warning', 'The model\'s spatial structure could not be read, so no element has a level.')
    return { names, of }
  }
  if (!root) return { names, of }

  // How many buildings and facilities hold elements: with more than one, each level is named after its own.
  let facilities = 0
  const holds = (n: IfcSpatialNode): boolean => elementOf.has(n.expressID) || (n.children ?? []).some(holds)
  const count = (n: IfcSpatialNode) => { if (FACILITIES.has(kindOf(n)) && holds(n)) facilities++; for (const c of n.children ?? []) count(c) }
  count(root)
  const facilityLevels = new Set<number>()
  const nameOf = (n: IfcSpatialNode, fallback: string) => text(lines.get(n.expressID)?.Name) || fallback

  const walk = (n: IfcSpatialNode, current: number, facility: string) => {
    let here = current
    const kind = kindOf(n)
    if (FACILITIES.has(kind)) {
      facility = nameOf(n, `${kind.slice(3, 4)}${kind.slice(4).toLowerCase()}`)
      if (!hasLevel(n)) { here = names.length; facilityLevels.add(here); names.push(facility) }
    } else if (LEVELS.has(kind)) {
      here = names.length
      const name = nameOf(n, `Level ${names.length + 1}`)
      names.push(facilities > 1 && facility ? `${facility} › ${name}` : name)
    }
    const e = elementOf.get(n.expressID)
    if (e !== undefined && here >= 0) of[e] = here
    for (const c of n.children ?? []) walk(c, here, facility)
  }
  walk(root, -1, '')
  // A facility with no parts is its own level only when something stands in it (an empty building is no level).
  const used = new Set(of)
  const keep = names.map((_, i) => used.has(i) || !facilityLevels.has(i))
  if (keep.every(Boolean)) return { names, of }
  const index: number[] = []
  const kept: string[] = []
  keep.forEach((k, i) => { index[i] = k ? kept.push(names[i]) - 1 : -1 })
  return { names: kept, of: of.map(s => (s >= 0 ? index[s] : -1)) }
}
