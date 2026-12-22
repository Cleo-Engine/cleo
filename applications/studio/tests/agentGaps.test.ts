import { beforeAll, describe, expect, it, vi } from 'vitest'
import * as cleo from 'cleo'
import { presetsOf, presetStep } from '../src/features/agentBridge/nodePresets'
import { SECTIONS } from '../src/features/agentBridge/project'
import { projectEffects } from '../src/features/agentBridge/effects/projectEffects'
import { CODECS, boneTreeOf, droppedFields } from '../src/features/agentBridge/assetCodecs'
import { applyCustomValues, describeCustom, readyMadeEffect } from '../src/features/agentBridge/customShader'
import { compileShader, mapErrorLines } from '../src/utils/compileShader'
import { applySpec, linkMaterialForAgent, materialKind } from '../src/features/agentBridge/materials'
import { DEFAULT_PROJECT_SETTINGS, type ProjectSettings } from '../src/features/options/projectSettings'

vi.mock('@cleo/app-kit/engine/wgslTranslator', () => ({ ensureWgslTranslator: async () => true }))
vi.hoisted(() => { Object.assign(globalThis, { __APP_VERSION__: 'test', __BUILD_TAGGED__: false, __BUILD_ID__: 'test' }) })
const compile = vi.hoisted(() => ({ result: { ok: true, wgsl: '// wgsl' } as { ok: boolean; wgsl?: string; error?: string; wgslError?: string } }))
vi.mock('cleo', async original => ({ ...(await original() as object), tryCompileCustom: () => compile.result }))

// What Studio can do that the agent's tools could not: custom shaders, node presets, the project's other settings,
// bone masks. Each through the engine's own tables and parsers.

describe('node presets', () => {
  it('are found and applied on every node type that has them, and named when there is none', () => {
    const rig = new cleo.CameraRigNode('Rig')
    const tables: [any, readonly { id: string; options: object }[]][] = [
      [rig, cleo.CAMERA_RIG_PRESETS], [new cleo.CharacterNode('Ch'), cleo.CHARACTER_PRESETS], [new cleo.WindNode('W'), cleo.WIND_PRESETS],
      [new cleo.ColliderNode('Co'), cleo.PHYSICS_SURFACE_PRESETS], [new cleo.ForceFieldNode('F'), cleo.FORCE_FIELD_PRESETS],
    ]
    for (const [node, table] of tables) for (const p of table) {
      presetStep(node, p.id, '3D')()
      for (const [k, v] of Object.entries(p.options)) if (typeof v === 'string' || typeof v === 'boolean') expect(node[k], `${node.nodeType} ${p.id} ${k}`).toBe(v)
    }
    expect(() => presetStep(rig, 'topdwn', '3D')).toThrow(/topDown/)
    expect(() => presetStep(new cleo.Node('N'), 'x', '3D')).toThrow(/no presets/)
    const c = new cleo.ControllerNode('C')
    presetStep(c, 'guard', '3D')()
    expect(c.perception.range).toBe(cleo.PERCEPTION_PRESETS.find(p => p.id === 'guard')!.options.range)
    const ids = presetsOf(c, '3D').map(p => p.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('custom shaders', () => {
  const source = 'vec4 fragment() {\n  return vec4(u_tint * u_pulse, 1.0);\n}'
  const uniforms = [{ name: 'tint', type: 'vec3', value: [1, 0, 0] }, { name: 'pulse' }, { name: 'noise', type: 'sampler2D' }]
  let json: any
  beforeAll(async () => { compile.result = { ok: true, wgsl: '// wgsl' }; json = (await compileShader(null, { source, uniforms })).json })

  it('are built from source and uniforms, with the WGSL a published application runs', () => {
    const mat = cleo.CustomMaterial.parse(json)
    expect(mat.fragmentSource).toBe(source)
    expect(mat.uniforms.map(u => `${u.type} ${u.name}`)).toEqual(['vec3 tint', 'float pulse', 'sampler2D noise'])
    expect(mat.wgslIsCurrent).toBe(true)
    expect(mat.compiledWgslHash).toBe(cleo.customWgslHash('forward', source, mat.uniforms))
    expect(materialKind(json)).toBe('custom')
  })

  it('take values by uniform name, and name what the shader does not have', () => {
    const j = JSON.parse(JSON.stringify(json))
    const textures = [{ id: 't1', name: 'Clouds' }] as any
    applySpec(j, { props: { pulse: 0.5, u_tint: [0, 1, 0] }, textures: { noise: 'Clouds' } }, textures)
    expect(j.properties).toMatchObject({ pulse: 0.5, tint: [0, 1, 0] })
    expect(j.textures.noise).toBe('t1')
    expect(describeCustom(j, textures)).toMatchObject({ mode: 'forward', pulse: 0.5, textures: { noise: 'Clouds' } })
    expect(() => applyCustomValues(j, { props: { pulze: 1 } }, textures)).toThrow(/pulse/)
    expect(() => applyCustomValues(j, { props: { tint: 1 } }, textures)).toThrow(/3 numbers/)
    expect(() => applySpec(j, { baseColor: [1, 1, 1] }, textures)).toThrow(/uniform/)
  })

  it('keep a uniform\'s value when only the source changes', async () => {
    const j = JSON.parse(JSON.stringify(json))
    j.properties.pulse = 3
    const next = (await compileShader(j, { source: source.replace('1.0', '0.5'), uniforms: [{ name: 'pulse' }, uniforms[0]] })).json
    expect(next.properties.pulse).toBe(3)
    expect(next.properties.noise).toBeUndefined()
  })

  it('that do not compile say the line of the source sent, and nothing is made', async () => {
    const us = cleo.CustomMaterial.parse(json).uniforms
    const full = cleo.assembleCustomFragment('forward', source, us)
    const line = full.slice(0, full.indexOf(source)).split('\n').length + 1
    expect(mapErrorLines(`ERROR: 0:${line}: 'u_x' : undeclared`, 'forward', source, us)).toMatch(/line 2:/)
    // The WebGPU translator's own form: a byte range of the text it was given.
    const vk = cleo.assembleCustomFragment('forward', source, us, 'vulkan')
    const start = new TextEncoder().encode(vk.slice(0, vk.indexOf(source) + source.indexOf('\n') + 1)).length
    expect(mapErrorLines(`GLSL parse failed: ParseErrors { errors: [Error { kind: UnknownVariable("u_x"), meta: Span { start: ${start}, end: ${start + 3} } }] }`, 'forward', source, us))
      .toMatch(/^GLSL parse failed: line 2, at `.{3}`: UnknownVariable\("u_x"\)$/)
    compile.result = { ok: false, error: `ERROR: 0:${line}: 'u_x' : undeclared` }
    await expect(compileShader(null, { source, uniforms })).rejects.toThrow(/nothing was written[\s\S]*line 2/)
    compile.result = { ok: true, wgslError: 'no such construct' }
    expect((await compileShader(null, { source, uniforms })).warning).toMatch(/not on WebGPU/)
    await expect(compileShader(null, { source: 'void main() {}' })).rejects.toThrow(/vec4 fragment\(\)/)
    await expect(compileShader(null, { source, uniforms: [{ name: 'u_tint' }] })).rejects.toThrow(/"tint"/)
    await expect(compileShader(null, { source, mode: 'post' })).rejects.toThrow(/screen/)
  })
})

describe('ready-made screen effects', () => {
  it('are a whole shader by name, counting the rows of the camera they are for', async () => {
    compile.result = { ok: true, wgsl: '// wgsl' }
    const { shader, resolution } = readyMadeEffect({ effect: 'crt' }, 180)
    expect(resolution).toBe('screen')
    const { json } = await compileShader(null, shader)
    expect(json.renderMode).toBe('screen')
    expect(json.properties.lines).toBe(180)
    expect(readyMadeEffect({ effect: 'dither' }).resolution).toBe('art')
    expect(() => readyMadeEffect({ effect: 'ctr' })).toThrow(/crt, scanlines/)
    expect(() => readyMadeEffect({ effect: 'crt', source: '' } as any)).toThrow(/takes no source/)
  })

  it("are assigned to a camera's passes, in place when they are there already, at the size asked for", async () => {
    const asset = async (id: string, effect: string) =>
      ({ id, name: id, material: (await compileShader(null, readyMadeEffect({ effect }).shader)).json, textureIds: [], thumbnail: '' })
    const crt = await asset('CRT', 'crt'), dither = await asset('Dither', 'dither')
    const h = { engine: { materials: [crt, dither] } } as any
    const link = (node: any, m: any, pass?: any) => linkMaterialForAgent(h, () => h, node, m, '', false, pass)
    const size = (c: any, i: number) => cleo.resolvePostChain(c.postChain, 2).find(e => e.effect === `material:${i}`)?.resolution
    const flat = new cleo.Camera2DNode('Camera 2D')
    link(flat, crt, { added: 'screen' })
    link(flat, dither, { added: 'art' })
    expect([size(flat, 0), size(flat, 1)]).toEqual([undefined, 'art'])
    link(flat, crt, { added: 'screen' })
    expect(flat.screenMaterials.map(m => m.name)).toEqual(['CRT', 'Dither'])
    link(flat, dither, { resolution: 'screen' })
    expect(size(flat, 1)).toBeUndefined()
    const deep = new cleo.CameraNode('Camera', new cleo.Camera({ type: 'perspective' }))
    link(deep, dither, { added: 'art' })
    expect(size(deep, 0)).toBeUndefined()
    expect(() => link(deep, dither, { resolution: 'art' })).toThrow(/not a Camera 2D/)
  })
})

describe('project sections', () => {
  const host = (settings: Partial<ProjectSettings> = {}) => {
    const engine: any = { projectSettings: { ...DEFAULT_PROJECT_SETTINGS, ...settings }, setProjectSettings: (f: any) => { engine.projectSettings = f(engine.projectSettings) } }
    return { engine } as any
  }
  const change = (section: string, input: unknown, h = host()) => {
    const next = SECTIONS[section].parse(h, input)
    expect(droppedFields(input, next), section).toEqual([])
    SECTIONS[section].put(h, next)
    return SECTIONS[section].get(h) as any
  }

  it('store what each is given, through its parser', () => {
    expect(change('saves', { version: 2, folder: 'My App' })).toEqual({ version: 2, folder: 'My App' })
    expect(change('netsync', { ...DEFAULT_PROJECT_SETTINGS.netsync, enabled: true, maxPeers: 4 })).toMatchObject({ enabled: true, maxPeers: 4 })
    expect(change('embed', { enabled: true, allowedOrigins: ['https://a.example'] })).toMatchObject({ enabled: true })
    expect(change('renderLayers', ['Default', 'Minimap'])[1]).toBe('Minimap')
    expect(change('features', { disabled: ['weather'] })).toEqual({ disabled: ['weather'] })
    expect(() => change('features', { disabled: ['wether'] })).toThrow(/weather/)
  })

  it('give a data source its id, keep it on a second write, and name what a source has not', () => {
    const h = host()
    const source = { name: 'Plant', transport: 'http', url: 'https://plant.example/api', key: 'id', fields: [{ name: 'temp', path: 'temp', type: 'number' }] }
    const first = change('data', { sources: [source] }, h).sources[0]
    expect(first.id).toBeTruthy()
    expect(change('data', { sources: [{ ...source, pollSeconds: 2 }] }, h).sources[0]).toMatchObject({ id: first.id, pollSeconds: 2 })
    expect(() => change('data', { sources: [{ ...source, transport: 'carrier' }] })).toThrow(/websocket/)
    const token = { sources: [{ ...source, token: 'secret' }] }
    expect(droppedFields(token, SECTIONS.data.parse(host(), token)).join()).toMatch(/token/)
  })

  it('say when a feature the scene uses is left out', () => {
    const root = new cleo.Node('root')
    root.addChild(new cleo.WeatherNode('Weather'))
    const said = projectEffects({ section: 'features', before: { disabled: [] }, after: { disabled: ['weather'] }, scripts: [], root, openScene: 'Main', templates: [] })
    expect(said[0]).toMatchObject({ level: 'warn' })
    expect(said[0].text).toMatch(/1 node/)
  })
})

describe('bone masks', () => {
  const skin = {
    joints: [1, 2, 4, 5].map(nodeIndex => ({ nodeIndex, inverseBindMatrix: [] })),
    // Node 3 is a plain node between the spine and the neck.
    nodeParents: [[1, 0], [2, 1], [3, 2], [4, 3], [5, 1]] as [number, number][],
    nodeNames: [[1, 'Hips'], [2, 'Spine'], [3, 'Between'], [4, 'Neck'], [5, 'LeftUpLeg']] as [number, string][],
  }
  const e = { rigs: [{ id: 'r', name: 'Hero', skin }], boneMasks: [] } as any

  it('read the skeleton, take a preset, and refuse a bone it has not', () => {
    expect(boneTreeOf(skin)).toEqual([{ name: 'Hips', parent: null }, { name: 'Spine', parent: 'Hips' }, { name: 'Neck', parent: 'Spine' }, { name: 'LeftUpLeg', parent: 'Hips' }])
    const mask = CODECS.boneMask
    const data = mask.preset!(e, 'upperBody', { rig: 'Hero' })
    expect(data).toEqual({ rig: 'Hero', weights: { Spine: 1, Neck: 1 } })
    expect(mask.build(e, 'Upper', data)).toMatchObject({ rigId: 'r', weights: { Spine: 1, Neck: 1 } })
    expect(() => mask.build(e, 'Bad', { rig: 'Hero', weights: { Spin: 1 } })).toThrow(/Spine/)
    expect(() => mask.preset!(e, 'torso', {})).toThrow(/upperBody/)
  })
})
