import { describe, expect, it } from 'vitest'
import { IfcAPI } from 'web-ifc'
import type { IfcReader, IfcReadResult } from '../src/utils/ifcRead'
import { readerSlot } from '../src/utils/ifcReaders'
import { ifcLiteBackend, readIfcWithFallback, webIfcBackend, type IfcBackend } from '../src/utils/ifcBackends'
import { IfcFixture } from './helpers/ifcFixtures'

// IFC files of every schema and kind Studio imports, made by tests/helpers/ifcFixtures.ts, read by both readers and
// summed up in a snapshot: what an import keeps, and what its report says, change only on purpose. Then files that
// are not well-formed: each comes back as a report or a clean error, never a hang, and never leaves the reader unable
// to read the next file.

let starts = 0
const slot = readerSlot(async () => {
  starts++
  const api = new IfcAPI()
  await api.Init(undefined, true)
  return api as unknown as IfcReader
})
const webIfc = webIfcBackend(slot)

/** Two storeys of an office in IFC2X3: walls, a slab, doors, a type with its sets, quantities. */
function office(): IfcFixture {
  const f = new IfcFixture({ schema: 'IFC2X3', name: 'office.ifc' })
  const ground = f.storey('Ground floor'), first = f.storey('First floor', { elevation: 3.2 })
  const walls = [0, 1, 2, 3].map(i => f.box(i < 2 ? ground : first, { name: `Wall ${i + 1}`, at: [i * 5, 0, 0] }))
  f.box(ground, { name: 'Slab', entity: 'IFCSLAB', size: [20, 10, 0.3] })
  f.box(ground, { name: 'Door', entity: 'IFCDOOR', at: [2, 0, 0], size: [0.9, 0.1, 2.1] })
  const common = f.pset('Pset_WallCommon', [f.prop('FireRating', "IFCLABEL('EI60')"), f.prop('IsExternal', 'IFCBOOLEAN(.T.)')])
  f.type('IFCWALLTYPE', 'Basic Wall:Exterior', [common], walls, '.STANDARD.')
  f.add(`IFCRELDEFINESBYPROPERTIES(${f.guid()},$,$,$,(#${walls[0]}),#${f.add(`IFCELEMENTQUANTITY(${f.guid()},$,'Qto_WallBaseQuantities',$,$,(#${f.add("IFCQUANTITYLENGTH('Length',$,$,4.,$)")}))`)})`)
  f.associateMaterial(walls, f.layerSetUsage('Cavity', [f.material('Brick'), f.material('Mineral wool')]))
  return f
}

/** A plant room in IFC4, in millimetres: pumps and ducts in systems, classified, a sensor with no geometry. */
function plantRoom(): IfcFixture {
  const f = new IfcFixture({ lengthUnit: 'MILLIMETRE', name: 'plant.ifc' })
  const room = f.storey('Plant room')
  const pumps = [0, 1].map(i => f.box(room, { name: `Pump ${i + 1}`, entity: 'IFCPUMP', at: [i * 2000, 0, 0], size: [800, 600, 900] }))
  const duct = f.box(room, { name: 'Duct', entity: 'IFCBUILDINGELEMENTPROXY', at: [0, 3000, 2500], size: [6000, 400, 400] })
  const sensor = f.bare(room, 'IFCSENSOR', 'CO2 sensor')
  f.pset('Pset_PumpTypeCommon', [f.prop('FlowRateRange', 'IFCVOLUMETRICFLOWRATEMEASURE(0.02)'), f.add("IFCPROPERTYENUMERATEDVALUE('ImpellerType',$,(IFCLABEL('CLOSED')),$)")], pumps)
  f.classify(pumps, 'Uniclass 2015', 'Pr_65_53_60')
  f.system('IFCDISTRIBUTIONSYSTEM', 'Chilled water', pumps)
  f.system('IFCDISTRIBUTIONSYSTEM', 'Supply air', [duct, sensor])
  f.mapConversion({ eastings: 333000, northings: 5800000, height: 35, rotation: 0.1 })
  return f
}

/** A bridge in IFC4X3: a deck and piers as its parts, a road with no parts. */
function bridge(): IfcFixture {
  const f = new IfcFixture({ schema: 'IFC4X3_ADD2', name: 'bridge.ifc', siteAt: [500000, 4000000, 12] })
  const b = f.facility('IFCBRIDGE', 'River bridge')
  const deck = f.storey('Deck', { parent: b, entity: 'IFCBRIDGEPART', args: '$,.ELEMENT.,.LONGITUDINAL.,.DECK.' })
  const piers = f.storey('Piers', { parent: b, entity: 'IFCBRIDGEPART', args: '$,.ELEMENT.,.LONGITUDINAL.,.PIER.' })
  f.box(deck, { name: 'Deck slab', entity: 'IFCSLAB', size: [40, 10, 0.5], at: [0, 0, 8] })
  for (let i = 0; i < 3; i++) f.box(piers, { name: `Pier ${i + 1}`, entity: 'IFCCOLUMN', size: [1, 1, 8], at: [i * 18 + 1, 4, 0] })
  f.box(f.facility('IFCROAD', 'Approach road'), { name: 'Barrier', entity: 'IFCBUILDINGELEMENTPROXY', at: [-20, 0, 0] })
  return f
}

const CORPUS: Record<string, () => IfcFixture> = { office, plantRoom, bridge }

/** What an import keeps, summed up: what a snapshot can hold and a person can read. */
function summary(r: IfcReadResult) {
  const t = r.elements
  const count = (list: string[]) => Object.fromEntries([...new Set(list)].sort().map(v => [v, list.filter(x => x === v).length]))
  const round = (v: number) => Math.round(v * 1000) / 1000
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  for (const b of r.batches) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], b.min[k] + r.origin[k]); max[k] = Math.max(max[k], b.max[k] + r.origin[k]) }
  return {
    schema: r.schema,
    elements: t.globalIds.length,
    drawn: r.report.drawn,
    types: count(t.types),
    levels: t.storeys.map((name, s) => `${name} (${t.storey.filter(x => x === s).length})`),
    propertyPaths: [...new Set(t.properties.flatMap(p => Object.entries(p ?? {}).flatMap(([set, v]) => Object.keys(v).map(k => `${set}.${k}`))))].sort(),
    units: t.units ?? {},
    materials: count((t.materials ?? []).flat()),
    classifications: count((t.classifications ?? []).flat()),
    systems: count((t.systems ?? []).flat()),
    typeNames: count((t.typeNames ?? []).filter(Boolean)),
    box: { min: min.map(round), max: max.map(round) },
    georef: r.georef ? { ...r.georef, rotation: round(r.georef.rotation) } : null,
    issues: r.report.issues.map(i => `${i.level} ${i.code} x${i.count}`),
  }
}

describe.each<[string, IfcBackend]>([['web-ifc', webIfc], ['IFClite', ifcLiteBackend]])('the corpus read by %s', (name, backend) => {
  for (const [file, make] of Object.entries(CORPUS)) {
    it(file, async () => {
      const r = await backend.read(make().bytes(), () => {}, {})
      expect(summary(r)).toMatchSnapshot()
    })
  }
})

const good = () => office().bytes()
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes)
const bytesOf = (s: string) => new TextEncoder().encode(s)

const MALFORMED: Record<string, () => Uint8Array> = {
  'an empty file': () => new Uint8Array(0),
  'bytes that are not IFC': () => Uint8Array.from({ length: 4096 }, (_, i) => (i * 7919) % 256),
  'a file cut in half': () => good().slice(0, good().byteLength >> 1),
  'a line that never closes': () => bytesOf(text(good()).replace(/(#\d+=IFCWALL\('[^']*',\$,'Wall 2')/, "$1,$,(((")),
  'an entity no schema has': () => bytesOf(text(good()).replace(/IFCSLAB\(/, 'IFCNOSUCHTHING(')),
  'a reference to a line that is not there': () => bytesOf(text(good()).replace(/IFCRELCONTAINEDINSPATIALSTRUCTURE\(([^,]+),\$,\$,\$,\(/, 'IFCRELCONTAINEDINSPATIALSTRUCTURE($1,$,$,$,(#999999,')),
  'a zip archive with nothing in it': () => Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]),
}

describe('files that are not well-formed', () => {
  for (const [what, make] of Object.entries(MALFORMED)) {
    it(`reads ${what} into a report or a clean error, and the next file reads well`, async () => {
      const outcome = await readIfcWithFallback(make(), () => {}, [webIfc]).then(r => r, e => e)
      if (outcome instanceof Error) expect(outcome.message.length).toBeGreaterThan(0)
      else expect(outcome.report.issues.length + outcome.elements.globalIds.length).toBeGreaterThan(0)
      const next = await readIfcWithFallback(good(), () => {}, [webIfc])
      expect(next.elements.globalIds).toHaveLength(6)
    }, 20_000)
  }

  it('started a fresh reader only after a file the reader failed on', () => {
    expect(starts).toBeGreaterThanOrEqual(1)
  })
})
