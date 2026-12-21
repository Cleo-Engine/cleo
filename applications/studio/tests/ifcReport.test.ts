import { describe, expect, it } from 'vitest'
import { IfcAPI } from 'web-ifc'
import { readIfc } from '../src/utils/ifcRead'
import { IfcFixture } from './helpers/ifcFixtures'

// What an IFC import keeps that has no geometry, and what it reports it could not read (utils/ifcRead.ts,
// src/elements/importReport.ts): nothing is left out without a word.

describe('an IFC import report', async () => {
  const api = new IfcAPI()
  await api.Init(undefined, true)

  const f = new IfcFixture()
  const level = f.storey('Level 1')
  f.box(level, { name: 'Wall' })
  const sensor = f.bare(level, 'IFCSENSOR', 'Room sensor')
  const assembly = f.bare(level, 'IFCELEMENTASSEMBLY', 'Truss')
  f.aggregate(assembly, [f.box(level, { name: 'Chord', entity: 'IFCBEAM', at: [0, 2, 0], uncontained: true })])
  f.broken(level, 'Broken wall')
  f.bare(level, 'IFCOPENINGELEMENT', 'Opening')
  f.pset('Pset_SensorTypeCommon', [f.prop('Kind', 'IFCLABEL(\'CO2\')')], [sensor])
  const result = await readIfc(api as any, f.bytes())
  const code = (c: string) => result.report.issues.find(i => i.code === c)

  it('keeps elements with no geometry in the table, after the drawn ones, with their storey and properties', () => {
    expect(result.elements.names.slice(0, 2).sort()).toEqual(['Chord', 'Wall'])
    expect(result.elements.names.slice(2).sort()).toEqual(['Broken wall', 'Room sensor', 'Truss'])
    const s = result.elements.names.indexOf('Room sensor')
    expect(result.elements.types[s]).toBe('IfcSensor')
    expect(result.elements.storeys[result.elements.storey[s]]).toBe('Level 1')
    expect(result.elements.properties[s]).toEqual({ Pset_SensorTypeCommon: { Kind: 'CO2' } })
    expect(result.report.elements).toBe(5)
    expect(result.report.drawn).toBe(2)
  })

  it('never makes an element of an opening', () => {
    expect(result.elements.types).not.toContain('IfcOpeningElement')
  })

  it('tells geometry that failed apart from elements that have none', () => {
    expect(code('geometry-failed')).toMatchObject({ level: 'warning', count: 1 })
    expect(code('no-geometry')).toMatchObject({ level: 'info', count: 2 })
    expect(code('no-geometry')!.examples).toHaveLength(2)
  })

  it('names the reader, and lists warnings before notes', () => {
    expect(result.report.reader).toMatch(/^web-ifc/)
    const levels = result.report.issues.map(i => i.level)
    expect(levels.indexOf('warning')).toBeLessThan(levels.indexOf('info'))
  })

  it('reports a file with nothing drawable as an error, not an empty model', async () => {
    const empty = new IfcFixture()
    empty.bare(empty.storey('Only'), 'IFCSENSOR', 'Lonely sensor')
    const read = await readIfc(api as any, empty.bytes())
    expect(read.report.issues[0]).toMatchObject({ code: 'nothing-drawn', level: 'error' })
    expect(read.elements.names).toEqual(['Lonely sensor'])
  })
})
