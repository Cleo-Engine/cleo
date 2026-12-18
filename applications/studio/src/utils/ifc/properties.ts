// Each element's property and quantity sets, through the relations that tie them to it: one pass over the relations
// rather than one search per element. What is not kept (a set that cannot be read, a property of a kind that has no
// plain value) is counted in the import report.

import type { ElementProperties, ElementPropertyValue } from 'cleo/elements/elementData'
import { IfcLines, refs, text, valueOf } from './lines'

/** A property value as plain data: a number, text or on/off. */
function plainValue(v: any): ElementPropertyValue | undefined {
  const x = valueOf(v)
  if (typeof x === 'number' || typeof x === 'boolean') return x
  if (typeof x === 'string') return x === '.T.' || x === 'T' ? true : x === '.F.' || x === 'F' ? false : x
  return undefined
}

export function readProperties(lines: IfcLines, elementOf: Map<number, number>, elementCount: number): (ElementProperties | null)[] {
  const { issues } = lines
  const properties: (ElementProperties | null)[] = new Array(elementCount).fill(null)
  for (const relId of lines.ids('IFCRELDEFINESBYPROPERTIES', false)) {
    const rel = lines.get(relId)
    if (!rel) continue
    const targets = refs(rel.RelatedObjects).map(o => elementOf.get(o)).filter((e): e is number => e !== undefined)
    if (!targets.length) continue
    const def = lines.get(valueOf(rel.RelatingPropertyDefinition))
    if (!def) { issues.note('property-set-unreadable', 'warning', 'Property sets the reader could not read were skipped.', relId); continue }
    const setName = text(def.Name) || 'Properties'
    const values: Record<string, ElementPropertyValue> = {}
    const items = Array.isArray(def.HasProperties) ? def.HasProperties : Array.isArray(def.Quantities) ? def.Quantities : []
    for (const ref of items) {
      const p = lines.get(valueOf(ref))
      if (!p) continue
      const name = text(p.Name)
      if (!name) continue
      const v = plainValue(p.NominalValue ?? p.LengthValue ?? p.AreaValue ?? p.VolumeValue ?? p.CountValue ?? p.WeightValue ?? p.TimeValue)
      if (v !== undefined) values[name] = v
      else issues.note('property-not-kept', 'info', 'Properties with no single value (lists, tables, ranges) are not kept.', `${setName}.${name}`)
    }
    if (!Object.keys(values).length) continue
    for (const e of targets) (properties[e] ??= {})[setName] = values
  }
  return properties
}
