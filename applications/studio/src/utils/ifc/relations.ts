// What an element is besides its own attributes, through the relations that tie it to other things:
//   - its type (IfcRelDefinesByType): the type object every element of it shares;
//   - its materials (IfcRelAssociatesMaterial): a material, or the materials of its layer, profile or constituent set,
//     or of a list; its type's when it has none of its own;
//   - its classifications (IfcRelAssociatesClassification): each reference as `System:Code` (`Uniclass 2015:Pr_20_93`),
//     its type's when it has none of its own;
//   - the systems it belongs to (IfcRelAssignsToGroup to an IfcSystem: a distribution system, a circuit, a zone).
// Each element's list is shared with every element with the same list, so a column of thousands holds a few arrays.

import { IfcLines, refs, text, valueOf } from './lines'

/** Each type object's elements (type line → element indices). */
export function readTypeLinks(lines: IfcLines, elementOf: Map<number, number>): Map<number, number[]> {
  const out = new Map<number, number[]>()
  for (const relId of lines.ids('IFCRELDEFINESBYTYPE', false)) {
    const rel = lines.get(relId)
    if (!rel) continue
    const type = valueOf(rel.RelatingType)
    if (typeof type !== 'number') continue
    const list = out.get(type) ?? []
    for (const o of refs(rel.RelatedObjects)) { const e = elementOf.get(o); if (e !== undefined) list.push(e) }
    if (list.length) out.set(type, list)
  }
  return out
}

export interface ElementGroups {
  materials: string[][]
  classifications: string[][]
  systems: string[][]
}

/** One array per distinct list. */
class Lists {
  private readonly known = new Map<string, string[]>()
  of(items: Iterable<string>): string[] {
    const list = [...new Set(items)].filter(Boolean)
    const key = list.join('\u0000')
    let shared = this.known.get(key)
    if (!shared) this.known.set(key, shared = list)
    return shared
  }
}

const EMPTY: string[] = []

/** The elements an association names: elements themselves, and every element of a type it names. */
function targetsOf(rel: any, elementOf: Map<number, number>, types: Map<number, number[]>): { own: number[]; typed: number[] } {
  const own: number[] = [], typed: number[] = []
  for (const o of refs(rel.RelatedObjects)) {
    const e = elementOf.get(o)
    if (e !== undefined) own.push(e)
    else for (const t of types.get(o) ?? []) typed.push(t)
  }
  return { own, typed }
}

export function readGroups(lines: IfcLines, elementOf: Map<number, number>, elementCount: number, types: Map<number, number[]>): ElementGroups {
  const lists = new Lists()
  const materialNames = new Map<number, string[]>()

  /** The material names a material definition holds, however it nests them. */
  const materialsOf = (id: number, depth = 0): string[] => {
    const known = materialNames.get(id)
    if (known) return known
    const line = lines.get(id)
    let names: string[] = []
    if (line && depth < 6) {
      const into = (v: unknown) => refs(v).flatMap(r => materialsOf(r, depth + 1))
      switch (lines.typeName(line)) {
        case 'IfcMaterial': names = [text(line.Name)]; break
        case 'IfcMaterialLayerSetUsage': names = into(line.ForLayerSet); break
        case 'IfcMaterialProfileSetUsage': case 'IfcMaterialProfileSetUsageTapering': names = into(line.ForProfileSet); break
        case 'IfcMaterialLayerSet': names = into(line.MaterialLayers); break
        case 'IfcMaterialProfileSet': names = into(line.MaterialProfiles); break
        case 'IfcMaterialConstituentSet': names = into(line.MaterialConstituents); break
        case 'IfcMaterialList': names = into(line.Materials); break
        case 'IfcMaterialLayer': case 'IfcMaterialLayerWithOffsets': case 'IfcMaterialProfile':
        case 'IfcMaterialProfileWithOffsets': case 'IfcMaterialConstituent':
          names = into(line.Material); break
      }
    }
    names = lists.of(names)
    materialNames.set(id, names)
    return names
  }

  /** A classification reference as `System:Code`, following references to their source. */
  const classificationOf = (id: number): string => {
    const ref = lines.get(id)
    if (!ref) return ''
    if (lines.typeName(ref) === 'IfcClassification') return text(ref.Name)
    const code = text(ref.Identification) || text(ref.ItemReference) || text(ref.Name)
    let source = valueOf(ref.ReferencedSource)
    // A reference within a reference (a Uniclass table within Uniclass): its system is the outermost's.
    for (let depth = 0; depth < 6 && typeof source === 'number'; depth++) {
      const s = lines.get(source)
      if (!s) break
      if (lines.typeName(s) === 'IfcClassification') return code ? `${text(s.Name)}:${code}` : text(s.Name)
      source = valueOf(s.ReferencedSource)
    }
    return code
  }

  /** Each element's own list, then its type's for those with none of their own. */
  const column = (relation: string, read: (rel: any) => string[]): string[][] => {
    const own: string[][] = new Array(elementCount).fill(EMPTY)
    const typed: string[][] = new Array(elementCount).fill(EMPTY)
    for (const relId of lines.ids(relation, false)) {
      const rel = lines.get(relId)
      if (!rel) continue
      const values = read(rel)
      if (!values.length) continue
      const targets = targetsOf(rel, elementOf, types)
      for (const e of targets.own) own[e] = lists.of([...own[e], ...values])
      for (const e of targets.typed) typed[e] = lists.of([...typed[e], ...values])
    }
    return own.map((list, e) => (list.length ? list : typed[e]))
  }

  const materials = column('IFCRELASSOCIATESMATERIAL', rel => materialsOf(valueOf(rel.RelatingMaterial)))
  const classifications = column('IFCRELASSOCIATESCLASSIFICATION', rel => {
    const c = classificationOf(valueOf(rel.RelatingClassification))
    return c ? [c] : []
  })

  const systemIds = new Set(lines.ids('IFCSYSTEM'))
  const systems: string[][] = new Array(elementCount).fill(EMPTY)
  for (const relId of lines.ids('IFCRELASSIGNSTOGROUP')) {
    const rel = lines.get(relId)
    const group = valueOf(rel?.RelatingGroup)
    if (!rel || !systemIds.has(group)) continue
    const line = lines.get(group)
    const name = text(line?.Name) || text(line?.LongName)
    if (!name) continue
    for (const o of refs(rel.RelatedObjects)) {
      const e = elementOf.get(o)
      if (e !== undefined) systems[e] = lists.of([...systems[e], name])
    }
  }

  return { materials, classifications, systems }
}
