// An IFC file (a building or plant model from a BIM tool) read into what an Element Model is made of
// (the engine's src/elements): its parts' triangles merged into batches by place (src/elements/batchElements.ts),
// each part an index range of its batch with its own colour, and the element table — each part's GlobalId, name,
// type, storey and property sets.
//
// Pure apart from the IFC reader it is handed (web-ifc's IfcAPI, initialised by the caller: the import worker, or a
// test in Node), so it runs off the main thread. Geometry comes from the reader already in metres, Y up, moved to
// the origin; `origin` says where that origin was in the file's coordinates.

import { batchElements, type ElementBatch, type ElementPiece } from 'cleo/elements/batchElements'

/** The part of web-ifc's IfcAPI this reads. */
export interface IfcReader {
  OpenModel(data: Uint8Array, settings?: { COORDINATE_TO_ORIGIN?: boolean }): number
  CloseModel(modelID: number): void
  GetModelSchema(modelID: number): string
  StreamAllMeshes(modelID: number, cb: (mesh: { expressID: number; geometries: { size(): number; get(i: number): IfcPlaced } }, index: number, total: number) => void): void
  GetGeometry(modelID: number, geometryExpressID: number): { GetVertexData(): number; GetVertexDataSize(): number; GetIndexData(): number; GetIndexDataSize(): number; delete(): void }
  GetVertexArray(ptr: number, size: number): Float32Array
  GetIndexArray(ptr: number, size: number): Uint32Array
  GetLine(modelID: number, expressID: number, flatten?: boolean): any
  GetNameFromTypeCode(type: number): string
  GetLineIDsWithType(modelID: number, type: number, includeInherited?: boolean): { size(): number; get(i: number): number }
  GetCoordinationMatrix(modelID: number): number[]
  properties: { getSpatialStructure(modelID: number, includeProperties?: boolean): Promise<IfcSpatialNode> }
}

interface IfcPlaced {
  color: { x: number; y: number; z: number; w: number }
  geomType: number
  geometryExpressID: number
  flatTransformation: number[]
}

interface IfcSpatialNode { expressID: number; type: string; children: IfcSpatialNode[] }

/** IFCRELDEFINESBYPROPERTIES, the relation tying property sets to elements. */
const IFCRELDEFINESBYPROPERTIES = 4186316022

/** A batch the reader builds: a part of the building, its elements' triangles one after another, each range's colour. */
export type IfcBatch = ElementBatch

export interface IfcReadResult {
  schema: string
  batches: IfcBatch[]
  elements: {
    globalIds: string[]
    names: string[]
    types: string[]
    storey: number[]
    storeys: string[]
    properties: (Record<string, Record<string, string | number | boolean>> | null)[]
  }
  origin: [number, number, number]
  triangles: number
}

const valueOf = (v: any): any => (v && typeof v === 'object' && 'value' in v ? v.value : v)
const text = (v: any): string => { const x = valueOf(v); return typeof x === 'string' ? x : x === undefined || x === null ? '' : String(x) }

/** A property value as plain data: a number, text or on/off. */
function plainValue(v: any): string | number | boolean | undefined {
  const x = valueOf(v)
  if (typeof x === 'number' || typeof x === 'boolean') return x
  if (typeof x === 'string') return x === '.T.' ? true : x === '.F.' ? false : x
  return undefined
}

export async function readIfc(api: IfcReader, bytes: Uint8Array, onProgress: (fraction: number, stage: string) => void = () => {}): Promise<IfcReadResult> {
  const modelID = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: true })
  try {
    const schema = api.GetModelSchema(modelID)
    const elementOf = new Map<number, number>()
    const expressIds: number[] = []
    const pieces: ElementPiece[] = []
    let triangles = 0

    onProgress(0.05, 'Reading the geometry')
    api.StreamAllMeshes(modelID, (mesh, index, total) => {
      if (total > 0 && index % 200 === 0) onProgress(0.05 + 0.7 * (index / total), `Reading the geometry (${index} / ${total} parts)`)
      let element = elementOf.get(mesh.expressID)
      for (let g = 0; g < mesh.geometries.size(); g++) {
        const placed = mesh.geometries.get(g)
        if (placed.geomType !== 0) continue
        const geometry = api.GetGeometry(modelID, placed.geometryExpressID)
        const verts = api.GetVertexArray(geometry.GetVertexData(), geometry.GetVertexDataSize())
        const idx = api.GetIndexArray(geometry.GetIndexData(), geometry.GetIndexDataSize())
        const count = verts.length / 6
        if (count === 0 || idx.length === 0) { geometry.delete(); continue }
        if (element === undefined) {
          element = expressIds.length
          elementOf.set(mesh.expressID, element)
          expressIds.push(mesh.expressID)
        }
        const c = placed.color
        const m = placed.flatTransformation
        const positions = new Float32Array(count * 3), normals = new Float32Array(count * 3)
        for (let v = 0; v < count; v++) {
          const x = verts[v * 6], y = verts[v * 6 + 1], z = verts[v * 6 + 2]
          positions[v * 3] = m[0] * x + m[4] * y + m[8] * z + m[12]
          positions[v * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13]
          positions[v * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14]
          const nx = verts[v * 6 + 3], ny = verts[v * 6 + 4], nz = verts[v * 6 + 5]
          const tx = m[0] * nx + m[4] * ny + m[8] * nz, ty = m[1] * nx + m[5] * ny + m[9] * nz, tz = m[2] * nx + m[6] * ny + m[10] * nz
          const l = Math.hypot(tx, ty, tz) || 1
          normals[v * 3] = tx / l
          normals[v * 3 + 1] = ty / l
          normals[v * 3 + 2] = tz / l
        }
        pieces.push({ element, color: [c.x, c.y, c.z, c.w], positions, normals, indices: Uint32Array.from(idx) })
        triangles += idx.length / 3
        geometry.delete()
      }
    })

    onProgress(0.78, 'Reading the elements')
    const globalIds: string[] = [], names: string[] = [], types: string[] = []
    for (const id of expressIds) {
      let line: any = null
      try { line = api.GetLine(modelID, id) } catch { /* a line the reader cannot parse: named by its id */ }
      globalIds.push(text(line?.GlobalId) || `#${id}`)
      names.push(text(line?.Name))
      types.push(line && typeof line.type === 'number' ? api.GetNameFromTypeCode(line.type) : '')
    }

    // Storeys: each element under a storey in the spatial structure (contained or aggregated) belongs to it.
    onProgress(0.84, 'Reading the storeys')
    const storeys: string[] = []
    const storey = new Array<number>(expressIds.length).fill(-1)
    try {
      const root = await api.properties.getSpatialStructure(modelID)
      const walk = (n: IfcSpatialNode, current: number) => {
        let here = current
        if (String(n.type).toUpperCase() === 'IFCBUILDINGSTOREY') {
          here = storeys.length
          let name = ''
          try { name = text(api.GetLine(modelID, n.expressID)?.Name) } catch { /* unnamed */ }
          storeys.push(name || `Storey ${storeys.length + 1}`)
        }
        const e = elementOf.get(n.expressID)
        if (e !== undefined && here >= 0) storey[e] = here
        for (const c of n.children ?? []) walk(c, here)
      }
      if (root) walk(root, -1)
    } catch { /* no spatial structure: no storeys */ }

    // Property and quantity sets, through their relations: one pass over them rather than one search per element.
    onProgress(0.9, 'Reading the property sets')
    const properties: (Record<string, Record<string, string | number | boolean>> | null)[] = new Array(expressIds.length).fill(null)
    const rels = api.GetLineIDsWithType(modelID, IFCRELDEFINESBYPROPERTIES)
    for (let i = 0; i < rels.size(); i++) {
      let rel: any
      try { rel = api.GetLine(modelID, rels.get(i)) } catch { continue }
      const targets = (Array.isArray(rel?.RelatedObjects) ? rel.RelatedObjects : []).map((o: any) => elementOf.get(valueOf(o))).filter((e: unknown): e is number => e !== undefined)
      if (!targets.length) continue
      let def: any
      try { def = api.GetLine(modelID, valueOf(rel.RelatingPropertyDefinition)) } catch { continue }
      const setName = text(def?.Name) || 'Properties'
      const values: Record<string, string | number | boolean> = {}
      const items = Array.isArray(def?.HasProperties) ? def.HasProperties : Array.isArray(def?.Quantities) ? def.Quantities : []
      for (const ref of items) {
        let p: any
        try { p = api.GetLine(modelID, valueOf(ref)) } catch { continue }
        const name = text(p?.Name)
        if (!name) continue
        const v = plainValue(p.NominalValue ?? p.LengthValue ?? p.AreaValue ?? p.VolumeValue ?? p.CountValue ?? p.WeightValue ?? p.TimeValue)
        if (v !== undefined) values[name] = v
      }
      if (!Object.keys(values).length) continue
      for (const e of targets) (properties[e] ??= {})[setName] = values
    }

    // Where the reader's origin was in the file: its coordination matrix moved the model by -origin.
    const cm = api.GetCoordinationMatrix(modelID)
    const origin: [number, number, number] = Array.isArray(cm) && cm.length === 16 ? [-cm[12], -cm[13], -cm[14]] : [0, 0, 0]

    onProgress(0.97, 'Batching')
    return {
      schema,
      batches: batchElements(pieces),
      elements: { globalIds, names, types, storey, storeys, properties },
      origin,
      triangles,
    }
  } finally {
    api.CloseModel(modelID)
  }
}

/** The buffers of a result, to hand back from a worker without copying. */
export function ifcResultTransferables(r: IfcReadResult): ArrayBuffer[] {
  return r.batches.flatMap(b => [b.positions.buffer, b.normals.buffer, b.indices.buffer, b.ranges.buffer, b.colors.buffer]) as ArrayBuffer[]
}
