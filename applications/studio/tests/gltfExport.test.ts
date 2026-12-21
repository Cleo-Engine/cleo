import { describe, expect, it } from 'vitest'
import { GLTFLoader, Node } from 'cleo'
import { sceneGlb } from '@cleo/app-kit/gltf/sceneGlb'
import { textureIdsIn } from '../src/features/export/gltfExport'
import { applyImportExtras } from '../src/utils/modelImport'

// Export as glTF (app-kit gltf/sceneGlb.ts, Studio features/export/): a scene's nodes written as one .glb, read back by
// the engine's own glTF reader, and what an import keeps of a file's node extras.

/** One triangle facing +Z, as Model.serialize() writes geometry. */
const triangle = () => ({
  positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
  normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
  tangents: new Float32Array([1, 0, 0, 1, 0, 0, 1, 0, 0]),
  bitangents: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]),
  texCoords: new Float32Array([0, 0, 1, 0, 0, 1]),
  indices: new Uint32Array([0, 1, 2]),
})

/** A 1 x 1 PNG. */
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), c => c.charCodeAt(0))

function instances(): string {
  const records = new Float32Array([0, 0, 0, 0, 0, 0, 1, 1, 5, 0, 0, 0, 0, 0, 1, 2, 10, 0, 0, 0, 0.7071068, 0, 0.7071068, 1])
  let s = ''
  for (const b of new Uint8Array(records.buffer)) s += String.fromCharCode(b)
  return btoa(s)
}

const scene = [{
  name: 'Building', type: 'node', position: [10, 0, 0], rotation: [0, 90, 0], scale: [1, 1, 1],
  variables: { assetId: { type: 'string', value: 'B-7' }, floors: { type: 'number', value: 3 }, __materialId: { type: 'string', value: 'x' } },
  groups: ['twin'],
  children: [
    { name: 'Wall', type: 'model', position: [0, 2, 0], rotation: [0, 0, 0], scale: [2, 2, 2], variables: { tag: { type: 'string', value: 'W-1' } }, children: [],
      model: { geometry: triangle(), material: { type: 'pbr', baseColor: [0.8, 0.2, 0.1], roughness: 0.4, metallic: 0, textures: { baseColorTexture: 'brick.png' } } } },
    { name: 'Bolts', type: 'instancedModel', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], variables: {}, children: [],
      instancedModel: { prototype: { kind: 'mesh', name: 'Bolt', models: [{ geometry: triangle(), material: { type: 'pbr', baseColor: [0.5, 0.5, 0.5] } }], pivot: [0, 0.5, 0] }, instances: instances() } },
    { name: 'Lamp', type: 'light', lightType: 'point', light: { color: [1, 0.9, 0.8], intensity: 4 * Math.PI * 100, range: 12 }, position: [0, 3, 0], rotation: [0, 0, 0], scale: [1, 1, 1], variables: {}, children: [] },
    { name: 'Eye', type: 'camera', camera: { type: 'perspective', fov: 50, near: 0.2, far: 500 }, position: [0, 1.6, 8], rotation: [0, 0, 0], scale: [1, 1, 1], variables: {}, children: [] },
  ],
}]

/** The JSON chunk of a .glb. */
function jsonOf(glb: Uint8Array): any {
  const dv = new DataView(glb.buffer, glb.byteOffset)
  expect(dv.getUint32(0, true)).toBe(0x46546c67)
  const length = dv.getUint32(12, true)
  return JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + length)))
}

describe('a scene as glTF', () => {
  const glb = sceneGlb({ roots: scene, textures: [{ id: 'brick.png', bytes: PNG, mime: 'image/png' }], materials: [] })
  const json = jsonOf(glb)

  it('keeps the hierarchy, the names, the transforms and the extras', () => {
    const building = json.nodes[json.scenes[0].nodes[0]]
    expect(building.name).toBe('Building')
    expect(building.translation).toEqual([10, 0, 0])
    expect(building.rotation[1]).toBeCloseTo(Math.SQRT1_2, 5)
    expect(building.extras).toEqual({ assetId: 'B-7', floors: 3, cleoGroups: ['twin'] })
    expect(building.children.map((i: number) => json.nodes[i].name)).toEqual(['Wall', 'Bolts', 'Lamp', 'Eye'])
    const wall = json.nodes.find((n: any) => n.name === 'Wall')
    expect(wall.scale).toEqual([2, 2, 2])
    expect(json.meshes[wall.mesh].primitives).toHaveLength(1)
  })

  it('writes the material and embeds its image', () => {
    const wall = json.nodes.find((n: any) => n.name === 'Wall')
    const material = json.materials[json.meshes[wall.mesh].primitives[0].material]
    expect(material.pbrMetallicRoughness.baseColorFactor.slice(0, 3)).toEqual([0.8, 0.2, 0.1])
    expect(material.pbrMetallicRoughness.baseColorTexture.index).toBe(0)
    expect(json.images[0].mimeType).toBe('image/png')
  })

  it('draws an Instanced Model\'s prototype at every copy', () => {
    const bolts = json.nodes.find((n: any) => n.name === 'Bolts')
    const inst = bolts.extensions.EXT_mesh_gpu_instancing.attributes
    expect(json.accessors[inst.TRANSLATION].count).toBe(3)
    expect(json.extensionsUsed).toContain('EXT_mesh_gpu_instancing')
    expect(bolts.extras).toEqual({ cleoType: 'instancedModel' })
    // The pivot is taken out of the prototype's geometry: its first vertex sat at the pivot's height below it.
    const pos = json.accessors[json.meshes[bolts.mesh].primitives[0].attributes.POSITION]
    expect(pos.min[1]).toBeCloseTo(-0.5, 5)
  })

  it('writes the light and the camera on child nodes turned to look along glTF\'s -Z', () => {
    const lamp = json.nodes.find((n: any) => n.name === 'Lamp')
    const lightNode = json.nodes[lamp.children[0]]
    expect(lightNode.rotation).toEqual([0, 1, 0, 0])
    const light = json.extensions.KHR_lights_punctual.lights[lightNode.extensions.KHR_lights_punctual.light]
    expect(light.type).toBe('point')
    expect(light.intensity).toBeCloseTo(100, 4)
    expect(light.range).toBe(12)
    const eye = json.nodes.find((n: any) => n.name === 'Eye')
    const camera = json.cameras[json.nodes[eye.children[0]].camera]
    expect(camera.perspective.yfov).toBeCloseTo((50 * Math.PI) / 180, 6)
  })

  it('reads back through the engine\'s own reader, extras and all', async () => {
    const parsed = await new GLTFLoader().parseDescriptorsFromFiles([new File([glb as BlobPart], 'scene.glb')], false)
    const wall = parsed.meshes.find(m => m.name === 'Wall')!
    expect(wall).toBeTruthy()
    expect(wall.geometry.positions.length).toBe(9)
    wall.transform!.scale!.forEach(v => expect(v).toBeCloseTo(2, 5))
    // The part keeps what its node said of it: an import makes these its variables (applyImportExtras).
    expect(wall.extras).toEqual({ tag: 'W-1' })
    expect(parsed.images.length).toBeGreaterThan(0)
  })
})

describe('importing a file\'s extras', () => {
  it('keeps plain values as variables and the groups Studio wrote, and nothing of its own', () => {
    const node = new Node('Part')
    applyImportExtras(node, { assetId: 'P-3', level: 2, on: true, at: [1, 2, 3], cleoGroups: ['pumps'], cleoType: 'model', __secret: 'x', nested: { a: 1 } })
    expect(node.getVariable('assetId')).toBe('P-3')
    expect(node.getVariable('level')).toBe(2)
    expect(node.getVariable('on')).toBe(true)
    expect(Array.from(node.getVariable('at'))).toEqual([1, 2, 3])
    expect(node.isInGroup('pumps')).toBe(true)
    expect(node.getVariable('cleoType')).toBeUndefined()
    expect(node.getVariable('__secret')).toBeUndefined()
    expect(node.getVariable('nested')).toBeUndefined()
  })

  it('finds every texture a subtree\'s materials draw', () => {
    expect([...textureIdsIn(scene)]).toEqual(['brick.png'])
  })
})
