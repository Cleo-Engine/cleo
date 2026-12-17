import { afterEach, describe, expect, it } from 'vitest'
import { Camera, CameraNode, App, Node, Scene, setGameHost, type CleoEngine } from 'cleo'
import { EmbedError, createEmbedCommands, selectNodes, type EmbedHost } from '../src/player/embed/commands'
import { DEFAULT_EMBED_CONFIG, type EmbedPermission, type EmbedRequest } from '../src/player/embed/protocol'

// What a page that embeds an application may ask of it (src/player/embed/commands.ts), answered from a live scene.

function world() {
  const scene = new Scene()
  const building = new Node('Building')
  const floor = new Node('Floor 2')
  const pumpA = new Node('Pump')
  const pumpB = new Node('Pump')
  pumpA.setGroups(['pumps'])
  pumpB.setGroups(['pumps'])
  pumpA.setVariable('temp', 21, 'number')
  scene.addNode(building)
  building.addChild(floor)
  floor.addChild(pumpA)
  floor.addChild(pumpB)
  const camera = new CameraNode('Camera', new Camera({}))
  scene.addNode(camera)
  scene.setActiveCamera(camera)
  scene.root.updateTransforms(null)
  return { scene, building, floor, pumpA, pumpB, camera }
}

function commands(scene: Scene, overrides: Partial<EmbedHost> = {}, permissions: Partial<Record<EmbedPermission, boolean>> = {}) {
  const emitted: [string, unknown][] = []
  const host: EmbedHost = {
    engine: { scene } as unknown as CleoEngine,
    currentSceneName: () => 'Plant',
    viewSize: () => ({ width: 800, height: 600 }),
    emitEvent: (name, payload) => { emitted.push([name, payload]) },
    ...overrides,
  }
  const run = createEmbedCommands(host, { ...DEFAULT_EMBED_CONFIG.permissions, ...permissions })
  return { run: (r: EmbedRequest) => run.run(r), emitted, dispose: () => run.dispose() }
}

afterEach(() => setGameHost(null))

describe('finding nodes', () => {
  it('names a node by its path, the second namesake with #1', () => {
    const { scene, pumpA, pumpB } = world()
    expect(selectNodes(scene, 'Building/Floor 2/Pump')).toEqual([pumpA])
    expect(selectNodes(scene, '/Building/Floor 2/Pump#1/')).toEqual([pumpB])
    expect(selectNodes(scene, 'Building/Nowhere')).toEqual([])
  })

  it('finds by id, name and group, each with its path', async () => {
    const { scene, pumpA, pumpB } = world()
    const { run } = commands(scene)
    expect(await run({ type: 'node.find', select: { id: pumpB.id } })).toEqual([
      { id: pumpB.id, path: 'Building/Floor 2/Pump#1', name: 'Pump', type: pumpB.nodeType },
    ])
    expect((await run({ type: 'node.find', select: { name: 'Pump' } }) as any[]).map(n => n.id)).toEqual([pumpA.id, pumpB.id])
    expect((await run({ type: 'node.find', select: { group: 'pumps' }, limit: 1 }) as any[]).length).toBe(1)
  })

  it('refuses a selector that names several nodes where one is needed, or none', async () => {
    const { scene } = world()
    const { run } = commands(scene)
    await expect(run({ type: 'node.get', node: { name: 'Pump' }, paths: ['visible'] })).rejects.toThrow(/several nodes/)
    await expect(run({ type: 'node.get', node: 'Building/Ghost', paths: ['visible'] })).rejects.toBeInstanceOf(EmbedError)
  })
})

describe('reading and writing', () => {
  it('reads properties by dotted path as plain data', async () => {
    const { scene, pumpA } = world()
    pumpA.setPosition([1, 2, 3])
    const { run } = commands(scene)
    const values = await run({ type: 'node.get', node: 'Building/Floor 2/Pump', paths: ['position', 'variables.temp.value', 'name', 'parent', 'nothing'] }) as any
    expect(values.position).toEqual([1, 2, 3])
    expect(values['variables.temp.value']).toBe(21)
    expect(values.name).toBe('Pump')
    expect(values.parent).toMatchObject({ name: 'Floor 2', path: 'Building/Floor 2' })
    expect(values.nothing).toBeNull()
  })

  it('writes a property, and says when it cannot', async () => {
    const { scene, pumpA } = world()
    const { run } = commands(scene)
    expect(await run({ type: 'node.set', node: { id: pumpA.id }, path: 'position', value: [4, 5, 6] })).toBe(true)
    expect(Array.from(pumpA.position)).toEqual([4, 5, 6])
    expect(await run({ type: 'node.set', node: { id: pumpA.id }, path: 'variables.temp.value', value: 30 })).toBe(true)
    expect(pumpA.getVariable('temp')).toBe(30)
    await expect(run({ type: 'node.set', node: { id: pumpA.id }, path: '_secret', value: 1 })).rejects.toThrow(/cannot be set/)
    await expect(run({ type: 'node.set', node: { id: pumpA.id }, path: 'no.such.thing', value: 1 })).rejects.toThrow(/cannot be set/)
  })

  it('hides a node', async () => {
    const { scene, floor, pumpA } = world()
    const { run } = commands(scene)
    await run({ type: 'node.setVisible', node: 'Building/Floor 2', visible: false })
    expect(floor.visible).toBe(false)
    expect(pumpA.visible).toBe(false)
  })

  it('refuses what the game does not let the page do', async () => {
    const { scene } = world()
    const { run } = commands(scene, {}, { write: false, camera: false })
    await expect(run({ type: 'node.set', node: 'Building', path: 'visible', value: false })).rejects.toThrow(/does not let the page change/)
    await expect(run({ type: 'camera.set', position: [0, 0, 0] })).rejects.toThrow(/move the camera/)
    // Reads stay open.
    expect(await run({ type: 'node.find', select: 'Building' })).toHaveLength(1)
  })
})

describe('the camera', () => {
  it('ends a flight on release and refuses a new command until the next scene', async () => {
    const { scene } = world()
    const engine: { scene?: Scene } = { scene }
    const { run } = commands(scene, { engine: engine as CleoEngine })
    const flight = run({ type: 'camera.flyTo', position: [0, 0, 10], target: [0, 0, 0], seconds: 2 })
    engine.scene = undefined
    await expect(run({ type: 'node.find', select: { name: 'Pump' } })).rejects.toThrow('No scene')
    await flight
  })

  it('stands where it is put, looking at the target', async () => {
    const { scene, camera } = world()
    const { run } = commands(scene)
    const state = await run({ type: 'camera.set', position: [0, 0, 10], target: [0, 0, 0] }) as any
    scene.root.updateTransforms(null)
    expect(state.node.name).toBe('Camera')
    expect(Array.from(camera.worldPosition)).toEqual([0, 0, 10])
    const fwd = camera.worldForward
    expect(fwd[0]).toBeCloseTo(0, 5)
    expect(fwd[1]).toBeCloseTo(0, 5)
    expect(fwd[2]).toBeCloseTo(-1, 5)
  })

  it('refuses a position that is not three numbers', async () => {
    const { scene } = world()
    const { run } = commands(scene)
    await expect(run({ type: 'camera.set', position: [0, 'a', 1] as any })).rejects.toThrow(/three finite numbers/)
  })

  it('switches to another camera, and refuses a node that is not one', async () => {
    const { scene, building } = world()
    const other = new CameraNode('Overview', new Camera({}))
    scene.addNode(other)
    const { run } = commands(scene)
    await run({ type: 'camera.use', node: 'Overview' })
    expect(scene.activeCamera).toBe(other)
    await expect(run({ type: 'camera.use', node: { id: building.id } })).rejects.toThrow(/not a camera/)
  })
})

describe('scenes, events and the rest', () => {
  it('lists and loads the game\'s scenes through the game host', async () => {
    const { scene } = world()
    const loaded: string[] = []
    setGameHost({ loadScene: name => { loaded.push(name) }, currentSceneName: () => 'Plant', sceneNames: () => ['Plant', 'Site'] })
    const { run } = commands(scene)
    expect(await run({ type: 'scene.list' })).toEqual(['Plant', 'Site'])
    expect(await run({ type: 'scene.current' })).toBe('Plant')
    await run({ type: 'scene.load', name: 'Site' })
    expect(loaded).toEqual(['Site'])
    await expect(run({ type: 'scene.load', name: 'Nowhere' })).rejects.toThrow(/no scene 'Nowhere'/)
    expect(App.sceneNames()).toEqual(['Plant', 'Site'])
  })

  it('passes an event on, and refuses a name that is none', async () => {
    const { scene } = world()
    const { run, emitted } = commands(scene)
    await run({ type: 'events.emit', name: 'Highlight', payload: { id: 'P-3' } })
    expect(emitted).toEqual([['Highlight', { id: 'P-3' }]])
    await expect(run({ type: 'events.emit', name: 'game:Win' })).rejects.toThrow(/not an event name/)
  })

  it('says when the game has no live data or cannot capture', async () => {
    const { scene } = world()
    const { run } = commands(scene)
    await expect(run({ type: 'data.push', source: 'Sensors', records: [] })).rejects.toThrow(/Live data/)
    await expect(run({ type: 'capture' })).rejects.toThrow(/cannot capture/)
  })

  it('picks nothing without a view', async () => {
    const { scene } = world()
    const { run } = commands(scene, { viewSize: () => null })
    expect(await run({ type: 'pick', x: 10, y: 10 })).toBeNull()
  })

  it('refuses a request it does not know', async () => {
    const { scene } = world()
    const { run } = commands(scene)
    await expect(run({ type: 'node.delete' } as any)).rejects.toThrow(/Unknown request/)
  })
})
