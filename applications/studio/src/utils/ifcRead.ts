// An IFC file (a building or plant model from a BIM tool) read into what an Element Model is made of
// (the engine's src/elements): its parts' triangles merged into batches by place (src/elements/batchElements.ts),
// each part an index range of its batch with its own colour, and the element table — each part's GlobalId, name,
// type, storey and property sets — with a report of what the file held that was not kept (src/elements/importReport.ts).
//
// Pure apart from the IFC reader it is handed (web-ifc's IfcAPI, initialised by the caller: the import worker, or a
// test in Node), so it runs off the main thread. Geometry comes from the reader already in metres, Y up, moved to
// the origin; `origin` says where that origin was in the file's coordinates. The parts it reads are in utils/ifc/.

import { ElementBatcher, type ElementBatch } from 'cleo/elements/batchElements'
import type { ElementTable } from 'cleo/elements/elementData'
import { ImportIssues, type ImportReport } from 'cleo/elements/importReport'
import type { ElementGeoref } from 'cleo/elements/georef'
import { streamGeometry } from './ifc/geometry'
import { readGeoref } from './ifc/georef'
import { ifcFileBytes, isZip } from './ifc/ifcZip'
import { IfcLines, text } from './ifc/lines'
import { readProperties } from './ifc/properties'
import { readGroups, readTypeLinks } from './ifc/relations'
import { readStoreys, type IfcSpatialNode } from './ifc/spatial'

/** The part of web-ifc's IfcAPI this reads. */
export interface IfcReader {
  OpenModel(data: Uint8Array, settings?: IfcLoaderSettings): number
  CloseModel(modelID: number): void
  GetModelSchema(modelID: number): string
  StreamAllMeshes(modelID: number, cb: (mesh: { expressID: number; geometries: { size(): number; get(i: number): IfcPlaced } }, index: number, total: number) => void): void
  GetGeometry(modelID: number, geometryExpressID: number): { GetVertexData(): number; GetVertexDataSize(): number; GetIndexData(): number; GetIndexDataSize(): number; delete(): void }
  GetVertexArray(ptr: number, size: number): Float32Array
  GetIndexArray(ptr: number, size: number): Uint32Array
  GetLine(modelID: number, expressID: number, flatten?: boolean): any
  GetLineType(modelID: number, expressID: number): number
  GetNameFromTypeCode(type: number): string
  GetTypeCodeFromName(typeName: string): number
  GetLineIDsWithType(modelID: number, type: number, includeInherited?: boolean): { size(): number; get(i: number): number }
  GetCoordinationMatrix(modelID: number): number[]
  GetVersion?(): unknown
  properties: { getSpatialStructure(modelID: number, includeProperties?: boolean): Promise<IfcSpatialNode> }
}

/** The reader's settings this passes (web-ifc's LoaderSettings). */
export interface IfcLoaderSettings {
  COORDINATE_TO_ORIGIN?: boolean
  CIRCLE_SEGMENTS?: number
  MEMORY_LIMIT?: number
  TAPE_SIZE?: number
}

export interface IfcReadOptions {
  /** Segments a full circle is drawn with: fewer, fewer triangles. Default 12, 8 for a file over LARGE_IFC_BYTES. */
  circleSegments?: number
  /** Notes about the file found before it was read (an archive holding several IFC files), for its report. */
  notes?: string[]
}

/** A file this large is read with coarser curves (and Studio warns before reading it). */
export const LARGE_IFC_BYTES = 300 * 1024 * 1024
/** A file this large is more than a browser tab is likely to read: convert it on a server (tools/elementConvert.ts). */
export const HUGE_IFC_BYTES = 1024 * 1024 * 1024

interface IfcPlaced {
  color: { x: number; y: number; z: number; w: number }
  geomType: number
  geometryExpressID: number
  flatTransformation: number[]
}

/** A batch the reader builds: a part of the building, its elements' triangles one after another, each range's colour. */
export type IfcBatch = ElementBatch

export interface IfcReadResult {
  schema: string
  batches: IfcBatch[]
  elements: ElementTable
  origin: [number, number, number]
  triangles: number
  /** What the file held that was not kept, and what could not be read. */
  report: ImportReport
  /** Where the file says it stands on a map, or null. */
  georef: ElementGeoref | null
}

/**
 * Products that are not elements of the model even when they have no geometry: openings (cut out of walls, never
 * drawn) and virtual elements (boundaries between spaces).
 */
const NOT_ELEMENTS = new Set(['IfcOpeningElement', 'IfcOpeningStandardCase', 'IfcVirtualElement'])

/** A GlobalId as IFC writes it: 128 bits in 22 characters of its own base64, the first 0 to 3. */
export const IFC_GLOBAL_ID = /^[0-3][0-9A-Za-z_$]{21}$/

/** The reader's name and version, for the report. */
function readerName(api: IfcReader): string {
  let version = ''
  try { const v = api.GetVersion?.(); version = typeof v === 'string' ? v : '' } catch { /* an older reader */ }
  return version ? `web-ifc ${version}` : 'web-ifc'
}

export async function readIfc(api: IfcReader, bytes: Uint8Array, onProgress: (fraction: number, stage: string) => void = () => {},
                              options: IfcReadOptions = {}): Promise<IfcReadResult> {
  const issues = new ImportIssues()
  for (const note of options.notes ?? []) issues.note('archive', 'info', note)
  const large = bytes.byteLength > LARGE_IFC_BYTES
  const circleSegments = options.circleSegments ?? (large ? 8 : 12)
  if (large && options.circleSegments === undefined) {
    issues.note('coarse-curves', 'info', `A file this large is read with curves of ${circleSegments} segments a circle, to fit in memory.`)
  }
  // Pieces go straight into the batcher, which lets each go once its batch holds a copy (batchElements.ts).
  const batcher = new ElementBatcher()
  const modelID = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: true, CIRCLE_SEGMENTS: circleSegments })
  let read: Omit<IfcReadResult, 'batches'>
  try {
    const schema = api.GetModelSchema(modelID)
    const lines = new IfcLines(api, modelID, issues, bytes)
    const elementOf = new Map<number, number>()
    const expressIds: number[] = []
    const element = (expressID: number): number => {
      let e = elementOf.get(expressID)
      if (e === undefined) {
        e = expressIds.length
        elementOf.set(expressID, e)
        expressIds.push(expressID)
      }
      return e
    }

    onProgress(0.05, 'Reading the geometry')
    const { linesOnly, triangles } = streamGeometry(api, modelID, issues, element, piece => batcher.add(piece), onProgress)
    const drawn = expressIds.length

    // Elements with no triangles: an assembly whose parts carry the geometry, a sensor or a system's part not drawn,
    // a space without a body, or one whose geometry the reader could not make. Each is still an element a binding
    // can match and a script can read.
    onProgress(0.76, 'Finding elements without geometry')
    for (const id of [...lines.ids('IFCELEMENT'), ...lines.ids('IFCSPACE')]) {
      if (elementOf.has(id)) continue
      const line = lines.get(id)
      if (!line) continue
      const type = lines.typeName(line)
      if (NOT_ELEMENTS.has(type)) continue
      element(id)
      const label = text(line.GlobalId) || id
      if (linesOnly.has(id)) {
        issues.note('no-mesh', 'info', 'Elements drawn only as lines or points are in the table but not drawn.', label)
      } else if (line.Representation) {
        issues.note('geometry-failed', 'warning', 'Elements whose geometry the reader could not make are in the table but not drawn.', label)
      } else {
        issues.note('no-geometry', 'info', 'Elements with no geometry of their own (assemblies, systems\' parts, spaces without a body) are in the table but not drawn.', label)
      }
    }

    onProgress(0.8, `Reading ${expressIds.length.toLocaleString('en-US')} elements (${drawn.toLocaleString('en-US')} drawn)`)
    const globalIds: string[] = [], names: string[] = [], types: string[] = []
    const seen = new Set<string>()
    for (const id of expressIds) {
      const line = lines.get(id)
      let globalId = text(line?.GlobalId)
      if (!globalId) {
        issues.note('missing-global-id', 'warning', 'Elements with no GlobalId are named by their line (#id) instead, which changes between exports.', id)
        globalId = `#${id}`
      } else if (!IFC_GLOBAL_ID.test(globalId)) {
        issues.note('invalid-global-id', 'warning', 'GlobalIds that are not 22 characters of the IFC alphabet: the file may have been edited by hand or exported badly.', globalId)
      }
      if (seen.has(globalId)) {
        issues.note('duplicate-global-id', 'warning', 'GlobalIds held by more than one element: finding one by it, or binding data to it, reaches the first.', globalId)
      }
      seen.add(globalId)
      globalIds.push(globalId)
      names.push(text(line?.Name))
      types.push(lines.typeName(line))
    }

    onProgress(0.84, 'Reading the storeys')
    const storeys = await readStoreys(lines, elementOf, expressIds.length)

    onProgress(0.9, 'Reading the property sets')
    const typeLinks = readTypeLinks(lines, elementOf)
    const { properties, units, typeNames } = readProperties(lines, elementOf, expressIds.length, typeLinks)

    onProgress(0.94, 'Reading materials, classifications and systems')
    const groups = readGroups(lines, elementOf, expressIds.length, typeLinks)
    const column = (list: string[][]) => (list.some(l => l.length) ? list : undefined)
    const materials = column(groups.materials), classifications = column(groups.classifications), systems = column(groups.systems)

    // Where the reader's origin was in the file: its coordination matrix moved the model by -origin.
    const cm = api.GetCoordinationMatrix(modelID)
    const origin: [number, number, number] = Array.isArray(cm) && cm.length === 16 ? [-cm[12], -cm[13], -cm[14]] : [0, 0, 0]

    const georef = readGeoref(lines)

    if (!drawn) issues.note('nothing-drawn', 'error', 'The file holds no geometry the reader could make.')
    read = {
      schema,
      elements: {
        globalIds, names, types, storey: storeys.of, storeys: storeys.names, properties,
        ...(typeNames.some(Boolean) ? { typeNames } : {}),
        ...(Object.keys(units).length ? { units } : {}),
        ...(materials ? { materials } : {}),
        ...(classifications ? { classifications } : {}),
        ...(systems ? { systems } : {}),
      },
      origin,
      triangles,
      report: { reader: readerName(api), elements: expressIds.length, drawn, issues: issues.list() },
      georef,
    }
  } finally {
    api.CloseModel(modelID)
  }
  // Batched once the reader has let go of the model.
  onProgress(0.97, `Batching ${batcher.vertices.toLocaleString('en-US')} vertices`)
  return { ...read, batches: batcher.finish() }
}

/** Reads an IFC file's bytes, or an .ifczip archive's IFC file (ifc/ifcZip.ts). */
export async function readIfcFile(api: IfcReader, bytes: Uint8Array, onProgress: (fraction: number, stage: string) => void = () => {},
                                  options: IfcReadOptions = {}): Promise<IfcReadResult> {
  const notes: string[] = [...(options.notes ?? [])]
  if (isZip(bytes)) onProgress(0.01, 'Unpacking the archive')
  const ifc = await ifcFileBytes(bytes, note => notes.push(note))
  return readIfc(api, ifc, onProgress, { ...options, notes })
}

/** The buffers of a result, to hand back from a worker without copying. */
export function ifcResultTransferables(r: IfcReadResult): ArrayBuffer[] {
  return r.batches.flatMap(b => [b.positions.buffer, b.normals.buffer, b.indices.buffer, b.ranges.buffer, b.colors.buffer]) as ArrayBuffer[]
}
