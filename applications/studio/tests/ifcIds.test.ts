import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { IfcAPI } from 'web-ifc'
import { checkIds, parseIds } from 'cleo/elements/ids/ids'
import { readIfc } from '../src/utils/ifcRead'
import { IfcFixture } from './helpers/ifcFixtures'

// An IFC file read into an Element Model and checked against an IDS file (src/elements/ids, the card's Check against
// IDS): the facets the model keeps checked, the rest said to be not checked.

describe('checking an imported model against an IDS file', async () => {
  const api = new IfcAPI()
  await api.Init(undefined, true)
  const f = new IfcFixture()
  const level = f.storey('Ground')
  const good = f.box(level, { name: 'Wall A' })
  const bad = f.box(level, { name: 'Wall B', at: [5, 0, 0] })
  const pump = f.box(level, { name: 'Pump', entity: 'IFCPUMP', at: [10, 0, 0] })
  f.pset('Pset_WallCommon', [f.prop('FireRating', "IFCLABEL('EI60')")], [good])
  f.pset('Pset_WallCommon', [f.prop('FireRating', "IFCLABEL('none')")], [bad])
  f.associateMaterial([good, bad], f.material('Brick'))
  f.classify([pump], 'Uniclass 2015', 'Pr_65_53_60')
  const model = await readIfc(api as any, f.bytes())
  const results = checkIds(parseIds(readFileSync(path.join(__dirname, 'fixtures', 'ids', 'handover.ids'), 'utf8')), model.elements)

  it('fails the wall without an accepted fire rating', () => {
    expect(results[0].status).toBe('fail')
    expect(results[0].failed.map(i => model.elements.names[i])).toEqual(['Wall B'])
  })

  it('passes the classified pump', () => {
    expect(results[1]).toMatchObject({ status: 'pass', failed: [] })
  })

  it('says what it could not check', () => {
    expect(results[2].status).toBe('unchecked')
  })
})
