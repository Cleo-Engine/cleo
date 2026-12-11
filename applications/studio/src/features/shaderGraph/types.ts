// The Shader Graph's model: a projection of a custom material's GLSL, never stored. extract.ts builds it from the
// source (with every node's text span), edit.ts turns a graph operation back into text splices at those spans.
// The source stays the only truth: there is no graph document to drift from it.
import type { CustomRenderMode } from 'cleo'

/** A value type as the graph tracks it. `any` = not inferable (an unknown global, a user function's result). */
export type SgType =
  | 'float' | 'int' | 'bool' | 'vec2' | 'vec3' | 'vec4' | 'mat3' | 'mat4'
  | 'sampler2D' | 'samplerCube' | 'any'

/** [start, end) offsets into the source, trimmed of surrounding whitespace and comments. */
export type Span = [number, number]

export type SgCategory = 'input' | 'parameter' | 'math' | 'vector' | 'color' | 'texture' | 'converter' | 'code' | 'output'

export type SgKind =
  | 'input'      // a prelude symbol: fragTexCoord, u_time, getNormal()…
  | 'param'      // a user uniform (u_<name>)
  | 'value'      // a local declared from a literal or another value: `float k = 0.5;` / `vec3 b = a;`
  | 'op'         // an operator: a + b, a < b, -a
  | 'call'       // a function call, catalog or not
  | 'combine'    // vecN(a, b, …)
  | 'convert'    // vecN(x) / float(x): one-argument constructor
  | 'swizzle'    // e.xyz, or a struct field
  | 'select'     // c ? a : b
  | 'expr'       // an expression the graph can't take apart (indexing, assignment in an expression…)
  | 'code'       // a statement the graph can't take apart (if, for, compound assignment…)
  | 'output'     // the entry point's result: the Surface (deferred) or the returned colour

/** A literal sitting in a socket: shown as the socket's inline widget and edited in place. */
export interface SgLiteral {
  text: string
  span: Span
  /** Parsed value: number, boolean, or the components of an all-constant constructor (one = splat). */
  value: number | boolean | number[]
  type: SgType
}

export interface SgInput {
  id: string
  label: string
  type: SgType
  /** Where this input's text is: replaced on connect/disconnect. Absent for a Surface field the code never sets. */
  span?: Span
  literal?: SgLiteral
  link?: { node: string; output: string }
  /** A Code/Expr node's read of a name: drawn, but not rewirable from the graph. */
  readonly?: boolean
  /** The socket wants exactly `type` (a Surface field, a texture's UV): a connection of another size is converted. */
  fixed?: boolean
  /** The Surface field's value when the code never assigns it (shown, not stored). */
  defaultHint?: string
}

export interface SgOutput {
  id: string
  label: string
  type: SgType
  /** Text appended to the node's reference when this output is read: '.rgb' for a texture's Color. */
  suffix?: string
}

export interface SgNode {
  key: string
  kind: SgKind
  title: string
  category: SgCategory
  /** Catalog entry, when the node is one (texture, mix, normalMap…). */
  catalogId?: string
  /** Operator token, function name, swizzle text, constructor type or input symbol — whatever the kind keys on. */
  op?: string
  inputs: SgInput[]
  outputs: SgOutput[]
  /** The expression's span (the whole statement for code nodes). */
  span: Span
  /** Set when the node is the value a local is declared/assigned from: `vec3 name = <node>;`. */
  decl?: { name: string; stmt: Span; type?: string; nameSpan: Span }
  /** Inline: it lives inside another expression and has no name of its own. */
  inline: boolean
  /** The top-level statement of the entry function this node belongs to (index into graph.statements). */
  stmt: number
  /** Code/Expr: the verbatim text. */
  code?: string
  /** True while an operator node sits directly in another operator: its re-emitted text is parenthesised. */
  inOperator?: boolean
  /** A Swizzle's selection text (`xyz`), replaced in place when the swizzle changes. */
  opSpan?: Span
}

export interface SgEdge {
  id: string
  from: { node: string; output: string }
  to: { node: string; input: string }
  readonly?: boolean
}

/** A top-level statement of the entry function, in order: what reordering and insertion work in. */
export interface SgStatement {
  span: Span
  /** Names this statement declares (and so defines for later statements). */
  declares: string[]
  /** Names it writes (declared or reassigned) and names it reads. `s.albedo` style for Surface fields. */
  writes: string[]
  reads: string[]
}

export interface ShaderGraph {
  mode: CustomRenderMode
  /** The entry function: `fragment` or `surface`. */
  entry: { name: string; span: Span; bodyOpen: number; bodyClose: number; indent: string }
  nodes: SgNode[]
  edges: SgEdge[]
  statements: SgStatement[]
  /** Every name the entry function or the file declares: what a new name must avoid. */
  taken: Set<string>
  /** Names of `sg_*` helpers already defined in the source. */
  helpers: Set<string>
}

export type ParseResult =
  | { ok: true; graph: ShaderGraph }
  | { ok: false; error: string; line?: number; column?: number }
