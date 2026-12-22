import { customSeedTemplate, type CustomUniform } from 'cleo'
import type { TextureAsset } from '../../utils/textureAssets'
import { isSampler, uniformValue, type ShaderSpec } from '../../utils/compileShader'
import { SCREEN_EFFECTS, effectShader, screenEffect } from '../screenEffects/effects'
import { byName, notFound } from './bridgeHost'
import { nearestNames, simpleValue } from './inspect'

// Custom shader materials as the agent writes and reads them (material_write type "custom"). The compiling is
// utils/compileShader.ts, shared with the ready-made screen effects.

/** `shader: { effect: "crt" }`: a ready-made screen effect, as the Post-Processing section's Add effect makes it. */
export function readyMadeEffect(shader: { effect?: string }, rows?: number): { shader: ShaderSpec; resolution: 'art' | 'screen' } {
  const effect = screenEffect(String(shader.effect))
  const all = SCREEN_EFFECTS.map(e => e.id)
  if (!effect) throw new Error(`No ready-made effect "${shader.effect}". They are: ${all.join(', ')}.`)
  const rest = Object.keys(shader).filter(k => k !== 'effect')
  if (rest.length) throw new Error(`shader.effect is a whole shader, so it takes no ${rest.join(', ')}: set its values with props, or write to the material again to change its source.`)
  return { shader: effectShader(effect, rows), resolution: effect.resolution }
}

/** Uniform values (`props`) and samplers (`textures`) set on a serialized custom material, by their bare names. */
export function applyCustomValues(json: any, spec: { props?: Record<string, unknown>; textures?: Record<string, string | null>; transparent?: boolean }, textures: readonly TextureAsset[]): void {
  const uniforms: CustomUniform[] = json.uniforms ?? []
  const named = (name: string, samplers: boolean) => {
    const bare = name.replace(/^u_/, '')
    const u = uniforms.find(x => x.name === bare && isSampler(x.type) === samplers)
    if (u) return u
    const all = uniforms.filter(x => isSampler(x.type) === samplers).map(x => x.name)
    const near = nearestNames(bare, all)
    throw new Error(`This shader has no ${samplers ? 'sampler' : 'uniform'} "${bare}".${near.length ? ` Did you mean ${near.join(', ')}?` : ''} It has: ${all.join(', ') || 'none'} (declare one in shader.uniforms).`)
  }
  json.properties = { ...(json.properties ?? {}) }
  json.textures = { ...(json.textures ?? {}) }
  for (const [name, value] of Object.entries(spec.props ?? {})) {
    if (name.startsWith('config.')) {
      const key = name.slice('config.'.length)
      if (!(key in (json.config ?? {}))) throw new Error(`"${name}" is not a setting of a custom material: ${Object.keys(json.config ?? {}).map(k => `config.${k}`).join(', ')}.`)
      json.config = { ...json.config, [key]: value }
      continue
    }
    const u = named(name, false)
    json.properties[u.name] = uniformValue(u.name, u.type, value)
  }
  for (const [name, ref] of Object.entries(spec.textures ?? {})) {
    const u = named(name, true)
    if (ref === null) { delete json.textures[u.name]; continue }
    const tex = byName(textures, ref)
    if (!tex) throw notFound('texture', ref, textures)
    json.textures[u.name] = tex.id
  }
  if (spec.transparent !== undefined) json.config = { ...(json.config ?? {}), transparent: spec.transparent }
}

/** A custom material as material_write and node_get show it: its mode, and each uniform's value by name. */
export function describeCustom(json: any, textures: readonly TextureAsset[]): Record<string, unknown> {
  const out: Record<string, unknown> = { mode: json.renderMode ?? 'forward', ...(json.baseType ? { base: json.baseType } : {}) }
  const tex: Record<string, string> = {}
  for (const u of (json.uniforms ?? []) as CustomUniform[]) {
    if (isSampler(u.type)) { const id = json.textures?.[u.name]; tex[u.name] = id ? textures.find(t => t.id === id)?.name ?? id : 'none' }
    else out[u.name] = simpleValue(json.properties?.[u.name] ?? u.value)
  }
  if (json.config?.transparent) out['config.transparent'] = true
  return { ...out, ...(Object.keys(tex).length ? { textures: tex } : {}) }
}

/** What asset_read {kind:"material", example:true} says of the shader form: one working source per mode. */
export function shaderExample(): string {
  const of = (base: any, mode: any) => customSeedTemplate(base, mode)
  return 'material_write {"name":"Flow","type":"custom","shader":{"mode":"forward","source":"...","uniforms":[{"name":"tint","type":"vec3","value":[0.2,0.8,1]}]}}. '
    + 'Uniforms are declared by bare name and read as u_<name>; props and textures set them afterwards, and a script with material.properties.set("tint", [...]).\n'
    + `mode "forward" (the final colour; uniform vec3 tint):\n${of(null, 'forward')}\n\nmode "deferred" (the engine lights it; uniform vec3 tint):\n${of(null, 'deferred')}\n\n`
    + `mode "screen" (a pass over the picture; assignTo a camera; uniform float intensity):\n${of(null, 'screen')}\n\n`
    + `Ready-made screen effects, {"shader":{"effect":"crt"}}, then props:\n${SCREEN_EFFECTS.map(e => `${e.id}: ${e.description} props ${e.uniforms.map(u => u.name).join(', ')}`).join('\n')}`
}
