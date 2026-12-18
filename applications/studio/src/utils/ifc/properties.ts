// Each element's property and quantity sets, through the relations that tie them to it, one pass over each kind:
//   - its type's sets first (IfcRelDefinesByType: the IfcWallType every wall of it shares, where BIM tools put the
//     manufacturer, the model and most of what a twin looks up), then its own (IfcRelDefinesByProperties), which win
//     property by property; two sets of one name are merged;
//   - every kind of value with a plain form: a single value, an enumeration and a list (joined), a bounded value (its
//     `.Upper`, `.Lower` and `.SetPoint`), a complex property (its parts as `Name.Part`), every quantity;
//   - the unit of each, by `Set.Property` (units.ts).
// What is not kept (a table value, a reference, a set that cannot be read) is counted in the import report.

import type { ElementProperties, ElementPropertyValue } from 'cleo/elements/elementData'
import { IfcLines, measureOf, refs, text, valueOf } from './lines'
import { IfcUnits, QUANTITY_UNIT } from './units'

export interface ReadProperties {
  properties: (ElementProperties | null)[]
  /** Each property's unit, by `Set.Property`, where it has one. */
  units: Record<string, string>
  /** Each element's type's name (`Basic Wall:Exterior 300`), '' for an element with no type. */
  typeNames: string[]
}

interface PropertySet {
  name: string
  values: Record<string, ElementPropertyValue>
}

/** The value a quantity entity holds its amount in. */
const QUANTITY_VALUE: Record<string, string> = {
  IfcQuantityLength: 'LengthValue', IfcQuantityArea: 'AreaValue', IfcQuantityVolume: 'VolumeValue',
  IfcQuantityCount: 'CountValue', IfcQuantityWeight: 'WeightValue', IfcQuantityTime: 'TimeValue',
  IfcQuantityNumber: 'NumberValue',
}

/** A typed value as plain data: a number, text or on/off; undefined when it has none. */
export function plainValue(v: any): ElementPropertyValue | undefined {
  const measure = measureOf(v)
  const x = valueOf(v)
  if (measure === 'IFCBOOLEAN' || measure === 'IFCLOGICAL') {
    if (x === true || x === 'T' || x === '.T.') return true
    if (x === false || x === 'F' || x === '.F.') return false
    return measure === 'IFCLOGICAL' ? 'UNKNOWN' : undefined
  }
  if (typeof x === 'number') return Number.isFinite(x) ? x : undefined
  if (typeof x === 'boolean') return x
  if (typeof x === 'string') return x === '.T.' ? true : x === '.F.' ? false : x
  return undefined
}

export function readProperties(lines: IfcLines, elementOf: Map<number, number>, elementCount: number): ReadProperties {
  const { issues } = lines
  const units = new IfcUnits(lines)
  const unitOf: Record<string, string> = {}
  const properties: (ElementProperties | null)[] = new Array(elementCount).fill(null)
  const typeNames: string[] = new Array(elementCount).fill('')
  const sets = new Map<number, PropertySet | null>()

  const readProperty = (id: number, prefix: string, setName: string, values: Record<string, ElementPropertyValue>) => {
    const p = lines.get(id)
    if (!p) return
    const name = prefix + text(p.Name)
    if (!name) return
    const kind = lines.typeName(p)
    const put = (key: string, value: any, unit: string) => {
      const v = plainValue(value)
      if (v === undefined) return
      values[key] = v
      if (unit && !(`${setName}.${key}` in unitOf)) unitOf[`${setName}.${key}`] = unit
    }
    const joined = (list: any[]): ElementPropertyValue | undefined => {
      const parts = list.map(plainValue).filter((v): v is ElementPropertyValue => v !== undefined)
      return parts.length === 1 ? parts[0] : parts.length ? parts.map(String).join(', ') : undefined
    }
    switch (kind) {
      case 'IfcPropertySingleValue':
        if (p.NominalValue === null || p.NominalValue === undefined) return
        put(name, p.NominalValue, units.unitOf(p.NominalValue, p.Unit))
        return
      case 'IfcPropertyEnumeratedValue':
      case 'IfcPropertyListValue': {
        const list = (kind === 'IfcPropertyListValue' ? p.ListValues : p.EnumerationValues) ?? []
        const v = joined(Array.isArray(list) ? list : [list])
        if (v === undefined) return
        values[name] = v
        const unit = units.unitOf(Array.isArray(list) ? list[0] : list, p.Unit)
        if (unit && typeof v === 'number' && !(`${setName}.${name}` in unitOf)) unitOf[`${setName}.${name}`] = unit
        return
      }
      case 'IfcPropertyBoundedValue':
        for (const [suffix, value] of [['Upper', p.UpperBoundValue], ['Lower', p.LowerBoundValue], ['SetPoint', p.SetPointValue]] as const) {
          if (value !== null && value !== undefined) put(`${name}.${suffix}`, value, units.unitOf(value, p.Unit))
        }
        return
      case 'IfcComplexProperty':
        for (const part of refs(p.HasProperties)) readProperty(part, `${name}.`, setName, values)
        return
      case 'IfcPhysicalComplexQuantity':
        for (const part of refs(p.HasQuantities)) readProperty(part, `${name}.`, setName, values)
        return
      default: {
        const field = QUANTITY_VALUE[kind]
        if (field) { put(name, p[field], units.unitOf(p[field], p.Unit, QUANTITY_UNIT[kind])); return }
        issues.note('property-not-kept', 'info', 'Properties with no plain value (tables, references) are not kept.', `${setName}.${name}`)
      }
    }
  }

  /** Property or quantity set `id`, read once however many elements share it; null when it holds nothing kept. */
  const readSet = (id: number): PropertySet | null => {
    if (sets.has(id)) return sets.get(id)!
    sets.set(id, null)
    const def = lines.get(id)
    if (!def) {
      issues.note('property-set-unreadable', 'warning', 'Property sets the reader could not read were skipped.', id)
      return null
    }
    const kind = lines.typeName(def)
    const items = kind === 'IfcPropertySet' ? def.HasProperties : kind === 'IfcElementQuantity' ? def.Quantities : null
    if (items === null) {
      issues.note('property-set-kind-not-kept', 'info', 'Predefined property sets (door linings, window panels...) are not kept.', kind || id)
      return null
    }
    const name = text(def.Name) || 'Properties'
    const values: Record<string, ElementPropertyValue> = {}
    for (const item of refs(items)) readProperty(item, '', name, values)
    const set = Object.keys(values).length ? { name, values } : null
    sets.set(id, set)
    return set
  }

  /** Set `set` on element `e`: shared while it is the element's only set of that name, merged into a copy after. */
  const apply = (e: number, set: PropertySet) => {
    const own = (properties[e] ??= {})
    const before = own[set.name]
    own[set.name] = before ? { ...before, ...set.values } : set.values
  }

  // Types first, so an element's own values win.
  for (const relId of lines.ids('IFCRELDEFINESBYTYPE', false)) {
    const rel = lines.get(relId)
    if (!rel) continue
    const targets = refs(rel.RelatedObjects).map(o => elementOf.get(o)).filter((e): e is number => e !== undefined)
    if (!targets.length) continue
    const type = lines.get(valueOf(rel.RelatingType))
    if (!type) continue
    const typeName = text(type.Name)
    const typeSets = refs(type.HasPropertySets).map(readSet).filter((s): s is PropertySet => s !== null)
    for (const e of targets) {
      if (typeName) typeNames[e] = typeName
      for (const set of typeSets) apply(e, set)
    }
  }

  const ownSets = (relId: number, rel: any, defs: number[]) => {
    const targets = refs(rel.RelatedObjects).map(o => elementOf.get(o)).filter((e): e is number => e !== undefined)
    if (!targets.length) return
    for (const def of defs) {
      const set = readSet(def)
      if (set) for (const e of targets) apply(e, set)
    }
    if (!defs.length) issues.note('property-set-unreadable', 'warning', 'Property sets the reader could not read were skipped.', relId)
  }

  // IFC4 lets one relation name a list of sets; the reader drops the list, so those relations are read from the file.
  const lists = new Map<number, any>()
  for (const relId of lines.ids('IFCRELDEFINESBYPROPERTIES', false)) {
    const rel = lines.get(relId)
    if (!rel) continue
    const defs = refs(rel.RelatingPropertyDefinition)
    if (!defs.length && rel.RelatingPropertyDefinition && typeof rel.RelatingPropertyDefinition === 'object') lists.set(relId, rel)
    else ownSets(relId, rel, defs)
  }
  if (lists.size) {
    const raw = lines.rawArguments(lists.keys())
    for (const [relId, rel] of lists) {
      const last = raw.get(relId)?.at(-1) ?? ''
      ownSets(relId, rel, [...last.matchAll(/#(\d+)/g)].map(m => Number(m[1])))
    }
  }

  return { properties, units: unitOf, typeNames }
}
