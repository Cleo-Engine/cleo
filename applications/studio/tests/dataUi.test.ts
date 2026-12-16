import { describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DataBindingNode, Node, Scene } from 'cleo'

// The live data pages draw: Options ▸ Project ▸ Data with a source picked, and a Data Binding's card with each mapping's
// own editor. Rendered to markup with Studio's state stubbed, as declaredSections.test.ts does.

const settings = {
  collisionLayers: [],
  data: { sources: [
    { id: 'a', name: 'Plant sensors', transport: 'mqtt', url: 'wss://broker.example/mqtt', topics: ['plant/#'], key: '$topic', auth: 'token',
      fields: [{ name: 'temp', path: 'readings.temp', type: 'number', unit: '°C' }], recording: [{ t: 0, payload: '{}' }, { t: 4, payload: '{}' }] },
    { id: 'b', name: 'From page', transport: 'page', fields: [] },
  ] },
}

vi.mock('@cleo/app-kit/docs/DocScope', async (original) => ({ ...(await original<any>()), useDocEntry: () => null }))
vi.mock('../src/features/EngineContext', () => ({
  useCleoEngine: () => ({
    eventEmitter: { on() {}, off() {}, emit() {} }, isPlayMode: false,
    editorScene: null, rigs: [], animations: [], templates: [], animControllers: [],
    inputMap: { maps: [] }, sceneList: [], projectSettings: settings, setProjectSettings() {}, scriptAssetOf: () => undefined, scriptAssets: [],
  }),
}))
vi.mock('../src/features/AssetLibraryContext', () => ({ useAssetLibrary: () => ({ soundSamples: [], tilesets: [] }) }))
vi.mock('../src/features/nodeInspector/NodeRefInput', () => ({ default: () => createElement('i', { 'data-picker': 'node' }) }))

const { default: DataSourcesOptions } = await import('../src/features/options/DataSourcesOptions')
const { DataBindingEditor } = await import('../src/features/data/DataBindingEditor')

describe('Options ▸ Project ▸ Data', () => {
  it('lists the sources and edits the first', () => {
    const html = renderToStaticMarkup(createElement(DataSourcesOptions))
    for (const text of ['Plant sensors', 'From page', 'Connection', 'Topics', 'User name', 'Test token', 'Messages', 'Fields', 'readings.temp', 'Recording', '2 messages over 4 s', 'Connect'])
      expect(html, text).toContain(text)
  })
})

describe('the Data Binding card', () => {
  function bound(mapping: unknown) {
    const scene = new Scene()
    const pump = new Node('Pump')
    scene.addNode(pump)
    const b = new DataBindingNode('Binding')
    pump.addChild(b)
    b.source = 'a'
    b.field = 'temp'
    b.property = 'visible'
    DataBindingNode.readSettings(b, { mapping })
    return b
  }

  it('draws the gradient, steps and lookup editors with their mapping', () => {
    expect(renderToStaticMarkup(createElement(DataBindingEditor, { node: bound({ kind: 'gradient' }) }))).toContain('Cool to hot')
    const steps = renderToStaticMarkup(createElement(DataBindingEditor, { node: bound({ kind: 'steps', steps: [{ at: 50, value: [1, 0, 0] }] }) }))
    expect(steps).toContain('Steps')
    expect(steps).toContain('1, 0, 0')
    const lookup = renderToStaticMarkup(createElement(DataBindingEditor, { node: bound({ kind: 'map', entries: [{ match: 'fault', value: '#ff0000' }], otherwise: true }) }))
    expect(lookup).toContain('Lookup')
    expect(lookup).toContain('fault')
    expect(lookup).toContain('Otherwise')
  })

  it('says what is missing', () => {
    const b = bound({ kind: 'direct' })
    b.property = ''
    b.source = 'gone'
    const html = renderToStaticMarkup(createElement(DataBindingEditor, { node: b }))
    expect(html).toContain('not in the project')
    expect(html).toContain('Pick the Property')
  })
})
