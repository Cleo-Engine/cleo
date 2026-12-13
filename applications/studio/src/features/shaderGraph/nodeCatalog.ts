// What the Shader Graph knows by name: operators and GLSL functions (OPS), the other calls it draws as named nodes
// (CALLS), the prelude symbols it shows as Input nodes (INPUTS), the Surface/Color outputs, and the add menu.
// Anything not listed still becomes a node (a generic Call, or a Code node): the catalog only decides how it looks.
import type { CustomRenderMode } from 'cleo'
import type { SgCategory, SgType } from './types'

const ALL_MODES: CustomRenderMode[] = ['forward', 'deferred', 'screen']
const SURFACE_MODES: CustomRenderMode[] = ['forward', 'deferred']

// --- Types --------------------------------------------------------------------------------------------------------

const VEC_SIZE: Record<string, number> = { float: 1, int: 1, bool: 1, vec2: 2, vec3: 3, vec4: 4 }

export function vecSize(t: SgType): number { return VEC_SIZE[t] ?? 0 }
export function floatVec(n: number): SgType { return n <= 1 ? 'float' : (`vec${n}` as SgType) }
export function isSampler(t: SgType): boolean { return t === 'sampler2D' || t === 'samplerCube' }

/** The widest of the float-ish types, GLSL's genType resolution for `mix(vec3, vec3, float)` and the like. */
export function widest(types: SgType[]): SgType {
  let n = 0
  let any = false
  for (const t of types) {
    if (t === 'any') { any = true; continue }
    if (t === 'mat3' || t === 'mat4') return t
    n = Math.max(n, vecSize(t))
  }
  if (n === 0) return any ? 'any' : 'float'
  return floatVec(n)
}

/** Type of a constructor/type keyword, when it is one the graph knows. */
export function typeFromName(name: string): SgType | null {
  switch (name) {
    case 'float': case 'int': case 'bool': case 'vec2': case 'vec3': case 'vec4': case 'mat3': case 'mat4':
    case 'sampler2D': case 'samplerCube':
      return name
    case 'ivec2': case 'ivec3': case 'ivec4': case 'uint': return 'any'
    default: return null
  }
}

/** The GLSL a value of `t` defaults to: what an input falls back to when it is disconnected. */
export function defaultText(t: SgType): string | null {
  switch (t) {
    case 'float': return '0.0'
    case 'int': return '0'
    case 'bool': return 'false'
    case 'vec2': return 'vec2(0.0)'
    case 'vec3': return 'vec3(0.0)'
    case 'vec4': return 'vec4(0.0, 0.0, 0.0, 1.0)'
    case 'mat3': return 'mat3(1.0)'
    case 'mat4': return 'mat4(1.0)'
    case 'any': return '0.0'
    default: return null   // samplers have no literal
  }
}

/** A number as a GLSL float literal: always with a point, at most six decimals. */
export function formatFloat(v: number): string {
  if (!Number.isFinite(v)) return '0.0'
  const r = Math.round(v * 1e6) / 1e6
  const s = String(r)
  if (/e/i.test(s)) return r.toFixed(6).replace(/0+$/, '0')
  return s.includes('.') ? s : `${s}.0`
}

/** A widget value as GLSL text of type `t`. Vectors whose components are all equal use the splat form. */
export function formatLiteral(t: SgType, value: number | boolean | number[]): string {
  if (t === 'bool') return value ? 'true' : 'false'
  if (t === 'int') return String(Math.round(Number(Array.isArray(value) ? value[0] : value) || 0))
  const n = vecSize(t)
  if (n <= 1) return formatFloat(Number(Array.isArray(value) ? value[0] : value) || 0)
  const comps = Array.isArray(value) ? value : [Number(value) || 0]
  const full = Array.from({ length: n }, (_, i) => Number(comps.length === 1 ? comps[0] : comps[i] ?? 0) || 0)
  if (full.every(c => c === full[0])) return `${t}(${formatFloat(full[0])})`
  return `${t}(${full.map(formatFloat).join(', ')})`
}

// --- Operators and math functions ---------------------------------------------------------------------------------

export type OpFamily = 'math' | 'compare' | 'vector'
export type OpForm = 'binary' | 'unary' | 'call'

export interface OpDef {
  /** The operator token or the function's name. Unary minus is 'neg', logical not 'not'. */
  id: string
  title: string
  family: OpFamily
  form: OpForm
  inputs: { id: string; label: string; def: string }[]
  /** Output type: 'gen' = the widest input, or a fixed type. */
  out: 'gen' | 'float' | 'bool' | 'vec3'
  /** GLSL precedence (higher binds tighter) for binary operators: decides parentheses when re-emitting. */
  prec?: number
}

const A_B = (bDef = '0.0') => [{ id: 'a', label: 'A', def: '0.0' }, { id: 'b', label: 'B', def: bDef }]
const VALUE = [{ id: 'x', label: 'Value', def: '0.0' }]
const VEC = [{ id: 'v', label: 'Vector', def: 'vec3(0.0, 0.0, 1.0)' }]
const VEC_AB = [{ id: 'a', label: 'A', def: 'vec3(0.0)' }, { id: 'b', label: 'B', def: 'vec3(0.0)' }]

export const OPS: OpDef[] = [
  { id: '+', title: 'Add', family: 'math', form: 'binary', inputs: A_B(), out: 'gen', prec: 11 },
  { id: '-', title: 'Subtract', family: 'math', form: 'binary', inputs: A_B(), out: 'gen', prec: 11 },
  { id: '*', title: 'Multiply', family: 'math', form: 'binary', inputs: A_B('1.0'), out: 'gen', prec: 12 },
  { id: '/', title: 'Divide', family: 'math', form: 'binary', inputs: A_B('1.0'), out: 'gen', prec: 12 },
  { id: 'neg', title: 'Negate', family: 'math', form: 'unary', inputs: VALUE, out: 'gen' },
  { id: 'pow', title: 'Power', family: 'math', form: 'call', inputs: [{ id: 'a', label: 'Base', def: '0.0' }, { id: 'b', label: 'Exponent', def: '2.0' }], out: 'gen' },
  { id: 'min', title: 'Minimum', family: 'math', form: 'call', inputs: A_B(), out: 'gen' },
  { id: 'max', title: 'Maximum', family: 'math', form: 'call', inputs: A_B(), out: 'gen' },
  { id: 'mod', title: 'Modulo', family: 'math', form: 'call', inputs: A_B('1.0'), out: 'gen' },
  { id: 'step', title: 'Step', family: 'math', form: 'call', inputs: [{ id: 'edge', label: 'Edge', def: '0.5' }, { id: 'x', label: 'Value', def: '0.0' }], out: 'gen' },
  { id: 'abs', title: 'Absolute', family: 'math', form: 'call', inputs: VALUE, out: 'gen' },
  { id: 'sqrt', title: 'Square Root', family: 'math', form: 'call', inputs: VALUE, out: 'gen' },
  { id: 'inversesqrt', title: 'Inverse Square Root', family: 'math', form: 'call', inputs: VALUE, out: 'gen' },
  { id: 'floor', title: 'Floor', family: 'math', form: 'call', inputs: VALUE, out: 'gen' },
  { id: 'ceil', title: 'Ceil', family: 'math', form: 'call', inputs: VALUE, out: 'gen' },
  { id: 'fract', title: 'Fraction', family: 'math', form: 'call', inputs: VALUE, out: 'gen' },
  { id: 'round', title: 'Round', family: 'math', form: 'call', inputs: VALUE, out: 'gen' },
  { id: 'sign', title: 'Sign', family: 'math', form: 'call', inputs: VALUE, out: 'gen' },
  { id: 'sin', title: 'Sine', family: 'math', form: 'call', inputs: VALUE, out: 'gen' },
  { id: 'cos', title: 'Cosine', family: 'math', form: 'call', inputs: VALUE, out: 'gen' },
  { id: 'tan', title: 'Tangent', family: 'math', form: 'call', inputs: VALUE, out: 'gen' },
  { id: 'asin', title: 'Arcsine', family: 'math', form: 'call', inputs: VALUE, out: 'gen' },
  { id: 'acos', title: 'Arccosine', family: 'math', form: 'call', inputs: VALUE, out: 'gen' },
  { id: 'atan', title: 'Arctangent', family: 'math', form: 'call', inputs: VALUE, out: 'gen' },
  { id: 'exp', title: 'Exponent', family: 'math', form: 'call', inputs: VALUE, out: 'gen' },
  { id: 'exp2', title: 'Exponent 2', family: 'math', form: 'call', inputs: VALUE, out: 'gen' },
  { id: 'log', title: 'Logarithm', family: 'math', form: 'call', inputs: VALUE, out: 'gen' },
  { id: 'log2', title: 'Logarithm 2', family: 'math', form: 'call', inputs: VALUE, out: 'gen' },
  { id: 'radians', title: 'To Radians', family: 'math', form: 'call', inputs: VALUE, out: 'gen' },
  { id: 'degrees', title: 'To Degrees', family: 'math', form: 'call', inputs: VALUE, out: 'gen' },
  { id: 'clamp', title: 'Clamp', family: 'math', form: 'call', inputs: [{ id: 'x', label: 'Value', def: '0.0' }, { id: 'lo', label: 'Min', def: '0.0' }, { id: 'hi', label: 'Max', def: '1.0' }], out: 'gen' },
  { id: 'smoothstep', title: 'Smoothstep', family: 'math', form: 'call', inputs: [{ id: 'e0', label: 'Edge 0', def: '0.0' }, { id: 'e1', label: 'Edge 1', def: '1.0' }, { id: 'x', label: 'Value', def: '0.5' }], out: 'gen' },
  { id: 'mix', title: 'Mix', family: 'math', form: 'call', inputs: [{ id: 'a', label: 'A', def: '0.0' }, { id: 'b', label: 'B', def: '1.0' }, { id: 't', label: 'Factor', def: '0.5' }], out: 'gen' },

  { id: '<', title: 'Less Than', family: 'compare', form: 'binary', inputs: A_B(), out: 'bool', prec: 10 },
  { id: '>', title: 'Greater Than', family: 'compare', form: 'binary', inputs: A_B(), out: 'bool', prec: 10 },
  { id: '<=', title: 'Less or Equal', family: 'compare', form: 'binary', inputs: A_B(), out: 'bool', prec: 10 },
  { id: '>=', title: 'Greater or Equal', family: 'compare', form: 'binary', inputs: A_B(), out: 'bool', prec: 10 },
  { id: '==', title: 'Equal', family: 'compare', form: 'binary', inputs: A_B(), out: 'bool', prec: 9 },
  { id: '!=', title: 'Not Equal', family: 'compare', form: 'binary', inputs: A_B(), out: 'bool', prec: 9 },
  { id: '&&', title: 'And', family: 'compare', form: 'binary', inputs: [{ id: 'a', label: 'A', def: 'false' }, { id: 'b', label: 'B', def: 'false' }], out: 'bool', prec: 5 },
  { id: '||', title: 'Or', family: 'compare', form: 'binary', inputs: [{ id: 'a', label: 'A', def: 'false' }, { id: 'b', label: 'B', def: 'false' }], out: 'bool', prec: 3 },
  { id: 'not', title: 'Not', family: 'compare', form: 'unary', inputs: [{ id: 'x', label: 'Value', def: 'false' }], out: 'bool' },

  { id: 'dot', title: 'Dot Product', family: 'vector', form: 'call', inputs: VEC_AB, out: 'float' },
  { id: 'cross', title: 'Cross Product', family: 'vector', form: 'call', inputs: VEC_AB, out: 'vec3' },
  { id: 'normalize', title: 'Normalize', family: 'vector', form: 'call', inputs: VEC, out: 'gen' },
  { id: 'length', title: 'Length', family: 'vector', form: 'call', inputs: VEC, out: 'float' },
  { id: 'distance', title: 'Distance', family: 'vector', form: 'call', inputs: VEC_AB, out: 'float' },
  { id: 'reflect', title: 'Reflect', family: 'vector', form: 'call', inputs: [{ id: 'i', label: 'Incident', def: 'vec3(0.0, 0.0, -1.0)' }, { id: 'n', label: 'Normal', def: 'vec3(0.0, 0.0, 1.0)' }], out: 'gen' },
  { id: 'refract', title: 'Refract', family: 'vector', form: 'call', inputs: [{ id: 'i', label: 'Incident', def: 'vec3(0.0, 0.0, -1.0)' }, { id: 'n', label: 'Normal', def: 'vec3(0.0, 0.0, 1.0)' }, { id: 'eta', label: 'Eta', def: '0.75' }], out: 'gen' },
]

const OP_BY_ID = new Map(OPS.map(o => [o.id, o]))
/** An operator or function the graph draws as a Math/Compare/Vector Math node with an op dropdown. */
export function opDef(id: string | undefined): OpDef | undefined { return id ? OP_BY_ID.get(id) : undefined }
/** The op for a call `name(args)`, when one with that arity exists. */
export function opForCall(name: string, arity: number): OpDef | undefined {
  const op = OP_BY_ID.get(name)
  return op && op.form === 'call' && op.inputs.length === arity ? op : undefined
}
export function opForBinary(token: string): OpDef | undefined {
  const op = OP_BY_ID.get(token)
  return op && op.form === 'binary' ? op : undefined
}

export const FAMILY_TITLE: Record<OpFamily, string> = { math: 'Math', compare: 'Compare', vector: 'Vector Math' }
export const FAMILY_CATEGORY: Record<OpFamily, SgCategory> = { math: 'math', compare: 'math', vector: 'vector' }

// --- Other named calls --------------------------------------------------------------------------------------------

export interface CallDef {
  id: string
  fn: string
  title: string
  category: SgCategory
  inputs: { id: string; label: string; type: SgType; def: string }[]
  outputs: { id: string; label: string; type: SgType; suffix?: string }[]
  modes: CustomRenderMode[]
  /** Base for the name a new node of this kind is declared under. */
  base: string
  /** A Shader Graph helper the node calls: defined in the material's own source, never in the prelude. */
  helper?: string
}

const TEXTURE_OUTPUTS: CallDef['outputs'] = [
  { id: 'rgb', label: 'Color', type: 'vec3', suffix: '.rgb' },
  { id: 'a', label: 'Alpha', type: 'float', suffix: '.a' },
  { id: 'rgba', label: 'RGBA', type: 'vec4' },
]

export const CALLS: CallDef[] = [
  { id: 'texture', fn: 'texture', title: 'Image Texture', category: 'texture', base: 'tex', modes: ALL_MODES,
    inputs: [{ id: 'tex', label: 'Texture', type: 'sampler2D', def: '' }, { id: 'uv', label: 'UV', type: 'vec2', def: 'fragTexCoord' }],
    outputs: TEXTURE_OUTPUTS },
  { id: 'textureLod', fn: 'textureLod', title: 'Image Texture (LOD)', category: 'texture', base: 'tex', modes: ALL_MODES,
    inputs: [{ id: 'tex', label: 'Texture', type: 'sampler2D', def: '' }, { id: 'uv', label: 'UV', type: 'vec2', def: 'fragTexCoord' },
             { id: 'lod', label: 'LOD', type: 'float', def: '0.0' }],
    outputs: TEXTURE_OUTPUTS },
  { id: 'toLinear', fn: 'toLinear', title: 'To Linear', category: 'color', base: 'lin', modes: ALL_MODES,
    inputs: [{ id: 'c', label: 'Color', type: 'vec3', def: 'vec3(0.5)' }], outputs: [{ id: 'out', label: 'Color', type: 'vec3' }] },
  { id: 'toSrgb', fn: 'toSrgb', title: 'To sRGB', category: 'color', base: 'srgb', modes: SURFACE_MODES,
    inputs: [{ id: 'c', label: 'Color', type: 'vec3', def: 'vec3(0.5)' }], outputs: [{ id: 'out', label: 'Color', type: 'vec3' }] },
  { id: 'normalMap', fn: 'sg_normalMap', title: 'Normal Map', category: 'vector', base: 'nrm', modes: SURFACE_MODES, helper: 'sg_normalMap',
    inputs: [{ id: 'texel', label: 'Color', type: 'vec3', def: 'vec3(0.5, 0.5, 1.0)' }, { id: 'strength', label: 'Strength', type: 'float', def: '1.0' }],
    outputs: [{ id: 'out', label: 'Normal', type: 'vec3' }] },
  { id: 'fresnel', fn: 'sg_fresnel', title: 'Fresnel', category: 'color', base: 'fres', modes: SURFACE_MODES, helper: 'sg_fresnel',
    inputs: [{ id: 'ior', label: 'IOR', type: 'float', def: '1.45' }, { id: 'n', label: 'Normal', type: 'vec3', def: 'getNormal()' }],
    outputs: [{ id: 'out', label: 'Factor', type: 'float' }] },
]

const CALL_BY_FN = new Map(CALLS.map(c => [`${c.fn}/${c.inputs.length}`, c]))
export function callDef(fn: string, arity: number): CallDef | undefined { return CALL_BY_FN.get(`${fn}/${arity}`) }
export function callById(id: string): CallDef | undefined { return CALLS.find(c => c.id === id) }

/**
 * The helper functions graph nodes call. They live in the material's own source, above the entry point, inserted
 * the first time a node needs one: the custom prelude never changes, so no stored WGSL goes stale.
 */
export const HELPERS: Record<string, string> = {
  sg_normalMap: `// Shader Graph: a normal map's texel (0..1) to a world-space normal, through the surface's tangent frame.
vec3 sg_normalMap(vec3 texel, float strength) {
    vec3 n = texel * 2.0 - 1.0;
    n.xy *= strength;
    return normalize(TBN * n);
}`,
  sg_fresnel: `// Shader Graph: Schlick's Fresnel for a dielectric of index \`ior\`, seen from the camera.
float sg_fresnel(float ior, vec3 n) {
    vec3 v = normalize(u_viewPos - fragPos);
    float f0 = pow((ior - 1.0) / (ior + 1.0), 2.0);
    return f0 + (1.0 - f0) * pow(1.0 - max(dot(normalize(n), v), 0.0), 5.0);
}`,
}

// --- Inputs (prelude symbols) -------------------------------------------------------------------------------------

export interface InputDef {
  /** The text that reads it: an identifier, or a call such as `getNormal()`. */
  symbol: string
  title: string
  type: SgType
  modes: CustomRenderMode[]
}

export const INPUTS: InputDef[] = [
  { symbol: 'fragTexCoord', title: 'UV', type: 'vec2', modes: ALL_MODES },
  { symbol: 'fragPos', title: 'Position', type: 'vec3', modes: SURFACE_MODES },
  { symbol: 'getNormal()', title: 'Normal', type: 'vec3', modes: SURFACE_MODES },
  { symbol: 'TBN', title: 'Tangent Frame', type: 'mat3', modes: SURFACE_MODES },
  { symbol: 'u_viewPos', title: 'Camera Position', type: 'vec3', modes: ALL_MODES },
  { symbol: 'u_time', title: 'Time', type: 'float', modes: ALL_MODES },
  { symbol: 'gl_FragCoord', title: 'Fragment Coordinate', type: 'vec4', modes: ALL_MODES },
  { symbol: 'shadowCalculation()', title: 'Sun Shadow', type: 'float', modes: ['forward'] },
  { symbol: 'u_screenTexture', title: 'Screen Color', type: 'sampler2D', modes: ['screen'] },
  { symbol: 'u_depth', title: 'Scene Depth', type: 'sampler2D', modes: ['screen'] },
  { symbol: 'screenUV()', title: 'Screen UV', type: 'vec2', modes: ['screen'] },
  { symbol: 'u_resolution', title: 'Resolution', type: 'vec2', modes: ['screen'] },
  { symbol: 'u_invViewProj', title: 'Inverse View-Projection', type: 'mat4', modes: ['screen'] },
  { symbol: 'u_sunDir', title: 'Sun Direction', type: 'vec3', modes: ['screen'] },
  { symbol: 'u_sunUV', title: 'Sun Screen UV', type: 'vec2', modes: ['screen'] },
  { symbol: 'u_sunVisible', title: 'Sun Visibility', type: 'float', modes: ['screen'] },
  { symbol: 'u_exposure', title: 'Exposure', type: 'float', modes: ['screen'] },
]

const INPUT_BY_SYMBOL = new Map(INPUTS.map(i => [i.symbol, i]))
export function inputDef(symbol: string): InputDef | undefined { return INPUT_BY_SYMBOL.get(symbol) }

// --- Outputs ------------------------------------------------------------------------------------------------------

export interface SurfaceField { id: string; label: string; type: SgType; defaultHint: string }

/** Surface's fields, in the order the deferred epilogue declares them, with the value it starts each at. */
export const SURFACE_FIELDS: SurfaceField[] = [
  { id: 'albedo', label: 'Albedo', type: 'vec3', defaultHint: 'white' },
  { id: 'normal', label: 'Normal', type: 'vec3', defaultHint: 'geometry normal' },
  { id: 'metallic', label: 'Metallic', type: 'float', defaultHint: '0' },
  { id: 'roughness', label: 'Roughness', type: 'float', defaultHint: '1' },
  { id: 'emissive', label: 'Emission', type: 'vec3', defaultHint: 'black' },
  { id: 'ao', label: 'Ambient Occlusion', type: 'float', defaultHint: '1' },
]

// --- The add menu ---------------------------------------------------------------------------------------------------

export type AddEntry =
  | { kind: 'op'; id: string; op: string; title: string; category: SgCategory }
  | { kind: 'call'; id: string; call: string; title: string; category: SgCategory }
  | { kind: 'input'; id: string; symbol: string; title: string; category: SgCategory }
  | { kind: 'param'; id: string; type: 'float' | 'vec2' | 'vec3' | 'vec4' | 'sampler2D' | 'samplerCube'; color?: boolean; title: string; category: SgCategory }
  | { kind: 'combine'; id: string; type: 'vec2' | 'vec3' | 'vec4'; title: string; category: SgCategory }
  | { kind: 'swizzle'; id: string; title: string; category: SgCategory }
  | { kind: 'select'; id: string; title: string; category: SgCategory }
  | { kind: 'value'; id: string; title: string; category: SgCategory }
  | { kind: 'code'; id: string; title: string; category: SgCategory }

export const CATEGORY_TITLE: Record<SgCategory, string> = {
  input: 'Input', parameter: 'Parameter', math: 'Math', vector: 'Vector', color: 'Color', texture: 'Texture',
  converter: 'Converter', code: 'Code', output: 'Output',
}

/** The add menu for a mode, in category order. */
export function addEntries(mode: CustomRenderMode): AddEntry[] {
  const out: AddEntry[] = []
  for (const i of INPUTS) if (i.modes.includes(mode))
    out.push({ kind: 'input', id: `in:${i.symbol}`, symbol: i.symbol, title: i.title, category: 'input' })
  out.push(
    { kind: 'param', id: 'param:float', type: 'float', title: 'Float Parameter', category: 'parameter' },
    { kind: 'param', id: 'param:vec2', type: 'vec2', title: 'Vector2 Parameter', category: 'parameter' },
    { kind: 'param', id: 'param:vec3', type: 'vec3', title: 'Vector3 Parameter', category: 'parameter' },
    { kind: 'param', id: 'param:color', type: 'vec3', color: true, title: 'Color Parameter', category: 'parameter' },
    { kind: 'param', id: 'param:vec4', type: 'vec4', title: 'Vector4 Parameter', category: 'parameter' },
    { kind: 'param', id: 'param:sampler2D', type: 'sampler2D', title: 'Texture Parameter', category: 'parameter' },
    { kind: 'param', id: 'param:samplerCube', type: 'samplerCube', title: 'Cube Texture Parameter', category: 'parameter' },
    { kind: 'value', id: 'value', title: 'Value', category: 'input' },
    { kind: 'op', id: 'op:math', op: '+', title: 'Math', category: 'math' },
    { kind: 'op', id: 'op:clamp', op: 'clamp', title: 'Clamp', category: 'math' },
    { kind: 'op', id: 'op:smoothstep', op: 'smoothstep', title: 'Smoothstep', category: 'math' },
    { kind: 'op', id: 'op:mix', op: 'mix', title: 'Mix', category: 'math' },
    { kind: 'op', id: 'op:compare', op: '<', title: 'Compare', category: 'math' },
    { kind: 'select', id: 'select', title: 'Select', category: 'math' },
    { kind: 'op', id: 'op:vector', op: 'dot', title: 'Vector Math', category: 'vector' },
  )
  for (const c of CALLS) if (c.modes.includes(mode))
    out.push({ kind: 'call', id: `call:${c.id}`, call: c.id, title: c.title, category: c.category })
  out.push(
    { kind: 'combine', id: 'combine:vec2', type: 'vec2', title: 'Combine XY', category: 'converter' },
    { kind: 'combine', id: 'combine:vec3', type: 'vec3', title: 'Combine XYZ', category: 'converter' },
    { kind: 'combine', id: 'combine:vec4', type: 'vec4', title: 'Combine XYZW', category: 'converter' },
    { kind: 'swizzle', id: 'swizzle', title: 'Swizzle', category: 'converter' },
    { kind: 'code', id: 'code', title: 'Code Block', category: 'code' },
  )
  return out
}
