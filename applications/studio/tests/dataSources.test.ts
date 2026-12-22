import { describe, expect, it } from 'vitest'
import { DataBindingNode, MapTilesNode, Node, OPEN_MAP_SOURCES, Scene, dataHub, setDataSourceConfig, setMapSourceConfig } from 'cleo'
import { dataSourcesOf, mapSourcesOf, parseProjectSettings, projectSettingsConfig } from '../src/features/options/projectSettings'
import { mapAddressProblem } from '../src/features/options/MapSourcesSection'
import { pickChoices, type PickContext } from '../src/features/nodeInspector/scriptEditor/pickSources'

// Live data in Studio: the project's data sources (Options ▸ Project ▸ Data) as they are kept and published, and what a
// Data Binding's Source, Field and Property pickers offer.

describe('the project\'s data sources', () => {
  it('stay absent until one is made, and are published only when there are some', () => {
    const plain = parseProjectSettings({})
    expect(plain.data).toBeUndefined()
    expect(dataSourcesOf(plain)).toEqual([])
    expect(projectSettingsConfig(plain).data).toBeUndefined()
  })

  it('keep sources with an id and a name, once each, and publish them as they are', () => {
    const s = parseProjectSettings({ data: { sources: [
      { id: 'a', name: 'Sensors', transport: 'mqtt', topics: ['plant/#'], fields: [{ name: 'temp', type: 'number' }] },
      { id: 'a', name: 'Duplicate' },
      { id: '', name: 'No id' },
      { id: 'b', name: '  ' },
      'nonsense',
    ] } })
    expect(dataSourcesOf(s).map(x => x.name)).toEqual(['Sensors'])
    expect(projectSettingsConfig(s).data).toEqual({ sources: [
      { id: 'a', name: 'Sensors', transport: 'mqtt', topics: ['plant/#'], fields: [{ name: 'temp', type: 'number' }] },
    ] })
  })

  it('never carry a token', () => {
    const s = parseProjectSettings({ data: { sources: [{ id: 'a', name: 'Sensors', auth: 'token', url: 'wss://x' }] } })
    expect(JSON.stringify(projectSettingsConfig(s))).not.toMatch(/token":"[^"]*[A-Za-z0-9]{8}/)
    expect(Object.keys(dataSourcesOf(s)[0])).not.toContain('token')
  })
})

describe('a Data Binding\'s pickers', () => {
  const ctx = (sources: PickContext['dataSources']): PickContext => ({ sceneRoot: null, rigs: [], animations: [], templates: [], dataSources: sources })

  function scene() {
    const s = new Scene()
    const pump = new Node('Pump')
    pump.setVariable('temp', 0, 'number')
    s.addNode(pump)
    const binding = new DataBindingNode('Binding')
    pump.addChild(binding)
    return { s, pump, binding }
  }

  it('offers the project\'s sources by name, holding their ids', () => {
    const { binding } = scene()
    expect(pickChoices('dataSource', binding, ctx([{ id: 'a', name: 'Sensors', fields: [] }]))).toEqual([{ value: 'a', label: 'Sensors' }])
  })

  it('offers its source\'s declared fields, then those its latest reading carries', () => {
    const { binding } = scene()
    setDataSourceConfig([{ id: 'fs', name: 'Field source', transport: 'page', key: 'id' }])
    dataHub().push('Field source', [{ id: 'p', temp: 1, state: 'on' }])
    binding.source = 'fs'
    const choices = pickChoices('dataField', binding, ctx([{ id: 'fs', name: 'Field source', fields: [{ name: 'pressure' }] }]))
    expect(choices.map(c => c.value)).toEqual(['pressure', 'id', 'temp', 'state'])
    setDataSourceConfig([])
  })

  it('offers the properties of the node it writes to', () => {
    const { binding } = scene()
    const paths = pickChoices('propertyPath', binding, ctx([])).map(c => c.value)
    expect(paths).toContain('position')
    expect(paths).toContain('visible')
    expect(paths).toContain('variables.temp.value')
  })

  it('offers the first matching node\'s properties when it matches', () => {
    const { s, binding } = scene()
    const floor = new Node('Floor')
    s.addNode(floor)
    const room = new Node('R1')
    room.setVariable('level', 0, 'number')
    floor.addChild(room)
    binding.target = 'match'
    binding.matchRootId = floor.id
    expect(pickChoices('propertyPath', binding, ctx([])).map(c => c.value)).toContain('variables.level.value')
  })
})

describe('the project\'s own map sources', () => {
  it('are kept and published beside the data sources, or without any', () => {
    const maps = [{ id: 'm', name: 'Survey', url: 'tiles/{z}/{x}/{y}.png', maxZoom: 20 }]
    const s = parseProjectSettings({ data: { sources: [], maps: [...maps, { id: 'm', name: 'Again' }, { id: 'n' }, null] } })
    expect(mapSourcesOf(s)).toEqual(maps)
    expect(projectSettingsConfig(s).data).toEqual({ maps })
    const both = parseProjectSettings({ data: { sources: [{ id: 'a', name: 'Sensors', fields: [] }], maps } })
    expect(projectSettingsConfig(both).data).toEqual({ sources: [{ id: 'a', name: 'Sensors', fields: [] }], maps })
    expect(mapSourcesOf(parseProjectSettings({ data: { sources: [] } }))).toEqual([])
    expect(projectSettingsConfig(parseProjectSettings({ data: { sources: [] } })).data).toBeUndefined()
  })

  it('are offered after the open ones, pictures and heights apart', () => {
    setMapSourceConfig([{ id: 'm', name: 'Survey', url: 'x' }, { id: 'h', name: 'Survey heights', url: 'x', holds: 'terrain' }])
    const ctx: PickContext = { sceneRoot: null, rigs: [], animations: [], templates: [] }
    const node = new MapTilesNode('Map')
    const pictures = pickChoices('mapImagery', node, ctx), heights = pickChoices('mapTerrain', node, ctx)
    setMapSourceConfig([])
    expect(pictures.at(-1)).toEqual({ value: 'm', label: 'Survey', group: 'This project' })
    expect(heights.at(-1)).toEqual({ value: 'h', label: 'Survey heights', group: 'This project' })
    expect(pictures.length + heights.length).toBe(OPEN_MAP_SOURCES.length + 2)
    // What a new node draws is among them.
    expect(pictures.map(c => c.value)).toContain(node.imagery)
    expect(heights.map(c => c.value)).toContain(node.terrain)
  })

  it('say what an address lacks', () => {
    expect(mapAddressProblem('https://t/{z}/{x}/{y}.png')).toBeNull()
    expect(mapAddressProblem('tiles/{z}/{x}/{-y}.png')).toBeNull()
    expect(mapAddressProblem('')).toMatch(/missing/)
    expect(mapAddressProblem('https://t/{z}/{x}.png')).toMatch(/\{y\}/)
    expect(mapAddressProblem('D:\\tiles\\{z}\\{x}\\{y}.png')).toMatch(/desktop application/)
  })
})
