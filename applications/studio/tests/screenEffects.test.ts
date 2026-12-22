import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { assembleCustomFragment, vulkanUnsupportedReason, type CustomUniform } from 'cleo'
import { EFFECT_GROUPS, SCREEN_EFFECTS, effectShader, effectSource, screenEffect } from '../src/features/screenEffects/effects'

// The ready-made screen effects, held to what a material written by hand is: the translator a published WebGPU
// application depends on accepts every one, and what each declares is what its source reads.

const NAGA_DIR = path.resolve(__dirname, '..', '..', '..', 'src', 'graphics', 'rhi', 'webgpu', 'naga')
let glslToWgsl: (source: string, stage: string) => string

beforeAll(async () => {
  const mod: any = await import(/* @vite-ignore */ pathToFileURL(path.join(NAGA_DIR, 'nagaGlsl.js')).href)
  await mod.default({ module_or_path: readFileSync(path.join(NAGA_DIR, 'nagaGlsl_bg.wasm')) })
  glslToWgsl = mod.glsl_to_wgsl
}, 60_000)

describe('the ready-made screen effects', () => {
  it('are named once each, in the groups the menu shows', () => {
    for (const key of ['id', 'label'] as const) expect(new Set(SCREEN_EFFECTS.map(e => e[key])).size).toBe(SCREEN_EFFECTS.length)
    expect(new Set(SCREEN_EFFECTS.map(e => e.group))).toEqual(new Set(EFFECT_GROUPS))
    expect(screenEffect('crt')?.label).toBe('CRT')
    expect(screenEffect('nothing')).toBeUndefined()
  })

  for (const effect of SCREEN_EFFECTS) {
    describe(effect.label, () => {
      const { source, uniforms } = effectShader(effect)

      it('translates to WGSL', () => {
        const declared = uniforms.map(u => ({ ...u, value: u.value ?? '' })) as CustomUniform[]
        expect(vulkanUnsupportedReason(source)).toBeNull()
        expect(glslToWgsl(assembleCustomFragment('screen', source, declared, 'vulkan'), 'fragment')).toContain('@fragment')
      })

      it('reads every value it declares, and declares every one it reads', () => {
        const engine = ['screenTexture', 'depth', 'time', 'resolution', 'viewPos', 'invViewProj', 'sunDir', 'sunUV', 'sunVisible', 'exposure']
        const read = new Set([...effect.body.matchAll(/\bu_(\w+)/g)].map(m => m[1]))
        const own = effect.uniforms.map(u => u.name)
        expect([...read].filter(n => !own.includes(n) && !engine.includes(n))).toEqual([])
        expect(own.filter(n => !read.has(n))).toEqual([])
        // A name of the engine's own would be declared twice.
        expect(own.filter(n => engine.includes(n))).toEqual([])
        for (const u of effect.uniforms) expect(effectSource(effect)).toContain(`u_${u.name} `)
      })

      it('hands the bloom mask on', () => {
        expect(effect.body).toMatch(/return vec4\([^;]*source\.a|return texture\(u_screenTexture/)
      })
    })
  }

  it("count the camera's own rows where they count any", () => {
    const rowed = SCREEN_EFFECTS.filter(e => e.rows)
    expect(rowed.map(e => e.id)).toEqual(['crt', 'scanlines', 'lcd'])
    for (const e of rowed) {
      expect(effectShader(e, 180).uniforms.find(u => u.name === e.rows)?.value).toBe(180)
      expect(effectShader(e).uniforms.find(u => u.name === e.rows)?.value).toBe(270)
    }
  })
})
