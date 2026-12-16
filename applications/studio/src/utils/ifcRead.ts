// An IFC file (a building or plant model from a BIM tool) read into what an Element Model is made of
// (the engine's src/elements): its parts' triangles merged into a few batches by colour, each part one index range of
// its batch, and the element table — each part's GlobalId, name, type, storey and property sets.
//
// Pure apart from the IFC reader it is handed (web-ifc's IfcAPI, initialised by the caller: the import worker, or a
// test in Node), so it runs off the main thread. Geometry comes from the reader already in metres, Y up, moved to
// the origin; `origin` says where that origin was in the file's coordinates.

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

/** A batch the reader builds: one colour, its elements' triangles one after another. */
export interface IfcBatch {
  color: [number, number, number, number]
  positions: Float32Array
  normals: Float32Array
  indices: Uint32Array
  /** [element, first index, index count] triples, by first index. */
  ranges: Uint32Array
}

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

/** Vertices a batch takes at most before another of the same colour starts (keeps uploads and culling reasonable). */
const BATCH_VERTICES = 1_000_000

/** A growable float or index buffer. */
class Grow<T extends Float32Array | Uint32Array> {
  private data: T
  length = 0
  constructor(private readonly make: (n: number) => T) { this.data = make(4096) }
  reserve(n: number): void {
    if (this.length + n <= this.data.length) return
    let size = this.data.length * 2
    while (size < this.length + n) size *= 2
    const next = this.make(size)
    next.set(this.data.subarray(0, this.length) as any)
    this.data = next
  }
  push(v: number): void { this.data[this.length++] = v }
  done(): T { return this.data.slice(0, this.length) as T }
}

interface BatchBuilder {
  color: [number, number, number, number]
  positions: Grow<Float32Array>
  normals: Grow<Float32Array>
  indices: Grow<Uint32Array>
  ranges: number[]
  vertices: number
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
    const batches: BatchBuilder[] = []
    const open = new Map<string, BatchBuilder>()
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
        const color: [number, number, number, number] = [c.x, c.y, c.z, c.w]
        const key = color.map(v => Math.round(v * 255)).join(',')
        let batch = open.get(key)
        if (!batch || batch.vertices + count > BATCH_VERTICES) {
          batch = { color, positions: new Grow(n => new Float32Array(n)), normals: new Grow(n => new Float32Array(n)), indices: new Grow(n => new Uint32Array(n)), ranges: [], vertices: 0 }
          batches.push(batch)
          open.set(key, batch)
        }
        const m = placed.flatTransformation
        const base = batch.vertices
        batch.positions.reserve(count * 3)
        batch.normals.reserve(count * 3)
        for (let v = 0; v < count; v++) {
          const x = verts[v * 6], y = verts[v * 6 + 1], z = verts[v * 6 + 2]
          batch.positions.push(m[0] * x + m[4] * y + m[8] * z + m[12])
          batch.positions.push(m[1] * x + m[5] * y + m[9] * z + m[13])
          batch.positions.push(m[2] * x + m[6] * y + m[10] * z + m[14])
          const nx = verts[v * 6 + 3], ny = verts[v * 6 + 4], nz = verts[v * 6 + 5]
          const tx = m[0] * nx + m[4] * ny + m[8] * nz, ty = m[1] * nx + m[5] * ny + m[9] * nz, tz = m[2] * nx + m[6] * ny + m[10] * nz
          const l = Math.hypot(tx, ty, tz) || 1
          batch.normals.push(tx / l)
          batch.normals.push(ty / l)
          batch.normals.push(tz / l)
        }
        const start = batch.indices.length
        batch.indices.reserve(idx.length)
        for (let i = 0; i < idx.length; i++) batch.indices.push(base + idx[i])
        batch.vertices += count
        triangles += idx.length / 3
        // The element's range: grown when it continues its last one in this batch.
        const r = batch.ranges
        if (r.length && r[r.length - 3] === element && r[r.length - 2] + r[r.length - 1] === start) r[r.length - 1] += idx.length
        else r.push(element, start, idx.length)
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
      batches: batches.map(b => ({ color: b.color, positions: b.positions.done(), normals: b.normals.done(), indices: b.indices.done(), ranges: Uint32Array.from(b.ranges) })),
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
  return r.batches.flatMap(b => [b.positions.buffer, b.normals.buffer, b.indices.buffer, b.ranges.buffer]) as ArrayBuffer[]
}
