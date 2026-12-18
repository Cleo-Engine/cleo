import { describe, expect, it } from 'vitest'
import { IfcAPI } from 'web-ifc'
import { readIfc } from '../src/utils/ifcRead'
import { IfcFixture } from './helpers/ifcFixtures'

// What an element is besides its own attributes (utils/ifc/relations.ts, spatial.ts): its materials, classifications
// and systems, and the level it stands on, in buildings and in IFC4X3 infrastructure.

const api = new IfcAPI()
await api.Init(undefined, true)
const read = (f: IfcFixture) => readIfc(api as any, f.bytes())

describe('materials, classifications and systems', async () => {
  const f = new IfcFixture()
  const level = f.storey('Plant room')
  const pump = f.box(level, { name: 'Pump', entity: 'IFCPUMP' })
  const duct = f.box(level, { name: 'Duct', entity: 'IFCBUILDINGELEMENTPROXY', at: [5, 0, 0] })
  const wall = f.box(level, { name: 'Wall', at: [10, 0, 0] })
  const typed = f.box(level, { name: 'Typed wall', at: [15, 0, 0] })
  const steel = f.material('Steel'), brick = f.material('Brick'), insulation = f.material('Mineral wool')
  f.associateMaterial([pump], steel)
  f.associateMaterial([wall], f.layerSetUsage('Cavity wall', [brick, insulation, brick]))
  // A type's material and classification reach its elements that have none of their own.
  const wallType = f.type('IFCWALLTYPE', 'Basic Wall', [], [typed], '.STANDARD.')
  f.associateMaterial([wallType], brick)
  f.classify([wallType], 'Uniclass 2015', 'Ss_25_10_30')
  f.classify([pump], 'Uniclass 2015', 'Pr_65_53_60')
  f.classify([pump], 'OmniClass', '23-27 31 00')
  f.system('IFCDISTRIBUTIONSYSTEM', 'Supply air', [duct, pump])
  f.system('IFCSYSTEM', 'Fire protection', [pump])
  const r = await read(f)
  const at = (name: string) => r.elements.names.indexOf(name)

  it('keeps each element\'s materials, however its file nests them', () => {
    expect(r.elements.materials?.[at('Pump')]).toEqual(['Steel'])
    expect(r.elements.materials?.[at('Wall')]).toEqual(['Brick', 'Mineral wool'])
    expect(r.elements.materials?.[at('Typed wall')]).toEqual(['Brick'])
    expect(r.elements.materials?.[at('Duct')]).toEqual([])
  })

  it('keeps classifications as System:Code, a type\'s for its elements', () => {
    expect(r.elements.classifications?.[at('Pump')]).toEqual(['Uniclass 2015:Pr_65_53_60', 'OmniClass:23-27 31 00'])
    expect(r.elements.classifications?.[at('Typed wall')]).toEqual(['Uniclass 2015:Ss_25_10_30'])
  })

  it('keeps the systems each element belongs to', () => {
    expect(r.elements.systems?.[at('Pump')]).toEqual(['Supply air', 'Fire protection'])
    expect(r.elements.systems?.[at('Duct')]).toEqual(['Supply air'])
    expect(r.elements.systems?.[at('Wall')]).toEqual([])
  })

  it('shares one list between the elements with the same', () => {
    const none = r.elements.systems![at('Wall')]
    expect(r.elements.systems![at('Typed wall')]).toBe(none)
  })

  it('leaves a column out when no element has any', async () => {
    const plain = new IfcFixture()
    plain.box(plain.storey('L1'))
    const p = await read(plain)
    expect(p.elements.materials).toBeUndefined()
    expect(p.elements.systems).toBeUndefined()
    expect(p.elements.classifications).toBeUndefined()
  })
})

describe('levels', () => {
  it('names a level after its building when there are several', async () => {
    const f = new IfcFixture()
    f.box(f.storey('Level 1'), { name: 'A' })
    const placement = f.add(`IFCLOCALPLACEMENT(#${f.site.placement},#${f.axis})`)
    const tower = f.add(`IFCBUILDING(${f.guid()},$,'Tower B',$,$,#${placement},$,$,.ELEMENT.,$,$,$)`)
    f.aggregate(f.site.id, [tower])
    f.box(f.storey('Level 1', { parent: { id: tower, placement } }), { name: 'B', at: [20, 0, 0] })
    const r = await read(f)
    expect(r.elements.storeys).toEqual(['Building › Level 1', 'Tower B › Level 1'])
  })

  it('takes an IFC4X3 facility\'s parts as levels, and a facility with none as its own', async () => {
    const f = new IfcFixture({ schema: 'IFC4X3_ADD2' })
    const bridge = f.facility('IFCBRIDGE', 'River bridge')
    const deck = f.storey('Deck', { parent: bridge, entity: 'IFCBRIDGEPART', args: '$,.ELEMENT.,.LONGITUDINAL.,.DECK.' })
    const piers = f.storey('Piers', { parent: bridge, entity: 'IFCBRIDGEPART', args: '$,.ELEMENT.,.LONGITUDINAL.,.PIER.' })
    f.box(deck, { name: 'Deck slab', entity: 'IFCSLAB' })
    f.box(piers, { name: 'Pier 1', entity: 'IFCCOLUMN', at: [0, 0, -5] })
    const road = f.facility('IFCROAD', 'Approach road')
    f.box(road, { name: 'Barrier', entity: 'IFCBUILDINGELEMENTPROXY', at: [30, 0, 0] })
    const r = await read(f)
    const levelOf = (name: string) => r.elements.storeys[r.elements.storey[r.elements.names.indexOf(name)]]
    expect(levelOf('Deck slab')).toBe('River bridge › Deck')
    expect(levelOf('Pier 1')).toBe('River bridge › Piers')
    expect(levelOf('Barrier')).toBe('Approach road')
  })
})
