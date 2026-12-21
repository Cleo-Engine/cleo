import { describe, expect, it } from 'vitest'
import { IfcAPI } from 'web-ifc'
import { quat, vec3 } from 'gl-matrix'
import { elementAlignment } from 'cleo/elements/georef'
import { readIfc, type IfcReadResult } from '../src/utils/ifcRead'
import { IfcFixture } from './helpers/ifcFixtures'

// Models read from separate IFC files lining up (src/elements/georef.ts, utils/ifc/georef.ts): each is moved to its
// own origin when read, and placed back by its origin's difference from another's, or by the map both stand on.

const api = new IfcAPI()
await api.Init(undefined, true)
const read = (f: IfcFixture) => readIfc(api as any, f.bytes())

/** The box of every vertex of a model placed at `offset`, turned `yaw` about Y. */
function placedBox(r: IfcReadResult, offset: readonly number[] = [0, 0, 0], yaw = 0) {
  const q = quat.setAxisAngle(quat.create(), [0, 1, 0], yaw)
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  const p = vec3.create()
  for (const b of r.batches) for (let i = 0; i < b.positions.length; i += 3) {
    vec3.transformQuat(p, [b.positions[i], b.positions[i + 1], b.positions[i + 2]], q)
    for (let k = 0; k < 3; k++) { const v = p[k] + offset[k]; min[k] = Math.min(min[k], v); max[k] = Math.max(max[k], v) }
  }
  return { min, max }
}

const expectSameBox = (a: { min: number[]; max: number[] }, b: { min: number[]; max: number[] }) => {
  for (let k = 0; k < 3; k++) {
    expect(Math.abs(a.min[k] - b.min[k])).toBeLessThan(1e-3)
    expect(Math.abs(a.max[k] - b.max[k])).toBeLessThan(1e-3)
  }
}

describe('models from separate files', () => {
  it('line up by the project coordinates they share, 100 km from the files\' zero', async () => {
    // One wall, at file point (100001, 50002, 33), in two files whose sites stand in different places.
    const a = new IfcFixture({ siteAt: [100000, 50000, 30] })
    a.box(a.storey('L1'), { name: 'Wall', at: [1, 2, 3] })
    const b = new IfcFixture({ siteAt: [100010, 50020, 33] })
    b.box(b.storey('L1'), { name: 'Wall', at: [-9, -18, 0] })
    const ra = await read(a), rb = await read(b)
    expect(ra.georef).toBeNull()
    const alignment = elementAlignment({ origin: ra.origin }, { origin: rb.origin })
    expect(alignment.basis).toBe('project')
    expectSameBox(placedBox(rb, alignment.offset, alignment.yaw), placedBox(ra))
  })

  it('line up by the map both stand on, however differently their files are turned', async () => {
    // The same wall, 4 m north and 0.2 m east-west, from a file whose X is east and one whose X is north.
    const a = new IfcFixture()
    a.mapConversion({ eastings: 500000, northings: 5700000, height: 100 })
    a.box(a.storey('L1'), { name: 'Wall', at: [0.8, 2, 3], size: [0.2, 4, 3] })
    const b = new IfcFixture()
    b.mapConversion({ eastings: 500021, northings: 5699992, height: 100, rotation: Math.PI / 2 })
    b.box(b.storey('L1'), { name: 'Wall', at: [10, 20, 3], size: [4, 0.2, 3] })
    const ra = await read(a), rb = await read(b)
    expect(ra.georef).toMatchObject({ crs: 'EPSG:25832', eastings: 500000, northings: 5700000, height: 100, rotation: 0 })
    expect(rb.georef!.rotation).toBeCloseTo(Math.PI / 2, 9)
    const alignment = elementAlignment({ origin: ra.origin, georef: ra.georef }, { origin: rb.origin, georef: rb.georef })
    expect(alignment.basis).toBe('map')
    expectSameBox(placedBox(rb, alignment.offset, alignment.yaw), placedBox(ra))
  })

  it('takes a map in millimetres to metres', async () => {
    const f = new IfcFixture()
    const mm = f.add('IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.)')
    f.mapConversion({ eastings: 500000000, northings: 5700000000, mapUnit: mm, scale: 0.001 })
    f.box(f.storey('L1'))
    const r = await read(f)
    expect(r.georef).toMatchObject({ eastings: 500000, northings: 5700000, scale: 0.001 })
    expect(r.report.issues.find(i => i.code === 'georef-scale')).toBeTruthy()
  })
})
