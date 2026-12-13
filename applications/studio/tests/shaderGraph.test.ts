import { describe, it, expect } from 'vitest'
import type { CustomUniform } from 'cleo'
import { extractGraph } from '../src/features/shaderGraph/extract'
import { applyGraphOp, type EditContext, type GraphOp } from '../src/features/shaderGraph/edit'
import { addEntries } from '../src/features/shaderGraph/nodeCatalog'
import type { ShaderGraph } from '../src/features/shaderGraph/types'

// The Shader Graph is a projection of the GLSL: extract (code → graph) and applyGraphOp (graph → code). These pin
// both directions on small shaders: what each construct becomes, and the exact text each graph edit writes, which
// is also the proof that every byte an edit doesn't own (comments, formatting) survives it.


const U = (name: string, type: CustomUniform['type'], value: any = null): CustomUniform => ({ name, type, value })
const UNIFORMS = [U('albedo', 'sampler2D'), U('tint', 'vec3', [1, 1, 1]), U('rough', 'float', 0.5)]

const DEF = `// A test material.
void surface(inout Surface s) {
    vec4 t = texture(u_albedo, fragTexCoord * 2.0); // the albedo map
    float k = 0.5;
    s.albedo = mix(u_tint, t.rgb, k);
    s.metallic = 0.0;
    s.roughness = u_rough * 0.5;
}`

function graphOf(src: string, mode: 'deferred' | 'forward' | 'screen' = 'deferred', uniforms = UNIFORMS): ShaderGraph {
  const r = extractGraph(src, { mode, uniforms })
  if (!r.ok) throw new Error(r.error)
  return r.graph
}

const node = (g: ShaderGraph, key: string) => {
  const n = g.nodes.find(x => x.key === key)
  if (!n) throw new Error(`no node ${key}: ${g.nodes.map(x => x.key).join(', ')}`)
  return n
}

function run(src: string, op: GraphOp, ctx: Partial<EditContext> = {}) {
  const r = applyGraphOp(src, { mode: 'deferred', uniforms: UNIFORMS, pinned: [], ...ctx }, op)
  if (!r.ok) throw new Error(r.reason)
  return r
}

function refused(src: string, op: GraphOp, ctx: Partial<EditContext> = {}): string {
  const r = applyGraphOp(src, { mode: 'deferred', uniforms: UNIFORMS, pinned: [], ...ctx }, op)
  if (r.ok) throw new Error(`expected a refusal, got:\n${r.source}`)
  return r.reason
}

/** The body lines of a shader, trimmed: what most assertions compare. */
const body = (src: string) => src.slice(src.indexOf('{') + 1, src.lastIndexOf('}')).split('\n').map(l => l.trim()).filter(Boolean)

describe('code → graph', () => {
  it('turns declarations, calls, operators, parameters and inputs into linked nodes', () => {
    const g = graphOf(DEF)
    const tex = node(g, 'var:t')
    expect(tex.title).toBe('Image Texture')
    expect(tex.decl?.name).toBe('t')
    expect(tex.inputs[0].link).toEqual({ node: 'param:albedo', output: 'value' })
    const uv = node(g, 'var:t/uv')
    expect(uv.kind).toBe('op')
    expect(uv.inputs[0].link).toEqual({ node: 'in:fragTexCoord', output: 'value' })
    expect(uv.inputs[1].literal?.value).toBe(2)

    expect(node(g, 'var:k').kind).toBe('value')
    const out = node(g, 'out')
    const albedo = out.inputs.find(i => i.id === 'albedo')!
    expect(albedo.link).toEqual({ node: 'out/albedo', output: 'out' })
    const mix = node(g, 'out/albedo')
    expect(mix.op).toBe('mix')
    // t.rgb is the texture's Color socket, not a Swizzle node.
    expect(mix.inputs[1].link).toEqual({ node: 'var:t', output: 'rgb' })
    expect(mix.inputs[2].link).toEqual({ node: 'var:k', output: 'out' })
    expect(out.inputs.find(i => i.id === 'metallic')!.literal?.text).toBe('0.0')
    expect(out.inputs.find(i => i.id === 'normal')!.span).toBeUndefined()
    expect(node(g, 'out/roughness').inputs[0].link?.node).toBe('param:rough')
    // Every uniform has a node, used or not.
    expect(g.nodes.filter(n => n.kind === 'param').map(n => n.op).sort()).toEqual(['albedo', 'rough', 'tint'])
  })

  it('shows what it can\'t take apart as Code nodes, reading the values they use', () => {
    const g = graphOf(`void surface(inout Surface s) {
    float r = u_rough;
    if (r > 0.5) { r = 1.0; }
    for (int i = 0; i < 3; i++) { r *= 0.9; }
    s.roughness = r;
}`)
    const codes = g.nodes.filter(n => n.kind === 'code')
    expect(codes.map(c => c.title)).toEqual(['If', 'For Loop'])
    expect(codes[0].inputs.map(i => i.id)).toEqual(['r'])
    expect(codes[0].inputs[0].readonly).toBe(true)
    expect(codes[0].outputs.map(o => o.id)).toEqual(['r'])
    // The output reads r as the loop left it.
    expect(node(g, 'out').inputs.find(i => i.id === 'roughness')!.link?.node).toBe('code:r@2')
  })

  it('reads a declared multi-argument constructor as Combine and an argument one as a literal', () => {
    const g = graphOf(`void surface(inout Surface s) {
    vec3 c = vec3(1.0, 0.5, 0.25);
    s.albedo = c * vec3(0.5);
}`)
    expect(node(g, 'var:c').kind).toBe('combine')
    expect(node(g, 'out/albedo').inputs[1].literal?.value).toEqual([0.5])
  })

  it('keeps a declared texture read apart from the call it swizzles', () => {
    const g = graphOf(`void surface(inout Surface s) {
    vec3 c = texture(u_albedo, fragTexCoord).rgb;
    s.albedo = c * texture(u_albedo, fragTexCoord).rgb;
}`)
    const keys = g.nodes.map(n => n.key)
    expect(new Set(keys).size).toBe(keys.length)
    expect(node(g, 'var:c').kind).toBe('swizzle')
    expect(node(g, 'var:c/value').title).toBe('Image Texture')
    // Inline, `.rgb` is the texture's Color socket.
    expect(node(g, 'out/albedo').inputs[1].link).toEqual({ node: 'out/albedo/b', output: 'rgb' })
    // No edge starts and ends at the same node, and every edge names sockets its nodes have.
    for (const e of g.edges) {
      expect(e.from.node).not.toBe(e.to.node)
      expect(node(g, e.from.node).outputs.some(o => o.id === e.from.output)).toBe(true)
      expect(node(g, e.to.node).inputs.some(i => i.id === e.to.input)).toBe(true)
    }
  })

  it('reports a syntax error with its line', () => {
    const r = extractGraph('void surface(inout Surface s) {\n  s.albedo = ;\n}', { mode: 'deferred', uniforms: [] })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.line).toBe(2)
  })

  it('says which function is missing', () => {
    const r = extractGraph('vec4 fragment() { return vec4(1.0); }', { mode: 'deferred', uniforms: [] })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/surface/)
  })
})

describe('graph → code', () => {
  it('sets a literal in place, leaving everything else byte for byte', () => {
    const r = run(DEF, { type: 'setLiteral', node: 'out/roughness', input: 'b', value: 0.25 })
    expect(r.source).toBe(DEF.replace('u_rough * 0.5', 'u_rough * 0.25'))
  })

  it('assigns a Surface field the code never set', () => {
    const r = run(DEF, { type: 'setLiteral', node: 'out', input: 'ao', value: 0.8 })
    expect(r.source).toBe(DEF.replace('    s.roughness = u_rough * 0.5;\n', '    s.roughness = u_rough * 0.5;\n    s.ao = 0.8;\n'))
  })

  it('wires a named output into a socket', () => {
    const r = run(DEF, { type: 'connect', from: { node: 'var:t', output: 'a' }, to: { node: 'out', input: 'metallic' } })
    expect(r.source).toBe(DEF.replace('s.metallic = 0.0;', 's.metallic = t.a;'))
  })

  it('converts into a socket that wants another size, keeping the value it replaces', () => {
    const r = run(DEF, { type: 'connect', from: { node: 'var:k', output: 'out' }, to: { node: 'out', input: 'albedo' } })
    expect(body(r.source)).toEqual([
      'vec4 t = texture(u_albedo, fragTexCoord * 2.0); // the albedo map',
      'float k = 0.5;',
      'vec3 mix1 = mix(u_tint, t.rgb, k);',
      's.albedo = vec3(k);',
      's.metallic = 0.0;',
      's.roughness = u_rough * 0.5;',
    ])
    expect(r.renames).toEqual([{ from: 'out/albedo', to: 'var:mix1' }])
  })

  it('names an inline value to read it a second time', () => {
    const r = run(DEF, { type: 'connect', from: { node: 'out/albedo', output: 'out' }, to: { node: 'out', input: 'emissive' } })
    expect(body(r.source).slice(2)).toEqual([
      'vec3 mix1 = mix(u_tint, t.rgb, k);',
      's.albedo = mix1;',
      's.metallic = 0.0;',
      's.roughness = u_rough * 0.5;',
      's.emissive = mix1;',
    ])
  })

  it('moves a declaration up to the statement that will read it', () => {
    const src = `void surface(inout Surface s) {
    s.roughness = 0.5;
    float late = 0.2;
}`
    const r = run(src, { type: 'connect', from: { node: 'var:late', output: 'out' }, to: { node: 'out', input: 'roughness' } })
    expect(body(r.source)).toEqual(['float late = 0.2;', 's.roughness = late;'])
  })

  it('refuses a move that would change what the moved code reads', () => {
    const src = `void surface(inout Surface s) {
    float x = 1.0;
    s.roughness = 0.5;
    x = 2.0;
    float y = x;
}`
    expect(refused(src, { type: 'connect', from: { node: 'var:y', output: 'out' }, to: { node: 'out', input: 'roughness' } }))
      .toMatch(/moving it up would change what it reads/)
  })

  it('refuses a loop', () => {
    const src = `void surface(inout Surface s) {
    float a = 1.0;
    float b = a * 2.0;
    s.roughness = b;
}`
    expect(refused(src, { type: 'connect', from: { node: 'var:b', output: 'out' }, to: { node: 'var:a', input: 'value' } }))
      .toMatch(/loop/)
  })

  it('refuses to rewire what Code reads', () => {
    const src = `void surface(inout Surface s) {
    float r = 0.5;
    if (r > 0.2) { r = 1.0; }
    s.roughness = r;
}`
    expect(refused(src, { type: 'connect', from: { node: 'param:rough', output: 'value' }, to: { node: 'code:r', input: 'r' } }))
      .toMatch(/in the code/)
  })

  it('disconnects a Surface field by dropping its assignment, keeping the node it held', () => {
    const r = run(DEF, { type: 'disconnect', to: { node: 'out', input: 'albedo' } })
    expect(body(r.source)).toEqual([
      'vec4 t = texture(u_albedo, fragTexCoord * 2.0); // the albedo map',
      'float k = 0.5;',
      'vec3 mix1 = mix(u_tint, t.rgb, k);',
      's.metallic = 0.0;',
      's.roughness = u_rough * 0.5;',
    ])
  })

  it('disconnects an operand to its default', () => {
    const r = run(DEF, { type: 'disconnect', to: { node: 'out/roughness', input: 'a' } })
    expect(r.source).toBe(DEF.replace('u_rough * 0.5', '0.0 * 0.5'))
  })

  it('adds a node as an unused declaration', () => {
    const math = addEntries('deferred').find(e => e.id === 'op:math')!
    const r = run(DEF, { type: 'add', entry: math })
    expect(r.created).toBe('var:math1')
    expect(body(r.source).at(-1)).toBe('float math1 = 0.0 + 0.0;')
  })

  it('adds a helper node with its helper, once', () => {
    const nrm = addEntries('deferred').find(e => e.id === 'call:normalMap')!
    const once = run(DEF, { type: 'add', entry: nrm })
    expect(once.source.indexOf('vec3 sg_normalMap(')).toBeGreaterThan(-1)
    expect(once.source.indexOf('vec3 sg_normalMap(')).toBeLessThan(once.source.indexOf('void surface('))
    expect(body(once.source.slice(once.source.indexOf('void surface('))).at(-1)).toBe('vec3 nrm1 = sg_normalMap(vec3(0.5, 0.5, 1.0), 1.0);')
    const twice = run(once.source, { type: 'add', entry: nrm })
    expect(twice.source.split('vec3 sg_normalMap(').length).toBe(2)
    // The helper's call reads as the Normal Map node.
    expect(node(graphOf(twice.source), 'var:nrm2').title).toBe('Normal Map')
  })

  it('makes a texture parameter for a new Image Texture when there is none', () => {
    const tex = addEntries('deferred').find(e => e.id === 'call:texture')!
    const r = run('void surface(inout Surface s) {\n    s.albedo = vec3(1.0);\n}', { type: 'add', entry: tex }, { uniforms: [] })
    expect(r.uniforms).toEqual([{ name: 'texture1', type: 'sampler2D', value: null }])
    expect(body(r.source).at(-1)).toBe('vec4 tex1 = texture(u_texture1, fragTexCoord);')
  })

  it('adds a parameter without touching the code', () => {
    const color = addEntries('deferred').find(e => e.id === 'param:color')!
    const r = run(DEF, { type: 'add', entry: color })
    expect(r.source).toBe(DEF)
    expect(r.created).toBe('param:color1')
    expect(r.uniforms.at(-1)).toEqual({ name: 'color1', type: 'vec3', value: [1, 1, 1] })
  })

  it('deletes a declared value, its readers falling back to defaults', () => {
    const r = run(DEF, { type: 'delete', nodes: ['var:k'] })
    expect(body(r.source)).toEqual([
      'vec4 t = texture(u_albedo, fragTexCoord * 2.0); // the albedo map',
      's.albedo = mix(u_tint, t.rgb, 0.0);',
      's.metallic = 0.0;',
      's.roughness = u_rough * 0.5;',
    ])
  })

  it('deletes a node but keeps the values wired into it', () => {
    const src = `void surface(inout Surface s) {
    s.roughness = clamp(u_rough * 0.5, 0.0, 1.0);
}`
    const r = run(src, { type: 'delete', nodes: ['out/roughness'] })
    expect(body(r.source)).toEqual(['float math1 = u_rough * 0.5;'])
  })

  it('refuses to delete what Code reads', () => {
    const src = `void surface(inout Surface s) {
    float r = 0.5;
    if (r > 0.2) { s.roughness = r; }
}`
    expect(refused(src, { type: 'delete', nodes: ['var:r'] })).toMatch(/edit the code first/)
  })

  it('changes an operation, between operators and functions', () => {
    expect(run(DEF, { type: 'setOp', node: 'out/roughness', op: '+' }).source).toBe(DEF.replace('u_rough * 0.5', 'u_rough + 0.5'))
    expect(run(DEF, { type: 'setOp', node: 'out/roughness', op: 'pow' }).source).toBe(DEF.replace('u_rough * 0.5', 'pow(u_rough, 0.5)'))
  })

  it('parenthesises a re-emitted operator inside another', () => {
    const src = `void surface(inout Surface s) {
    float r = u_rough * 2.0 + 0.1;
    s.roughness = r;
}`
    const r = run(src, { type: 'setOp', node: 'var:r/a', op: '-' })
    expect(body(r.source)[0]).toBe('float r = (u_rough - 2.0) + 0.1;')
  })

  it('changes a swizzle in place', () => {
    const src = `void surface(inout Surface s) {
    vec4 t = texture(u_albedo, fragTexCoord);
    float g = t.g;
    s.roughness = g;
}`
    expect(body(run(src, { type: 'setSwizzle', node: 'var:g', selection: 'b' }).source)[1]).toBe('float g = t.b;')
  })

  it('renames a local everywhere it is read', () => {
    const r = run(DEF, { type: 'rename', node: 'var:k', name: 'blend' })
    expect(r.source).toBe(DEF.replace('float k = 0.5;', 'float blend = 0.5;').replace('t.rgb, k)', 't.rgb, blend)'))
    expect(r.renames).toEqual([{ from: 'var:k', to: 'var:blend' }])
  })

  it('renames a parameter and its uniform', () => {
    const r = run(DEF, { type: 'rename', node: 'param:rough', name: 'roughness' })
    expect(r.source).toBe(DEF.replace('u_rough', 'u_roughness'))
    expect(r.uniforms.find(u => u.name === 'roughness')).toBeTruthy()
    expect(r.uniformRenames).toEqual([{ from: 'rough', to: 'roughness' }])
  })

  it('promotes a literal to a parameter', () => {
    const r = run(DEF, { type: 'promote', node: 'out/roughness', input: 'b', name: 'roughScale' })
    expect(r.source).toBe(DEF.replace('u_rough * 0.5', 'u_rough * u_roughScale'))
    expect(r.uniforms.at(-1)).toEqual({ name: 'roughScale', type: 'float', value: 0.5 })
  })

  it('edits a forward shader\'s returned colour', () => {
    const src = `vec4 fragment() {
    vec3 c = u_tint * 0.5;
    return vec4(c, 1.0);
}`
    const g = graphOf(src, 'forward')
    expect(node(g, 'out').inputs[0].link).toEqual({ node: 'out/color', output: 'out' })
    const r = run(src, { type: 'connect', from: { node: 'param:tint', output: 'value' }, to: { node: 'out', input: 'color' } }, { mode: 'forward' })
    expect(body(r.source)).toEqual(['vec3 c = u_tint * 0.5;', 'vec4 vec1 = vec4(c, 1.0);', 'return vec4(u_tint, 1.0);'])
    const added = run(src, { type: 'add', entry: addEntries('forward').find(e => e.id === 'value')! }, { mode: 'forward' })
    expect(body(added.source)).toEqual(['vec3 c = u_tint * 0.5;', 'float value1 = 0.0;', 'return vec4(c, 1.0);'])
  })
})
