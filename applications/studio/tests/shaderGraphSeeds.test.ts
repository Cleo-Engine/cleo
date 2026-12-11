import { describe, it, expect, beforeAll } from 'vitest'
import { customSeedTemplate, customSeedUniforms } from 'cleo'
import type { CustomBaseType, CustomRenderMode } from 'cleo'
import { ensureGlslParser } from '../src/features/shaderGraph/glslParse'
import { extractGraph } from '../src/features/shaderGraph/extract'
import { applyGraphOp } from '../src/features/shaderGraph/edit'
import { addEntries } from '../src/features/shaderGraph/nodeCatalog'

// Every scaffold a new custom material starts from must open in the Shader Graph: the engine's own seeds are
// the shaders users meet first, light loops and all.

beforeAll(() => ensureGlslParser())

const SEEDS: [CustomRenderMode, CustomBaseType][] = [
  ['forward', null], ['forward', 'basic'], ['forward', 'blinn_phong'], ['forward', 'pbr'],
  ['deferred', null], ['deferred', 'basic'], ['deferred', 'blinn_phong'], ['deferred', 'pbr'],
  ['screen', null],
]

/** One of each kind of add (a declaration, a helper, a texture, a parameter, an input, a code block). */
const SAMPLE_ADDS = ['op:math', 'call:texture', 'call:fresnel', 'param:color', 'in:fragTexCoord', 'value', 'code']

describe('the engine\'s seed shaders in the graph', () => {
  for (const [mode, base] of SEEDS) {
    it(`${mode} ${base ?? 'scratch'} extracts, and takes each kind of new node`, () => {
      const src = customSeedTemplate(base, mode)
      const uniforms = customSeedUniforms(base, mode)
      const r = extractGraph(src, { mode, uniforms })
      if (!r.ok) throw new Error(r.error)
      const out = r.graph.nodes.find(n => n.key === 'out')!
      expect(out.inputs.some(i => i.link || i.literal)).toBe(true)
      for (const entry of addEntries(mode).filter(e => SAMPLE_ADDS.includes(e.id))) {
        const added = applyGraphOp(src, { mode, uniforms, pinned: [] }, { type: 'add', entry })
        if (!added.ok) throw new Error(`${entry.id}: ${added.reason}`)
      }
    })
  }

  // Every entry of the add menu, on the small scaffolds (the big ones only cost time: same code paths).
  for (const mode of ['deferred', 'forward', 'screen'] as const) {
    it(`every ${mode} add-menu node goes into the scratch scaffold and reads back`, () => {
      const src = customSeedTemplate(null, mode)
      const uniforms = customSeedUniforms(null, mode)
      for (const entry of addEntries(mode)) {
        const added = applyGraphOp(src, { mode, uniforms, pinned: [] }, { type: 'add', entry })
        if (!added.ok) throw new Error(`${entry.id}: ${added.reason}`)
        expect(extractGraph(added.source, { mode, uniforms: added.uniforms, pinned: added.pinned }).ok).toBe(true)
        if (added.created) expect(added.graph.nodes.some(n => n.key === added.created)).toBe(true)
      }
    })
  }

  it('shows the forward PBR light loop as Code feeding the returned colour', () => {
    const src = customSeedTemplate('pbr', 'forward')
    const r = extractGraph(src, { mode: 'forward', uniforms: customSeedUniforms('pbr', 'forward') })
    if (!r.ok) throw new Error(r.error)
    const codes = r.graph.nodes.filter(n => n.kind === 'code')
    expect(codes.map(c => c.title)).toEqual(['If', 'Statement', 'For Loop'])
    const loop = codes[2]
    expect(r.graph.edges.some(e => e.from.node === loop.key)).toBe(true)
  })
})
