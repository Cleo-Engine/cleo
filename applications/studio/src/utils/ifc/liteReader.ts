// An IFC file read with IFClite (@ifc-lite/geometry and @ifc-lite/parser, MPL-2.0: a Rust reader compiled to
// WebAssembly) into the same result as the web-ifc reader (utils/ifcRead.ts): the reader Studio turns to when web-ifc
// fails on a file (ifcReaders.ts readIfcWithFallback). Both readers put the model in the same frame (metres, Y up, the
// file's (x, z, -y), moved by `origin`), so models read by either line up.
//
// What it keeps: geometry, the element table (with elements that have no geometry), levels, each element's property
// and quantity sets (its type's under its own) with their units, materials, classifications and the map
// conversion. What it does not read yet is said in the report: systems, type names, most units of quantities.
// Loaded only when it is needed: both packages and their WebAssembly are imported on the first file it reads.

import { ElementBatcher } from 'cleo/elements/batchElements'
import type { ElementProperties, ElementPropertyValue } from 'cleo/elements/elementData'
import type { ElementGeoref } from 'cleo/elements/georef'
import { ImportIssues } from 'cleo/elements/importReport'
import type { IfcReadOptions, IfcReadResult } from '../ifcRead'
import { IFC_GLOBAL_ID, LARGE_IFC_BYTES } from '../ifcRead'

/** The reader's name for reports. */
export const IFC_LITE_READER = 'IFClite'

const NOT_ELEMENTS = new Set(['IFCOPENINGELEMENT', 'IFCOPENINGSTANDARDCASE', 'IFCVIRTUALELEMENT'])

/** A value as plain data; a list joined; undefined for what has no plain form. */
function plain(v: unknown): ElementPropertyValue | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined
  if (typeof v === 'boolean' || typeof v === 'string') return v
  if (Array.isArray(v)) {
    const parts = v.map(plain).filter((x): x is ElementPropertyValue => x !== undefined)
    return parts.length === 1 ? parts[0] : parts.length ? parts.map(String).join(', ') : undefined
  }
  return undefined
}

export async function readIfcLite(bytes: Uint8Array, onProgress: (fraction: number, stage: string) => void = () => {},
                                  options: IfcReadOptions = {}): Promise<IfcReadResult> {
  const issues = new ImportIssues()
  for (const note of options.notes ?? []) issues.note('archive', 'info', note)
  const [{ GeometryProcessor }, parser] = await Promise.all([import('@ifc-lite/geometry'), import('@ifc-lite/parser')])

  onProgress(0.05, 'Reading the geometry (IFClite)')
  const large = bytes.byteLength > LARGE_IFC_BYTES
  const processor = new GeometryProcessor({ enableInstancing: false, tessellationQuality: large ? 'low' : 'medium' })
  await processor.init()
  let geometry: Awaited<ReturnType<typeof processor.process>>
  try {
    geometry = await processor.process(bytes)
  } finally {
    (processor as { dispose?: () => void }).dispose?.()
  }

  // The meshes are about the reader's frame (the file's point `wasmRtcFrame`, Z up), less any shift it made after.
  const info = geometry.coordinateInfo as any
  const rtc = info?.wasmRtcFrame?.needsShift ? info.wasmRtcFrame : { x: 0, y: 0, z: 0 }
  const shift = info?.originShift ?? { x: 0, y: 0, z: 0 }
  const origin: [number, number, number] = [rtc.x + shift.x, rtc.z + shift.y, -rtc.y + shift.z]

  const elementOf = new Map<number, number>()
  const expressIds: number[] = []
  const types: string[] = []
  const element = (id: number, type: string) => {
    let e = elementOf.get(id)
    if (e === undefined) { e = expressIds.length; elementOf.set(id, e); expressIds.push(id); types.push(type) }
    return e
  }
  const batcher = new ElementBatcher()
  let triangles = 0
  for (const mesh of geometry.meshes as any[]) {
    const count = mesh.positions.length / 3
    if (!count || !mesh.indices.length) continue
    const positions = new Float32Array(mesh.positions)
    const o = mesh.origin
    if (o) for (let v = 0; v < count; v++) { positions[v * 3] += o[0]; positions[v * 3 + 1] += o[1]; positions[v * 3 + 2] += o[2] }
    const c = mesh.color ?? [0.8, 0.8, 0.8, 1]
    batcher.add({ element: element(mesh.expressId, mesh.ifcType ?? ''), color: [c[0], c[1], c[2], c[3] ?? 1], positions, normals: new Float32Array(mesh.normals), indices: new Uint32Array(mesh.indices) })
    triangles += mesh.indices.length / 3
  }
  const drawn = expressIds.length

  onProgress(0.6, 'Reading the elements (IFClite)')
  const exact = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer
  const store: any = await new parser.IfcParser().parseColumnar(exact as ArrayBuffer)
  const entity = (id: number) => { try { return store.getEntity(id) } catch { return null } }
  const pascal = (upper: string) => (upper ? `Ifc${upper.slice(3, 4)}${upper.slice(4).toLowerCase()}` : '')

  // Elements with no geometry: whatever stands in the spatial structure and is an element, not drawn.
  const contained: Map<number, number> | undefined = store.spatialHierarchy?.elementToContainer ?? store.spatialHierarchy?.elementToStorey
  const elementTypes = new Set(parser.expandTypes(['IfcElement', 'IfcSpace'], store.schemaVersion).map((t: string) => t.toUpperCase()))
  for (const id of contained?.keys() ?? []) {
    if (elementOf.has(id)) continue
    const line = entity(id)
    const type = String(line?.type ?? '').toUpperCase()
    if (!elementTypes.has(type) || NOT_ELEMENTS.has(type)) continue
    element(id, pascal(type))
    const label = String(line.attributes?.[0] ?? id)
    if (line.attributes?.[6] !== null && line.attributes?.[6] !== undefined) {
      issues.note('geometry-failed', 'warning', 'Elements whose geometry the reader could not make are in the table but not drawn.', label)
    } else {
      issues.note('no-geometry', 'info', 'Elements with no geometry of their own (assemblies, systems\' parts, spaces without a body) are in the table but not drawn.', label)
    }
  }

  const globalIds: string[] = [], names: string[] = []
  const seen = new Set<string>()
  for (let e = 0; e < expressIds.length; e++) {
    const line = entity(expressIds[e])
    let globalId = typeof line?.attributes?.[0] === 'string' ? line.attributes[0] : ''
    if (!globalId) {
      issues.note('missing-global-id', 'warning', 'Elements with no GlobalId are named by their line (#id) instead, which changes between exports.', expressIds[e])
      globalId = `#${expressIds[e]}`
    } else if (!IFC_GLOBAL_ID.test(globalId)) {
      issues.note('invalid-global-id', 'warning', 'GlobalIds that are not 22 characters of the IFC alphabet: the file may have been edited by hand or exported badly.', globalId)
    }
    if (seen.has(globalId)) issues.note('duplicate-global-id', 'warning', 'GlobalIds held by more than one element: finding one by it, or binding data to it, reaches the first.', globalId)
    seen.add(globalId)
    globalIds.push(globalId)
    names.push(typeof line?.attributes?.[2] === 'string' ? line.attributes[2] : '')
    if (!types[e]) types[e] = pascal(String(line?.type ?? ''))
  }

  onProgress(0.75, 'Reading the levels (IFClite)')
  const storeys: string[] = []
  const storey = new Array<number>(expressIds.length).fill(-1)
  const levelNamed = (id: number) => { const name = entity(id)?.attributes?.[2]; return typeof name === 'string' && name ? name : `Level ${storeys.length + 1}` }
  for (const [storeyId, members] of (store.spatialHierarchy?.byStorey ?? new Map()) as Map<number, number[]>) {
    const s = storeys.length
    storeys.push(levelNamed(storeyId))
    for (const id of members) { const e = elementOf.get(id); if (e !== undefined) storey[e] = s }
  }
  // What stands in no storey (an IFC4X3 bridge's deck, a road): its container is its level.
  const containerLevel = new Map<number, number>()
  for (const [id, container] of (contained ?? new Map()) as Map<number, number>) {
    const e = elementOf.get(id)
    if (e === undefined || storey[e] >= 0) continue
    let s = containerLevel.get(container)
    if (s === undefined) { s = storeys.length; storeys.push(levelNamed(container)); containerLevel.set(container, s) }
    storey[e] = s
  }

  onProgress(0.85, 'Reading the property sets (IFClite)')
  const properties: (ElementProperties | null)[] = new Array(expressIds.length).fill(null)
  const units: Record<string, string> = {}
  const materials: string[][] = [], classifications: string[][] = []
  const put = (e: number, setName: string, values: Array<{ name: string; value?: unknown; unit?: string }>) => {
    const own = (properties[e] ??= {})
    const set = (own[setName] = { ...(own[setName] ?? {}) })
    for (const p of values) {
      const v = plain(p.value)
      if (!p.name || v === undefined) continue
      set[p.name] = v
      if (p.unit && typeof v === 'number' && !(`${setName}.${p.name}` in units)) units[`${setName}.${p.name}`] = p.unit
    }
    if (!Object.keys(set).length) delete own[setName]
  }
  for (let e = 0; e < expressIds.length; e++) {
    const id = expressIds[e]
    try {
      const typed = parser.extractTypePropertiesOnDemand(store, id)
      for (const set of typed?.properties ?? []) put(e, set.name, set.properties)
      for (const set of parser.extractPropertiesOnDemand(store, id)) put(e, set.name, set.properties)
      for (const set of parser.extractQuantitiesOnDemand(store, id)) put(e, set.name, set.quantities as any)
    } catch {
      issues.note('property-set-unreadable', 'warning', 'Property sets the reader could not read were skipped.', globalIds[e])
    }
    if (properties[e] && !Object.keys(properties[e]!).length) properties[e] = null
    try {
      const m: any = parser.extractMaterialsOnDemand(store, id)
      const leaves = [m?.name && m.type === 'Material' ? m.name : '', ...(m?.layers ?? []).map((l: any) => l.materialName), ...(m?.profiles ?? []).map((p: any) => p.materialName), ...(m?.constituents ?? []).map((c: any) => c.materialName), ...(m?.materials ?? [])]
      materials.push([...new Set(leaves.filter((x: unknown): x is string => typeof x === 'string' && x !== ''))])
    } catch { materials.push([]) }
    try {
      const list: any[] = parser.extractClassificationsOnDemand(store, id) ?? []
      classifications.push([...new Set(list.map(c => (c.system && c.identification ? `${c.system}:${c.identification}` : c.identification || c.system || c.name || '')).filter(Boolean))] as string[])
    } catch { classifications.push([]) }
  }

  let georef: ElementGeoref | null = null
  try {
    const g: any = parser.extractGeoreferencingOnDemand(store)
    if (g?.hasGeoreference && g.mapConversion) {
      const m = g.mapConversion
      // A map with no unit of its own is in the project's length unit, as IFC says (and as the web-ifc reader reads it).
      const unit = typeof g.projectedCRS?.mapUnitScale === 'number' ? g.projectedCRS.mapUnitScale : typeof store.lengthUnitScale === 'number' ? store.lengthUnitScale : 1
      georef = {
        crs: g.projectedCRS?.name ?? '', eastings: (m.eastings ?? 0) * unit, northings: (m.northings ?? 0) * unit, height: (m.orthogonalHeight ?? 0) * unit,
        rotation: Math.atan2(m.xAxisOrdinate ?? 0, m.xAxisAbscissa ?? 1), scale: m.scale ?? 1,
      }
    }
  } catch { /* no georeference */ }

  issues.note('reader-limits', 'info', 'IFClite read this file: it does not read systems or type names, and names fewer units.')
  if (!drawn) issues.note('nothing-drawn', 'error', 'The file holds no geometry the reader could make.')
  const some = (list: string[][]) => (list.some(l => l.length) ? list : undefined)
  onProgress(0.97, `Batching ${batcher.vertices.toLocaleString('en-US')} vertices`)
  return {
    schema: String(store.schemaVersion ?? ''),
    batches: batcher.finish(),
    elements: {
      globalIds, names, types, storey, storeys, properties,
      ...(Object.keys(units).length ? { units } : {}),
      ...(some(materials) ? { materials } : {}),
      ...(some(classifications) ? { classifications } : {}),
    },
    origin,
    triangles,
    report: { reader: IFC_LITE_READER, elements: expressIds.length, drawn, issues: issues.list() },
    georef,
  }
}
