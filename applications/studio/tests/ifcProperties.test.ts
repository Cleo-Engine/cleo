import { describe, expect, it } from 'vitest'
import { IfcAPI } from 'web-ifc'
import { readIfc } from '../src/utils/ifcRead'
import { IfcFixture, type IfcSchema } from './helpers/ifcFixtures'

// Property and quantity sets as an IFC import keeps them (utils/ifc/properties.ts, units.ts): every value kind with a
// plain form, a type's sets under the element's own, IFC4's lists of sets, units; and GlobalIds checked.

const api = new IfcAPI()
await api.Init(undefined, true)
const read = (f: IfcFixture) => readIfc(api as any, f.bytes())
const issue = (r: Awaited<ReturnType<typeof read>>, code: string) => r.report.issues.find(i => i.code === code)

describe('property values', async () => {
  const f = new IfcFixture()
  const level = f.storey('L1')
  const wall = f.box(level, { name: 'W' })
  f.pset('Pset_Values', [
    f.prop('Label', "IFCLABEL('EI60')"),
    f.prop('Flag', 'IFCBOOLEAN(.T.)'),
    f.prop('Unknown', 'IFCLOGICAL(.U.)'),
    f.prop('Height', 'IFCLENGTHMEASURE(2.5)'),
    f.prop('Count', 'IFCINTEGER(4)'),
    f.prop('Ratio', 'IFCREAL(0.25)'),
    f.add("IFCPROPERTYENUMERATEDVALUE('Status',$,(IFCLABEL('NEW')),$)"),
    f.add("IFCPROPERTYENUMERATEDVALUE('Modes',$,(IFCLABEL('A'),IFCLABEL('B')),$)"),
    f.add("IFCPROPERTYLISTVALUE('Speeds',$,(IFCREAL(1.),IFCREAL(2.5)),$)"),
    f.add('IFCPROPERTYBOUNDEDVALUE(\'Temperature\',$,IFCTHERMODYNAMICTEMPERATUREMEASURE(30.),IFCTHERMODYNAMICTEMPERATUREMEASURE(10.),$,IFCTHERMODYNAMICTEMPERATUREMEASURE(20.))'),
    f.add(`IFCCOMPLEXPROPERTY('Panel',$,'P',(#${f.prop('Width', 'IFCLENGTHMEASURE(1.2)')},#${f.prop('Glazed', 'IFCBOOLEAN(.F.)')}))`),
    f.add("IFCPROPERTYREFERENCEVALUE('Doc',$,$,$)"),
  ], [wall])
  f.add(`IFCRELDEFINESBYPROPERTIES(${f.guid()},$,$,$,(#${wall}),#${f.add(`IFCELEMENTQUANTITY(${f.guid()},$,'Qto_WallBaseQuantities',$,$,(#${f.add("IFCQUANTITYLENGTH('Length',$,$,4.,$)")},#${f.add("IFCQUANTITYAREA('NetSideArea',$,$,12.,$)")},#${f.add("IFCQUANTITYVOLUME('NetVolume',$,$,2.4,$)")},#${f.add("IFCQUANTITYCOUNT('Pieces',$,$,3.,$)")}))`)})`)
  const r = await read(f)
  const props = r.elements.properties[0]!

  it('keeps numbers written as measures: lengths, counts, reals', () => {
    expect(props.Pset_Values).toMatchObject({ Height: 2.5, Count: 4, Ratio: 0.25 })
  })

  it('keeps every quantity', () => {
    expect(props.Qto_WallBaseQuantities).toEqual({ Length: 4, NetSideArea: 12, NetVolume: 2.4, Pieces: 3 })
  })

  it('keeps text, on/off and unknown', () => {
    expect(props.Pset_Values).toMatchObject({ Label: 'EI60', Flag: true, Unknown: 'UNKNOWN' })
  })

  it('keeps enumerations and lists, one value as itself, several joined', () => {
    expect(props.Pset_Values).toMatchObject({ Status: 'NEW', Modes: 'A, B', Speeds: '1, 2.5' })
  })

  it('keeps a bounded value\'s bounds and set point, and a complex property\'s parts', () => {
    expect(props.Pset_Values).toMatchObject({
      'Temperature.Upper': 30, 'Temperature.Lower': 10, 'Temperature.SetPoint': 20, 'Panel.Width': 1.2, 'Panel.Glazed': false,
    })
  })

  it('reports what it does not keep', () => {
    expect(issue(r, 'property-not-kept')).toMatchObject({ count: 1, examples: ['Pset_Values.Doc'] })
  })

  it('labels each value with the project\'s unit for what it measures', () => {
    expect(r.elements.units).toMatchObject({
      'Pset_Values.Height': 'm', 'Qto_WallBaseQuantities.Length': 'm', 'Qto_WallBaseQuantities.NetSideArea': 'm²',
      'Qto_WallBaseQuantities.NetVolume': 'm³', 'Pset_Values.Panel.Width': 'm',
    })
    expect(r.elements.units?.['Pset_Values.Count']).toBeUndefined()
    expect(r.elements.units?.['Qto_WallBaseQuantities.Pieces']).toBeUndefined()
  })
})

describe('units', () => {
  it('keeps values in the file\'s units, labelled so, and names a property\'s own unit', async () => {
    const f = new IfcFixture({ lengthUnit: 'MILLIMETRE' })
    const wall = f.box(f.storey('L1'), { name: 'W', size: [4000, 200, 3000] })
    const watt = f.add('IFCSIUNIT(*,.POWERUNIT.,.KILO.,.WATT.)')
    const kelvin = f.add('IFCSIUNIT(*,.THERMODYNAMICTEMPERATUREUNIT.,$,.KELVIN.)')
    const metre = f.add('IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)')
    const e1 = f.add(`IFCDERIVEDUNITELEMENT(#${watt},1)`)
    const e2 = f.add(`IFCDERIVEDUNITELEMENT(#${metre},-2)`)
    const e3 = f.add(`IFCDERIVEDUNITELEMENT(#${kelvin},-1)`)
    const u = f.add(`IFCDERIVEDUNIT((#${e1},#${e2},#${e3}),.THERMALTRANSMITTANCEUNIT.,$)`)
    const degree = f.add(`IFCCONVERSIONBASEDUNIT(#${f.add('IFCDIMENSIONALEXPONENTS(0,0,0,0,0,0,0)')},.PLANEANGLEUNIT.,'DEGREE',#${f.add(`IFCMEASUREWITHUNIT(IFCPLANEANGLEMEASURE(0.0174532925199433),#${f.add('IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)')})`)})`)
    f.pset('Pset_WallCommon', [
      f.prop('Width', 'IFCPOSITIVELENGTHMEASURE(200.)'),
      f.prop('ThermalTransmittance', 'IFCTHERMALTRANSMITTANCEMEASURE(0.24)', u),
      f.prop('Slope', 'IFCPLANEANGLEMEASURE(90.)', degree),
    ], [wall])
    const r = await read(f)
    expect(r.elements.properties[0]!.Pset_WallCommon).toEqual({ Width: 200, ThermalTransmittance: 0.24, Slope: 90 })
    expect(r.elements.units).toEqual({
      'Pset_WallCommon.Width': 'mm', 'Pset_WallCommon.ThermalTransmittance': 'kW·m⁻²·K⁻¹', 'Pset_WallCommon.Slope': '°',
    })
    // The geometry is in metres whatever the file's unit.
    const b = r.batches[0]
    expect(b.max[0] - b.min[0]).toBeCloseTo(4, 3)
  })
})

describe.each<IfcSchema>(['IFC2X3', 'IFC4'])('a type\'s property sets (%s)', schema => {
  it('reach every element of the type, with the element\'s own values winning property by property', async () => {
    const f = new IfcFixture({ schema })
    const level = f.storey('L1')
    const a = f.box(level, { name: 'A' })
    const b = f.box(level, { name: 'B', at: [5, 0, 0] })
    const typeSet = f.pset('Pset_WallCommon', [f.prop('FireRating', "IFCLABEL('EI30')"), f.prop('IsExternal', 'IFCBOOLEAN(.F.)')])
    const maker = f.pset('Pset_ManufacturerTypeInformation', [f.prop('Manufacturer', "IFCLABEL('Acme')")])
    f.type('IFCWALLTYPE', 'Basic Wall:Exterior 300', [typeSet, maker], [a, b], '.STANDARD.')
    f.pset('Pset_WallCommon', [f.prop('FireRating', "IFCLABEL('EI90')")], [b])
    const r = await read(f)
    const at = (name: string) => r.elements.names.indexOf(name)
    expect(r.elements.properties[at('A')]).toEqual({
      Pset_WallCommon: { FireRating: 'EI30', IsExternal: false },
      Pset_ManufacturerTypeInformation: { Manufacturer: 'Acme' },
    })
    expect(r.elements.properties[at('B')]).toEqual({
      Pset_WallCommon: { FireRating: 'EI90', IsExternal: false },
      Pset_ManufacturerTypeInformation: { Manufacturer: 'Acme' },
    })
    expect(r.elements.typeNames).toEqual(['Basic Wall:Exterior 300', 'Basic Wall:Exterior 300'])
  })
})

describe('sets tied to an element', () => {
  it('reads an IFC4 relation that names a list of sets', async () => {
    const f = new IfcFixture()
    const wall = f.box(f.storey('L1'), { name: 'W' })
    const one = f.pset('Pset_A', [f.prop('X', 'IFCINTEGER(1)')])
    const two = f.pset('Pset_B', [f.prop('Y', 'IFCINTEGER(2)')])
    f.definesByProperties([wall], `(#${one},#${two})`)
    const r = await read(f)
    expect(r.elements.properties[0]).toEqual({ Pset_A: { X: 1 }, Pset_B: { Y: 2 } })
  })

  it('merges two sets of one name rather than keeping the last', async () => {
    const f = new IfcFixture()
    const wall = f.box(f.storey('L1'), { name: 'W' })
    f.pset('Custom', [f.prop('X', 'IFCINTEGER(1)')], [wall])
    f.pset('Custom', [f.prop('Y', 'IFCINTEGER(2)')], [wall])
    const r = await read(f)
    expect(r.elements.properties[0]).toEqual({ Custom: { X: 1, Y: 2 } })
  })

  it('shares one set between the elements that have only it', async () => {
    const f = new IfcFixture()
    const level = f.storey('L1')
    const a = f.box(level, { name: 'A' }), b = f.box(level, { name: 'B', at: [5, 0, 0] })
    f.pset('Shared', [f.prop('X', 'IFCINTEGER(1)')], [a, b])
    const r = await read(f)
    expect(r.elements.properties[0]!.Shared).toBe(r.elements.properties[1]!.Shared)
  })
})

describe('GlobalIds', () => {
  it('reports ids that are duplicated or not IFC\'s, keeping every element', async () => {
    const f = new IfcFixture()
    const level = f.storey('L1')
    f.box(level, { name: 'A', guid: '2O2Fr$t4X7Zf8NOew3FLOH' })
    f.box(level, { name: 'B', at: [5, 0, 0], guid: '2O2Fr$t4X7Zf8NOew3FLOH' })
    f.box(level, { name: 'C', at: [10, 0, 0], guid: 'wall-3' })
    const r = await read(f)
    expect(r.elements.globalIds).toHaveLength(3)
    expect(issue(r, 'duplicate-global-id')).toMatchObject({ count: 1, examples: ['2O2Fr$t4X7Zf8NOew3FLOH'] })
    expect(issue(r, 'invalid-global-id')).toMatchObject({ count: 1, examples: ['wall-3'] })
  })
})
