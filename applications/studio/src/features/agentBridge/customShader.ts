import { CustomMaterial, assembleCustomFragment, customSeedTemplate, customWgslHash, tryCompileCustom, type CustomUniform } from 'cleo'
import { ensureWgslTranslator } from '@cleo/app-kit/engine/wgslTranslator'
import { newCustomMaterial } from '@cleo/app-kit/materials/customMaterials'
import type { TextureAsset } from '../../utils/textureAssets'
import { byName, notFound } from './bridgeHost'
import { nearestNames, simpleValue } from './inspect'

// Custom shader materials as the agent writes them (material_write type "custom"): the GLSL a person writes in the
// material tab, its uniforms declared beside it, compiled here as the tab's Compile button does (the WebGL2 program,
// and the WGSL a published application runs on WebGPU) and stored only when it compiles. The error names the line of
// the source that was sent, not of the program the engine builds round it.

const TYPES = ['float', 'vec2', 'vec3', 'vec4', 'int', 'bool', 'sampler2D', 'samplerCube'] as const
const MODES = ['forward', 'deferred', 'screen'] as const
const BASES = ['basic', 'blinn_phong', 'pbr'] as const
const SIZE: Record<string, number> = { vec2: 2, vec3: 3, vec4: 4 }

export interface ShaderSpec {
  source?: string
  /** Declared inputs: the source reads each as u_<name>. */
  uniforms?: { name: string; type?: string; value?: unknown }[]
  mode?: string
  base?: string | null
}

const isSampler = (t: string) => t === 'sampler2D' || t === 'samplerCube'
export const isCustomJson = (json: any): boolean => !!json && (json.customMaterial === true || /^custom(Geom|Screen)?:/.test(String(json.type ?? '')))

/** `value` as uniform `name` of `type` holds it, or an error saying what it takes. */
function uniformValue(name: string, type: string, value: unknown): unknown {
  if (isSampler(type)) return null
  const size = SIZE[type]
  if (size) {
    if (value === undefined) return new Array(size).fill(0)
    if (Array.isArray(value) && value.length === size && value.every(v => typeof v === 'number' && Number.isFinite(v))) return [...value]
    throw new Error(`Uniform "${name}" is a ${type}: ${size} numbers, not ${JSON.stringify(value)}.`)
  }
  if (type === 'bool') {
    if (value === undefined) return false
    if (typeof value === 'boolean') return value
    throw new Error(`Uniform "${name}" is a bool; got ${JSON.stringify(value)}.`)
  }
  if (value === undefined) return 0
  if (typeof value === 'number' && Number.isFinite(value) && (type !== 'int' || Number.isInteger(value))) return value
  throw new Error(`Uniform "${name}" is ${type === 'int' ? 'an int' : 'a float'}; got ${JSON.stringify(value)}.`)
}

function readUniforms(list: NonNullable<ShaderSpec['uniforms']>, before: Map<string, unknown>): CustomUniform[] {
  const seen = new Set<string>()
  return list.map(u => {
    const name = String(u?.name ?? '').trim()
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) throw new Error(`A uniform's name is letters, digits and _: got ${JSON.stringify(u?.name)}.`)
    if (name.startsWith('u_')) throw new Error(`Uniform "${name}": declare it as "${name.slice(2)}"; the source reads it as ${name}.`)
    if (seen.has(name)) throw new Error(`Two uniforms are named "${name}".`)
    seen.add(name)
    const type = u.type ?? 'float'
    if (!(TYPES as readonly string[]).includes(type)) throw new Error(`Uniform "${name}": no type "${type}". Types: ${TYPES.join(', ')}.`)
    // A uniform that stays keeps its value unless the call gives one of its own.
    let value = u.value
    if (value === undefined && before.has(name)) { try { value = uniformValue(name, type, before.get(name)) } catch { value = undefined } }
    return { name, type: type as CustomUniform['type'], value: uniformValue(name, type, value) }
  })
}

/** A compiler's message with its line numbers turned into lines of `source`. */
export function mapErrorLines(error: string, mode: CustomMaterial['renderMode'], source: string, uniforms: CustomUniform[]): string {
  // The driver compiles the WebGL2 assembly, the translator the Vulkan one: each has its own prelude.
  const preludes = (['webgl', 'vulkan'] as const).map(target => {
    try {
      const full = target === 'vulkan' ? assembleCustomFragment(mode, source, uniforms, 'vulkan') : assembleCustomFragment(mode, source, uniforms)
      const at = full.indexOf(source)
      return at < 0 ? 0 : full.slice(0, at).split('\n').length - 1
    } catch { return 0 }
  })
  const total = source.split('\n').length
  // The translator (the whole verdict on a WebGPU editor) names a byte range of the text it was given.
  const bytes = (() => { try { return new TextEncoder().encode(assembleCustomFragment(mode, source, uniforms, 'vulkan')) } catch { return null } })()
  const span = (all: string, kind: string, start: string, end: string) => {
    if (!bytes) return all
    const text = (from: number, to: number) => new TextDecoder().decode(bytes.subarray(from, to))
    const l = text(0, Number(start)).split('\n').length - preludes[1]
    const at = text(Number(start), Number(end)).split('\n')[0].slice(0, 60)
    return l >= 1 && l <= total ? `line ${l}, at \`${at}\`: ${kind}` : `outside the source (a name it shares with the engine's own code?), at \`${at}\`: ${kind}`
  }
  const line = (n: number, prelude: number) => (n - prelude >= 1 && n - prelude <= total ? n - prelude : null)
  const out = error
    .replace(/Error \{ kind: (.*?), meta: Span \{ start: (\d+), end: (\d+) \} \}/g, span)
    .replace(/ParseErrors \{ errors: \[([\s\S]*)\] \}/, '$1')
    .replace(/\b0:(\d+)(?::)?/g, (all, n) => { const l = line(Number(n), preludes[0]); return l ? `line ${l}:` : all })
    .replace(/\b(glsl|wgsl):(\d+):(\d+)/g, (all, _f, n, col) => { const l = line(Number(n), preludes[1]); return l ? `line ${l}, column ${col}` : all })
  return out.length > 1500 ? `${out.slice(0, 1500)}…` : out
}

/**
 * The serialized custom material `spec` makes (of `existing`, changed; or new), compiled. Throws with the compiler's
 * message when it does not. `warning`: it runs, but not on every backend.
 */
export async function compileShader(existing: any | null, spec: ShaderSpec): Promise<{ json: any; warning: string | null }> {
  for (const k of Object.keys(spec)) if (!['source', 'uniforms', 'mode', 'base'].includes(k)) throw new Error(`shader takes source, uniforms, mode and base, not "${k}".`)
  if (spec.mode !== undefined && !(MODES as readonly string[]).includes(spec.mode)) throw new Error(`shader.mode is ${MODES.join(', ')}; got "${spec.mode}".`)
  if (spec.base && !(BASES as readonly string[]).includes(spec.base)) throw new Error(`shader.base is ${BASES.join(', ')} (or left out); got "${spec.base}".`)
  const fresh = !isCustomJson(existing)
  const mat = fresh
    ? newCustomMaterial((spec.base ?? null) as any, (spec.mode ?? 'forward') as any)
    : CustomMaterial.parse(JSON.parse(JSON.stringify(existing)))
  if (!fresh) {
    if (spec.mode !== undefined) mat.renderMode = spec.mode as any
    if (spec.base !== undefined) mat.baseType = spec.base as any
  }
  if (spec.source !== undefined) {
    const entry = mat.renderMode === 'deferred' ? /\bvoid\s+surface\s*\(/ : /\bvec4\s+fragment\s*\(/
    if (!entry.test(spec.source)) {
      throw new Error(`A ${mat.renderMode} shader defines ${mat.renderMode === 'deferred' ? 'void surface(inout Surface s)' : 'vec4 fragment()'}; the engine writes main and the declarations. A working one:\n${customSeedTemplate(mat.baseType, mat.renderMode)}`)
    }
    mat.fragmentSource = spec.source
  }
  // Its own source comes with its own uniforms: a seed's, or the last source's, are not left behind.
  const next = spec.uniforms ? readUniforms(spec.uniforms, mat.properties as Map<string, unknown>)
    : fresh && spec.source !== undefined ? [] : null
  if (next) {
    const keep = new Set(next.map(u => u.name))
    for (const u of mat.uniforms) if (!keep.has(u.name)) { mat.properties.delete(u.name); mat.textures.delete(u.name) }
    mat.uniforms = next
    for (const u of next) if (!isSampler(u.type)) mat.properties.set(u.name, Array.isArray(u.value) ? [...u.value] : u.value)
  }

  const translator = await ensureWgslTranslator()
  const res = tryCompileCustom(mat.renderMode, mat.fragmentSource, mat.uniforms)
  if (!res.ok) {
    throw new Error(`The shader does not compile, so nothing was written:\n${mapErrorLines(res.error ?? 'compile error', mat.renderMode, mat.fragmentSource, mat.uniforms)}\n`
      + `Uniforms, read as u_<name>: ${mat.uniforms.map(u => `${u.type} u_${u.name}`).join(', ') || 'none'}. What a ${mat.renderMode} shader has: engine_api {"doc":"scripting/rendering.md#custom-materials"}.`)
  }
  mat.refreshType()
  // Stamped after refreshType: the type says which source this WGSL came from (ShaderSession.compile does the same).
  mat.compiledWgsl = res.wgsl ?? null
  mat.compiledWgslType = res.wgsl ? mat.type as string : null
  mat.compiledWgslHash = res.wgsl ? customWgslHash(mat.renderMode, mat.fragmentSource, mat.uniforms) : null
  const warning = res.wgsl ? null
    : res.wgslError ? `It runs on WebGL2 but not on WebGPU: ${mapErrorLines(res.wgslError, mat.renderMode, mat.fragmentSource, mat.uniforms)}`
      : translator ? null : 'The WGSL translator did not load: it was not checked for WebGPU.'
  return { json: mat.serialize(), warning }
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
    + `mode "screen" (a pass over the picture; assignTo a camera; uniform float intensity):\n${of(null, 'screen')}`
}
