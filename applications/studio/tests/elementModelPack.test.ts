import { describe, expect, it } from 'vitest'
import { packDataBin, packDataBinV3, storeChunks } from '../src/features/publish/pack'
import { unpackDataBin, inflateSceneGeometry, readDataHeader, readChunkSet, readSceneJson, collectSceneRefs } from '../src/player/unpack'
import { serializeElementModelData, parseElementTable } from '../../../src/elements/elementData'
import { bufferSource } from '../src/player/dataBinSource'
import { elementModelDataOf } from '../src/features/elements/useIfcImport'
import type { IfcReadResult } from '../src/utils/ifcRead'

// An Element Model in a published application: its batches' geometry interned into data.bin's geometry table like any
// model's (pack.ts), and put back by the player (unpack.ts), its element table and ranges riding as they went in.

const read = (): IfcReadResult => ({
  schema: 'IFC4',
  batches: [
    { color: [0.8, 0.8, 0.8, 1], positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 0, 0, 3, 0, 0, 2, 1, 0]), normals: new Float32Array(18).fill(0).map((_, i) => (i % 3 === 2 ? 1 : 0)), indices: new Uint32Array([0, 1, 2, 3, 4, 5]), ranges: new Uint32Array([0, 0, 3, 1, 3, 3]), colors: new Uint32Array([0xffcccccc, 0xff333333]), min: [0, 0, 0], max: [3, 1, 0] },
    { color: [0.2, 0.4, 0.9, 0.5], positions: new Float32Array([0, 2, 0, 1, 2, 0, 0, 3, 0]), normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), indices: new Uint32Array([0, 1, 2]), ranges: new Uint32Array([2, 0, 3]), colors: new Uint32Array([0x80e66633]), min: [0, 2, 0], max: [1, 3, 0] },
  ],
  elements: { globalIds: ['A', 'B', 'C'], names: ['Wall', 'Wall', 'Window'], types: ['IfcWall', 'IfcWall', 'IfcWindow'], storey: [0, 0, 0], storeys: ['Ground'], properties: [null, null, { Pset: { U: 1.1 } }] },
  origin: [100, 0, -50],
  triangles: 3,
})

const appWith = (children: any[]) => ({
  version: 2, entry: 'main',
  scenes: { main: { name: 'Main', scene: { name: 'root', children } } },
  config: { graphics: { clearColor: [0, 0, 0, 1] } },
  textureBytes: [],
})

const elementNode = () => ({ type: 'elementModel', name: 'Plant', id: 'plant', children: [], elementModel: elementModelDataOf(read(), 'plant.ifc') })

describe('an Element Model in data.bin', () => {
  it('carries its property sets, each written once, and its ranges and colours through a published application', async () => {
    const data = elementModelDataOf(read(), 'plant.ifc')
    // Enough sets, and enough of each, to be payloads of the manifest rather than JSON beside them.
    data.elements.properties = data.elements.globalIds.map((_, i) => ({ Pset_Common: { Tag: 'T-1', Rating: 60, Notes: 'x'.repeat(200) }, [`Own_${i}`]: { Id: i } }))
    const saved = serializeElementModelData(data)
    // The packer takes apart what it is given (a publish hands it a copy).
    const sets = structuredClone((saved.elements as any).propertySets)
    const node = { type: 'elementModel', name: 'Plant', id: 'plant', children: [], elementModel: structuredClone(saved) }
    const { buffer } = await packDataBinV3(appWith([node]), storeChunks, { maxPack: false })
    const header = await readDataHeader(bufferSource(buffer))
    const scene = await readSceneJson(header, 'main')
    const em = scene.children[0].elementModel
    expect(em.elements.propertySets).toEqual(sets)
    expect(sets.sets).toHaveLength(4)
    expect(em.ranges).toEqual(data.ranges)
    expect(em.colors).toEqual(data.colors)
    const table = parseElementTable(em.elements)
    expect(table.properties[2]!.Own_2).toEqual({ Id: 2 })
    expect(table.properties[0]!.Pset_Common).toBe(table.properties[1]!.Pset_Common)
  })

  it('makes a model of each batch, the glass one transparent', () => {
    const data = elementModelDataOf(read(), 'plant.ifc')
    expect(data.models).toHaveLength(2)
    expect(data.models[1].material.config?.transparent).toBe(true)
    expect(data.source).toEqual({ file: 'plant.ifc', schema: 'IFC4' })
  })

  it('interns its batches and puts them back, the rest as it went in', () => {
    const live = elementNode()
    const data = live.elementModel
    const before = data.models[0].geometry
    const app = unpackDataBin(packDataBin(appWith([live])).buffer)
    expect(JSON.stringify(app.manifest.scenes).includes('"quantized"')).toBe(false)
    // The data it was given keeps its geometry (the node serializes it by reference): the packer interns a copy.
    expect(data.models[0].geometry).toBe(before)

    const scene = app.manifest.scenes.main.scene as any
    inflateSceneGeometry(scene, app)
    const em = scene.children[0].elementModel
    // Its vertices bit for bit, and where they lie (src/elements/batchGeometry.ts).
    expect(em.models[0].geometry.quantized).toEqual(before.quantized)
    expect([em.models[0].geometry.origin, em.models[0].geometry.size]).toEqual([before.origin, before.size])
    expect(em.models[0].geometry.positions).toBeUndefined()
    expect(Array.from(em.models[1].geometry.indices)).toEqual([0, 1, 2])
    expect(em.ranges).toEqual(data.ranges)
    expect(em.elements.globalIds).toEqual(['A', 'B', 'C'])
    expect(em.origin).toEqual([100, 0, -50])
  })

  it('names its chunks among the scene\'s, so a game read by range inflates it', async () => {
    const source = bufferSource(packDataBin(appWith([elementNode()])).buffer)
    const header = await readDataHeader(source)
    const scene = header.manifest.scenes.main.scene as any
    const app = await readChunkSet(source, header, collectSceneRefs(scene, header.manifest))
    inflateSceneGeometry(scene, app)
    expect(scene.children[0].elementModel.models[0].geometry.quantized.byteLength).toBe(6 * 12)
  })
})
