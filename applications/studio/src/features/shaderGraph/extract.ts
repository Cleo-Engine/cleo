// Code → graph. Walks the entry function (`fragment()` / `surface(inout Surface s)`) statement by statement and
// turns what it can into typed nodes, keeping every node's text span so edit.ts can splice changes back in.
// Nothing is refused: a statement the graph can't take apart (if, for, compound assignment…) becomes a Code node
// holding its text, so every shader that parses produces a graph.
import type { CustomRenderMode, CustomUniform } from 'cleo'
import { parseGlsl, spanOf, triviaMask } from './glslParse'
import {
  FAMILY_CATEGORY, SURFACE_FIELDS, callDef, inputDef, opForBinary, opForCall, opDef, typeFromName, vecSize, widest, floatVec,
} from './nodeCatalog'
import type { ParseResult, ShaderGraph, SgEdge, SgInput, SgLiteral, SgNode, SgOutput, SgStatement, SgType, Span } from './types'

export interface ExtractOptions {
  mode: CustomRenderMode
  uniforms: CustomUniform[]
  /** Input symbols the user placed on the canvas without wiring them yet (kept in the layout, not the code). */
  pinned?: string[]
}

type Ref = { node: string; output: string }
type Val = { ref: Ref; lit?: undefined } | { lit: SgLiteral; ref?: undefined }

interface Ctx {
  /** The key the node made for this expression gets. */
  key: string
  stmt: number
  /** The expression is an operand of an operator: a re-emitted operator here needs parentheses. */
  parentIsOp?: boolean
  /** A declaration's whole initializer: a multi-argument constructor there is a Combine node, not a literal. */
  atRoot?: boolean
}

interface Root { name: string; stmt: Span; nameSpan: Span; type?: string }

export const ENTRY_NAME: Record<CustomRenderMode, string> = { forward: 'fragment', screen: 'fragment', deferred: 'surface' }

const VIRTUAL: Span = [-1, -1]

/** Uniform type → graph type. */
function uniformType(t: CustomUniform['type']): SgType {
  return t === 'int' || t === 'bool' || t === 'float' || t === 'vec2' || t === 'vec3' || t === 'vec4'
    || t === 'sampler2D' || t === 'samplerCube' ? t : 'any'
}

/** The non-comma arguments of a call (the parser keeps the commas in `args`). */
export function callArgs(call: any): any[] {
  return (call.args ?? []).filter((a: any) => !(a?.type === 'literal' && a.literal === ','))
}

const IDENT_RE = /[A-Za-z_][A-Za-z0-9_]*/g

class Builder {
  readonly mask: Uint8Array
  readonly nodes = new Map<string, SgNode>()
  readonly edges: SgEdge[] = []
  readonly statements: SgStatement[] = []
  /** What each local (and `s.<field>`) currently holds. */
  readonly env = new Map<string, Ref>()
  readonly localTypes = new Map<string, SgType>()
  private readonly versions = new Map<string, number>()
  private codeOrdinal = 0
  private readonly uniformTypes = new Map<string, SgType>()
  surfaceVar = 's'

  constructor(readonly src: string, readonly mode: CustomRenderMode, uniforms: CustomUniform[]) {
    this.mask = triviaMask(src)
    for (const u of uniforms) this.uniformTypes.set(u.name, uniformType(u.type))
  }

  span(n: any): Span { return spanOf(n, this.mask) }
  text(s: Span): string { return this.src.slice(s[0], s[1]) }

  // --- Nodes --------------------------------------------------------------------------------------------------

  add(node: SgNode): SgNode { this.nodes.set(node.key, node); return node }

  link(input: SgInput, ref: Ref, to: string, readonly = false): void {
    input.link = ref
    this.edges.push({
      id: `${ref.node}:${ref.output}->${to}:${input.id}`,
      from: { ...ref }, to: { node: to, input: input.id }, ...(readonly ? { readonly: true } : {}),
    })
  }

  outputType(ref: Ref): SgType {
    return this.nodes.get(ref.node)?.outputs.find(o => o.id === ref.output)?.type ?? 'any'
  }

  ensureParam(name: string): Ref {
    const key = `param:${name}`
    if (!this.nodes.has(key)) {
      const type = this.uniformTypes.get(name) ?? 'any'
      this.add({
        key, kind: 'param', title: name, category: 'parameter', op: name, inputs: [],
        outputs: [{ id: 'value', label: type, type }], span: VIRTUAL, inline: false, stmt: -1,
      })
    }
    return { node: key, output: 'value' }
  }

  ensureInput(symbol: string, fallback?: { title: string; type: SgType }): Ref {
    const key = `in:${symbol}`
    if (!this.nodes.has(key)) {
      const def = inputDef(symbol)
      const title = def?.title ?? fallback?.title ?? symbol
      const type = def?.type ?? fallback?.type ?? 'any'
      this.add({
        key, kind: 'input', title, category: 'input', op: symbol, inputs: [],
        outputs: [{ id: 'value', label: type, type }], span: VIRTUAL, inline: false, stmt: -1,
      })
    }
    return { node: key, output: 'value' }
  }

  /** What reading `name` gives: a local's current value, a parameter, or a prelude input. */
  readName(name: string): Ref {
    const local = this.env.get(name)
    if (local) return local
    if (name.startsWith('u_') && this.uniformTypes.has(name.slice(2))) return this.ensureParam(name.slice(2))
    const sv = this.surfaceVar + '.'
    if (name.startsWith(sv)) {
      const field = SURFACE_FIELDS.find(f => f.id === name.slice(sv.length))
      return this.ensureInput(name, { title: field ? `Surface ${field.label}` : name, type: field?.type ?? 'any' })
    }
    return this.ensureInput(name, { title: name, type: this.localTypes.get(name) ?? 'any' })
  }

  /** Whether a name read inside a Code node is worth an edge: a local, a parameter or a known input. */
  resolvable(name: string): boolean {
    if (this.env.has(name)) return true
    if (name.startsWith('u_') && this.uniformTypes.has(name.slice(2))) return true
    if (name.startsWith(this.surfaceVar + '.')) return true
    return !!inputDef(name)
  }

  nextVersionKey(prefix: 'var' | 'code', name: string): string {
    const id = `${prefix}:${name}`
    const n = (this.versions.get(id) ?? 0) + 1
    this.versions.set(id, n)
    return n === 1 ? id : `${id}@${n}`
  }

  // --- Literals -----------------------------------------------------------------------------------------------

  literalValue(e: any): { value: number | boolean | number[]; type: SgType } | null {
    switch (e?.type) {
      case 'float_constant': return { value: parseFloat(String(e.token).replace(/[fF]$/, '')), type: 'float' }
      case 'int_constant': return { value: Number(e.token), type: 'int' }
      case 'bool_constant': return { value: e.token === 'true', type: 'bool' }
      case 'group': return this.literalValue(e.expression)
      case 'unary': {
        const op = e.operator?.literal
        if (op !== '-' && op !== '+') return null
        const inner = this.literalValue(e.expression)
        if (!inner || typeof inner.value !== 'number') return null
        return { value: op === '-' ? -inner.value : inner.value, type: inner.type }
      }
      case 'function_call': {
        if (e.identifier?.type !== 'type_specifier') return null
        const t = typeFromName(e.identifier.specifier?.token ?? e.identifier.specifier?.identifier ?? '')
        if (!t || (t !== 'float' && t !== 'int' && vecSize(t) < 2)) return null
        const args = callArgs(e)
        const comps: number[] = []
        for (const a of args) {
          const v = this.literalValue(a)
          if (!v || typeof v.value !== 'number') return null
          comps.push(v.value)
        }
        if (comps.length === 0 || (comps.length !== 1 && comps.length !== vecSize(t))) return null
        if (t === 'float' || t === 'int') return { value: comps[0], type: t }
        return { value: comps, type: t }
      }
      default: return null
    }
  }

  literalOf(e: any): SgLiteral | null {
    const v = this.literalValue(e)
    if (!v) return null
    const span = this.span(e)
    return { text: this.text(span), span, value: v.value, type: v.type }
  }

  // --- Expressions --------------------------------------------------------------------------------------------

  valueOf(e: any, ctx: Ctx): Val {
    const combineAtRoot = ctx.atRoot && e?.type === 'function_call' && e.identifier?.type === 'type_specifier'
      && callArgs(e).length > 1
    const lit = combineAtRoot ? null : this.literalOf(e)
    if (lit) return { lit }
    switch (e?.type) {
      case 'group': return this.valueOf(e.expression, { ...ctx, parentIsOp: false })
      case 'identifier': return { ref: this.readName(e.identifier) }
      case 'function_call': return this.call(e, ctx)
      case 'binary': return this.binary(e, ctx)
      case 'unary': return this.unary(e, ctx)
      case 'postfix': return this.postfix(e, ctx)
      case 'ternary': return this.select(e, ctx)
      default: return { ref: this.exprNode(e, ctx) }
    }
  }

  /** Build an input from an argument, making its node (inline) or reading its value. */
  input(arg: any, id: string, label: string, type: SgType, ctx: Ctx, parentIsOp: boolean, fixed = false): SgInput {
    const span = this.span(arg)
    const v = this.valueOf(arg, { key: `${ctx.key}/${id}`, stmt: ctx.stmt, parentIsOp })
    const input: SgInput = { id, label, type, span, ...(fixed && type !== 'any' ? { fixed: true } : {}) }
    if (v.lit) { input.literal = v.lit; if (type === 'any') input.type = v.lit.type }
    else {
      this.link(input, v.ref, ctx.key)
      if (type === 'any') input.type = this.outputType(v.ref)
    }
    return input
  }

  inputType(input: SgInput): SgType {
    if (input.literal) return input.literal.type
    if (input.link) return this.outputType(input.link)
    return input.type
  }

  node(ctx: Ctx, n: Omit<SgNode, 'key' | 'stmt' | 'inline' | 'span'> & { span: Span }): SgNode {
    return this.add({ ...n, key: ctx.key, stmt: ctx.stmt, inline: true, ...(ctx.parentIsOp ? { inOperator: true } : {}) })
  }

  call(e: any, ctx: Ctx): Val {
    const args = callArgs(e)
    let id = e.identifier
    // A call to a function this file defines parses as a type specifier naming it: only a keyword is a constructor.
    if (id?.type === 'type_specifier' && id.specifier?.type !== 'keyword') {
      const name = id.specifier?.identifier
      id = name ? { type: 'identifier', identifier: name } : id
    }
    if (id?.type === 'type_specifier') {
      const typeName: string = id.specifier?.token ?? id.specifier?.identifier ?? 'any'
      const t = typeFromName(typeName) ?? 'any'
      if (args.length === 1) {
        const input = this.input(args[0], 'x', 'Value', 'any', ctx, false)
        const n = this.node(ctx, {
          kind: 'convert', title: typeName, category: 'converter', op: typeName, inputs: [input],
          outputs: [{ id: 'out', label: typeName, type: t }], span: this.span(e),
        })
        return { ref: { node: n.key, output: 'out' } }
      }
      const size = vecSize(t)
      const named = args.length === size
      const inputs = args.map((a, i) => named
        ? this.input(a, 'xyzw'[i], 'XYZW'[i], 'float', ctx, false, true)
        : this.input(a, `a${i}`, `Arg ${i + 1}`, 'any', ctx, false))
      const n = this.node(ctx, {
        kind: 'combine', title: `Combine ${typeName}`, category: 'converter', op: typeName, inputs,
        outputs: [{ id: 'out', label: typeName, type: t }], span: this.span(e),
      })
      return { ref: { node: n.key, output: 'out' } }
    }
    if (id?.type !== 'identifier') return { ref: this.exprNode(e, ctx) }

    const name: string = id.identifier
    if (args.length === 0 && inputDef(`${name}()`)) return { ref: this.ensureInput(`${name}()`) }

    const op = opForCall(name, args.length)
    if (op) {
      const inputs = args.map((a, i) => this.input(a, op.inputs[i].id, op.inputs[i].label, 'any', ctx, false))
      const out = op.out === 'gen'
        ? widest(inputs.filter((_, i) => !(op.id === 'mix' && i === 2) && !(op.id === 'refract' && i === 2)).map(i => this.inputType(i)))
        : op.out
      const n = this.node(ctx, {
        kind: 'call', title: op.title, category: FAMILY_CATEGORY[op.family], op: op.id, inputs,
        outputs: [{ id: 'out', label: 'Result', type: out }], span: this.span(e),
      })
      return { ref: { node: n.key, output: 'out' } }
    }

    const cd = callDef(name, args.length)
    if (cd) {
      const inputs = args.map((a, i) => this.input(a, cd.inputs[i].id, cd.inputs[i].label, cd.inputs[i].type, ctx, false, true))
      const cube = cd.fn.startsWith('texture') && this.inputType(inputs[0]) === 'samplerCube'
      if (cube) inputs[1].type = 'vec3'
      const n = this.node(ctx, {
        kind: 'call', title: cube ? 'Cube Texture' : cd.title, category: cd.category, catalogId: cd.id, op: cd.fn, inputs,
        outputs: cd.outputs.map(o => ({ ...o })), span: this.span(e),
      })
      return { ref: { node: n.key, output: cd.outputs.find(o => !o.suffix)!.id } }
    }

    const inputs = args.map((a, i) => this.input(a, `a${i}`, `Arg ${i + 1}`, 'any', ctx, false))
    const n = this.node(ctx, {
      kind: 'call', title: name, category: 'code', op: name, inputs,
      outputs: [{ id: 'out', label: 'Result', type: 'any' }], span: this.span(e),
    })
    return { ref: { node: n.key, output: 'out' } }
  }

  binary(e: any, ctx: Ctx): Val {
    const op = opForBinary(e.operator?.literal)
    if (!op) return { ref: this.exprNode(e, ctx) }
    const a = this.input(e.left, 'a', 'A', 'any', ctx, true)
    const b = this.input(e.right, 'b', 'B', 'any', ctx, true)
    let out: SgType = op.out === 'bool' ? 'bool' : 'any'
    if (op.out === 'gen') {
      const ta = this.inputType(a), tb = this.inputType(b)
      const mat = (t: SgType) => t === 'mat3' || t === 'mat4'
      out = mat(ta) && !mat(tb) ? tb : mat(tb) && !mat(ta) ? ta : widest([ta, tb])
    }
    const n = this.node(ctx, {
      kind: 'op', title: op.title, category: FAMILY_CATEGORY[op.family], op: op.id, inputs: [a, b],
      outputs: [{ id: 'out', label: 'Result', type: out }], span: this.span(e),
    })
    return { ref: { node: n.key, output: 'out' } }
  }

  unary(e: any, ctx: Ctx): Val {
    const tok = e.operator?.literal
    if (tok === '+') return this.valueOf(e.expression, ctx)
    const id = tok === '-' ? 'neg' : tok === '!' ? 'not' : null
    const op = opDef(id ?? undefined)
    if (!op) return { ref: this.exprNode(e, ctx) }
    const x = this.input(e.expression, 'x', 'Value', 'any', ctx, true)
    const n = this.node(ctx, {
      kind: 'op', title: op.title, category: FAMILY_CATEGORY[op.family], op: op.id, inputs: [x],
      outputs: [{ id: 'out', label: 'Result', type: op.out === 'bool' ? 'bool' : this.inputType(x) }], span: this.span(e),
    })
    return { ref: { node: n.key, output: 'out' } }
  }

  postfix(e: any, ctx: Ctx): Val {
    const pf = e.postfix
    if (pf?.type !== 'field_selection') return { ref: this.exprNode(e, ctx) }
    const sel: string = pf.selection?.identifier ?? pf.selection?.literal ?? ''
    let base = e.expression
    if (base?.type === 'identifier' && base.identifier === this.surfaceVar && this.mode === 'deferred')
      return { ref: this.readName(`${this.surfaceVar}.${sel}`) }

    // A catalog call's named output (`texture(…).rgb` = the texture's Color) is that node's socket, not a Swizzle.
    // Not for a declaration's whole value (`vec3 c = texture(…).rgb;`): the call would take the key `c` names, and
    // the local is the swizzled value, so there it stays a Swizzle over the call.
    let inner = base
    while (inner?.type === 'group') inner = inner.expression
    if (!ctx.atRoot && inner?.type === 'function_call' && inner.identifier?.type === 'identifier') {
      const cd = callDef(inner.identifier.identifier, callArgs(inner).length)
      const named = cd?.outputs.find(o => o.suffix === `.${sel}`)
      if (named) {
        const v = this.valueOf(inner, ctx)
        if (v.ref) return { ref: { node: v.ref.node, output: named.id } }
      }
    }
    if (inner?.type === 'identifier') {
      const ref = this.env.get(inner.identifier)
      const node = ref && this.nodes.get(ref.node)
      const named = node && ref.output === mainOutput(node)?.id ? node.outputs.find(o => o.suffix === `.${sel}`) : undefined
      if (named) return { ref: { node: node!.key, output: named.id } }
    }

    const input = this.input(base, 'value', 'Vector', 'any', ctx, false)
    const swz = /^[xyzw]{1,4}$|^[rgba]{1,4}$|^[stpq]{1,4}$/.test(sel)
    const out: SgType = swz ? floatVec(sel.length) : 'any'
    const n = this.node(ctx, {
      kind: 'swizzle', title: `.${sel}`, category: 'converter', op: sel, inputs: [input],
      outputs: [{ id: 'out', label: sel, type: out }], span: this.span(e),
    })
    n.opSpan = this.span(pf.selection)
    return { ref: { node: n.key, output: 'out' } }
  }

  select(e: any, ctx: Ctx): Val {
    const c = this.input(e.expression, 'cond', 'Condition', 'bool', ctx, true, true)
    const a = this.input(e.left, 'a', 'True', 'any', ctx, true)
    const b = this.input(e.right, 'b', 'False', 'any', ctx, true)
    const n = this.node(ctx, {
      kind: 'select', title: 'Select', category: 'math', inputs: [c, a, b],
      outputs: [{ id: 'out', label: 'Result', type: widest([this.inputType(a), this.inputType(b)]) }], span: this.span(e),
    })
    return { ref: { node: n.key, output: 'out' } }
  }

  /** An expression the graph shows as text, with a read-only input per name it reads. */
  exprNode(e: any, ctx: Ctx): Ref {
    const span = this.span(e)
    const names = this.collect(e)
    const inputs: SgInput[] = []
    const n = this.node(ctx, {
      kind: 'expr', title: 'Expression', category: 'code', inputs, code: this.text(span),
      outputs: [{ id: 'out', label: 'Result', type: 'any' }], span,
    })
    for (const name of names.reads) if (this.resolvable(name)) {
      const input: SgInput = { id: name, label: name, type: 'any', readonly: true }
      inputs.push(input)
      this.link(input, this.readName(name), n.key, true)
    }
    return { node: n.key, output: 'out' }
  }

  // --- Names a piece of code reads and writes ---------------------------------------------------------------

  lvalue(left: any): { name: string; partial: boolean } | null {
    if (!left) return null
    if (left.type === 'identifier') return { name: left.identifier, partial: false }
    if (left.type === 'group') return this.lvalue(left.expression)
    if (left.type === 'postfix') {
      const pf = left.postfix
      if (pf?.type === 'field_selection' && left.expression?.type === 'identifier'
          && left.expression.identifier === this.surfaceVar && this.mode === 'deferred')
        return { name: `${this.surfaceVar}.${pf.selection?.identifier ?? ''}`, partial: false }
      const inner = this.lvalue(left.expression)
      return inner ? { name: inner.name, partial: true } : null
    }
    return null
  }

  collect(root: any): { reads: string[]; writes: string[]; declared: string[] } {
    const reads: string[] = []
    const writes: string[] = []
    const declared = new Set<string>()
    const topDeclared: string[] = []
    const read = (n: string) => { if (!declared.has(n) && !reads.includes(n)) reads.push(n) }
    const write = (n: string) => { if (!declared.has(n) && !writes.includes(n)) writes.push(n) }
    const walk = (n: any, depth: number): void => {
      if (!n || typeof n !== 'object') return
      if (Array.isArray(n)) { for (const c of n) walk(c, depth); return }
      switch (n.type) {
        case 'identifier': read(n.identifier); return
        case 'function_call':
          if (n.identifier?.type === 'postfix') walk(n.identifier, depth)
          walk(n.args, depth)
          return
        case 'postfix': {
          const pf = n.postfix
          if (pf?.type === 'field_selection') {
            const base = n.expression
            if (base?.type === 'identifier' && base.identifier === this.surfaceVar && this.mode === 'deferred')
              read(`${this.surfaceVar}.${pf.selection?.identifier ?? ''}`)
            else walk(base, depth)
            return
          }
          walk(n.expression, depth)
          if (pf?.type === 'quantifier') walk(pf.expression, depth)
          else if (pf?.type === 'literal' && (pf.literal === '++' || pf.literal === '--')) {
            const lv = this.lvalue(n.expression)
            if (lv) write(lv.name)
          }
          return
        }
        case 'declaration':
          walk(n.initializer, depth)
          walk(n.quantifier, depth)
          declared.add(n.identifier.identifier)
          if (depth === 0) topDeclared.push(n.identifier.identifier)
          return
        case 'assignment': {
          const lv = this.lvalue(n.left)
          if (lv) {
            if (n.operator?.literal !== '=' || lv.partial) read(lv.name)
            write(lv.name)
            if (n.left?.type === 'postfix') {
              // Index expressions on the left are reads (a[i] = …).
              const pf = n.left.postfix
              if (pf?.type === 'quantifier') walk(pf.expression, depth)
            }
          } else walk(n.left, depth)
          walk(n.right, depth)
          return
        }
        case 'unary': {
          const op = n.operator?.literal
          if (op === '++' || op === '--') { const lv = this.lvalue(n.expression); if (lv) { read(lv.name); write(lv.name) } }
          walk(n.expression, depth)
          return
        }
        case 'compound_statement':
          walk(n.statements, depth + 1)
          return
        case 'for_statement': case 'while_statement': case 'do_statement': case 'if_statement': case 'switch_statement':
          for (const [k, v] of Object.entries(n)) if (k !== 'location' && k !== 'type' && v && typeof v === 'object') walk(v, depth + 1)
          return
        case 'parameter_declaration': if (n.identifier?.identifier) declared.add(n.identifier.identifier); return
        case 'type_specifier': case 'keyword': case 'literal': case 'float_constant': case 'int_constant':
        case 'uint_constant': case 'bool_constant': case 'double_constant': case 'type_name': case 'preprocessor':
        case 'struct': case 'fully_specified_type':
          return
        default:
          for (const [k, v] of Object.entries(n)) if (k !== 'location' && k !== 'type' && v && typeof v === 'object') walk(v, depth)
      }
    }
    walk(root, 0)
    // Block-scoped names don't leave the statement; a top-level declaration's names do (they are its outputs).
    return { reads, writes: [...writes, ...topDeclared.filter(n => !writes.includes(n))], declared: topDeclared }
  }

  /** A statement the graph shows as text. */
  codeNode(st: any, i: number, span: Span, names: { reads: string[]; writes: string[]; declared: string[] }): void {
    const first = names.writes[0]
    const key = first ? this.nextVersionKey('code', first) : `code:#${++this.codeOrdinal}`
    const inputs: SgInput[] = []
    const outputs: SgOutput[] = names.writes.map(n => ({ id: n, label: n, type: this.localTypes.get(n) ?? surfaceType(n, this.surfaceVar) }))
    const node = this.add({
      key, kind: 'code', title: CODE_TITLE[st.type] ?? 'Code', category: 'code', inputs, outputs, span,
      code: this.text(span), inline: false, stmt: i,
    })
    for (const name of names.reads) if (this.resolvable(name)) {
      const input: SgInput = { id: name, label: name, type: 'any', readonly: true }
      inputs.push(input)
      this.link(input, this.readName(name), node.key, true)
    }
    if (st.type === 'declaration_statement' && st.declaration?.type === 'declarator_list') {
      const t = typeFromName(this.text(this.span(st.declaration.specified_type))) ?? 'any'
      for (const n of names.declared) this.localTypes.set(n, t)
      for (const o of outputs) if (names.declared.includes(o.id)) o.type = t
    }
    for (const n of names.writes) this.env.set(n, { node: key, output: n })
  }

  /** Bind a declaration's (or plain assignment's) value to its name. */
  bindRoot(v: Val, key: string, root: Root, t: SgType, stmt: number, init: any): Ref {
    const initSpan = this.span(init)
    const fresh = v.ref && v.ref.node === key ? this.nodes.get(key) : undefined
    if (fresh && v.ref!.output === mainOutput(fresh)?.id) {
      fresh.decl = root
      fresh.inline = false
      fresh.inOperator = undefined
      const main = mainOutput(fresh)!
      if (main.type === 'any' && t !== 'any') main.type = t
      return v.ref!
    }
    // A literal, or a name for a value made elsewhere: a Value node (`float k = 0.5;`, `vec3 b = a;`).
    const input: SgInput = { id: 'value', label: 'Value', type: t, span: initSpan }
    const node = this.add({
      key, kind: 'value', title: root.name, category: 'input', inputs: [input],
      outputs: [{ id: 'out', label: root.name, type: t !== 'any' ? t : (v.lit?.type ?? 'any') }],
      span: initSpan, decl: root, inline: false, stmt,
    })
    if (v.lit) { input.literal = v.lit; if (t === 'any') input.type = v.lit.type }
    else this.link(input, v.ref!, node.key)
    return { node: key, output: 'out' }
  }
}

const CODE_TITLE: Record<string, string> = {
  if_statement: 'If', for_statement: 'For Loop', while_statement: 'While Loop', do_statement: 'Do Loop',
  switch_statement: 'Switch', declaration_statement: 'Declaration', expression_statement: 'Statement',
  preprocessor: 'Directive', return_statement: 'Return', discard_statement: 'Discard', compound_statement: 'Block',
  break_statement: 'Break', continue_statement: 'Continue',
}

function surfaceType(name: string, sv: string): SgType {
  if (!name.startsWith(sv + '.')) return 'any'
  return SURFACE_FIELDS.find(f => f.id === name.slice(sv.length + 1))?.type ?? 'any'
}

/** The output a node's own name (or text) reads as: the one with no suffix. */
export function mainOutput(node: SgNode): SgOutput | undefined {
  return node.outputs.find(o => !o.suffix) ?? node.outputs[0]
}

/** Parse `src` and project it onto a graph. */
export function extractGraph(src: string, opts: ExtractOptions): ParseResult {
  const parsed = parseGlsl(src)
  if (!parsed.ok) return { ok: false, error: parsed.problem.message, line: parsed.problem.line, column: parsed.problem.column }
  const program: any[] = parsed.ast.program ?? []
  const entryName = ENTRY_NAME[opts.mode]
  const fn = program.find(n => n?.type === 'function' && n.prototype?.header?.name?.identifier === entryName)
  if (!fn) {
    const sig = opts.mode === 'deferred' ? 'void surface(inout Surface s)' : 'vec4 fragment()'
    return { ok: false, error: `No ${sig} function: the graph draws that function's body.` }
  }

  const b = new Builder(src, opts.mode, opts.uniforms)
  if (opts.mode === 'deferred') {
    const p = fn.prototype.parameters?.find((x: any) => x?.type === 'parameter_declaration')
    if (p?.identifier?.identifier) b.surfaceVar = p.identifier.identifier
  }
  for (const u of opts.uniforms) b.ensureParam(u.name)

  const body = fn.body
  const stmts: any[] = body.statements ?? []
  const sv = b.surfaceVar

  // The output node first, filled in as its assignments are met.
  const outInputs: SgInput[] = opts.mode === 'deferred'
    ? SURFACE_FIELDS.map(f => ({ id: f.id, label: f.label, type: f.type, defaultHint: f.defaultHint, fixed: true }))
    : [{ id: 'color', label: 'Color', type: 'vec4', fixed: true }]
  const fnSpan = b.span(fn)
  b.add({
    key: 'out', kind: 'output', title: opts.mode === 'deferred' ? 'Surface Output' : 'Color Output', category: 'output',
    inputs: outInputs, outputs: [], span: fnSpan, inline: false, stmt: stmts.length,
  })

  // Which top-level statement is each output's final, plain write: the one the Output socket edits.
  const plainField = (st: any): string | null => {
    if (opts.mode !== 'deferred' || st?.type !== 'expression_statement') return null
    const e = st.expression
    if (e?.type !== 'assignment' || e.operator?.literal !== '=') return null
    const l = e.left
    if (l?.type === 'postfix' && l.postfix?.type === 'field_selection' && l.expression?.type === 'identifier'
        && l.expression.identifier === sv) {
      const f = l.postfix.selection?.identifier
      return SURFACE_FIELDS.some(x => x.id === f) ? f : null
    }
    return null
  }
  const finalWrite = new Map<string, number>()
  const names: ReturnType<Builder['collect']>[] = stmts.map(st => b.collect(st))
  stmts.forEach((st, i) => {
    for (const w of names[i].writes) if (w.startsWith(sv + '.')) finalWrite.set(w.slice(sv.length + 1), i)
    void st
  })
  let returnIndex = -1
  if (opts.mode !== 'deferred') stmts.forEach((st, i) => { if (st?.type === 'return_statement') returnIndex = i })

  const out = b.nodes.get('out')!
  stmts.forEach((st, i) => {
    const span = b.span(st)
    const nm = names[i]
    b.statements.push({ span, declares: nm.declared, writes: nm.writes, reads: nm.reads })
    let handled = false

    if (st.type === 'declaration_statement' && st.declaration?.type === 'declarator_list') {
      const decls = st.declaration.declarations ?? []
      const d = decls[0]
      const qualifiers = st.declaration.specified_type?.qualifiers
      if (decls.length === 1 && d?.initializer && !(d.quantifier?.length) && !(qualifiers?.length)) {
        const typeText = b.text(b.span(st.declaration.specified_type))
        const t = typeFromName(typeText) ?? 'any'
        const name: string = d.identifier.identifier
        const key = b.nextVersionKey('var', name)
        const root: Root = { name, stmt: span, nameSpan: b.span(d.identifier), type: typeText }
        const v = b.valueOf(d.initializer, { key, stmt: i, atRoot: true })
        const ref = b.bindRoot(v, key, root, t, i, d.initializer)
        b.env.set(name, ref)
        b.localTypes.set(name, t)
        handled = true
      }
    } else if (st.type === 'expression_statement' && st.expression?.type === 'assignment' && st.expression.operator?.literal === '=') {
      const e = st.expression
      const field = plainField(st)
      if (e.left?.type === 'identifier' && b.localTypes.has(e.left.identifier)) {
        const name: string = e.left.identifier
        const key = b.nextVersionKey('var', name)
        const root: Root = { name, stmt: span, nameSpan: b.span(e.left) }
        const v = b.valueOf(e.right, { key, stmt: i, atRoot: true })
        b.env.set(name, b.bindRoot(v, key, root, b.localTypes.get(name) ?? 'any', i, e.right))
        handled = true
      } else if (field && finalWrite.get(field) === i) {
        const input = out.inputs.find(x => x.id === field)!
        input.span = b.span(e.right)
        const v = b.valueOf(e.right, { key: `out/${field}`, stmt: i })
        if (v.lit) input.literal = v.lit
        else { b.link(input, v.ref, 'out'); b.env.set(`${sv}.${field}`, v.ref) }
        handled = true
      }
    } else if (st.type === 'return_statement' && i === returnIndex && st.expression) {
      const input = out.inputs[0]
      input.span = b.span(st.expression)
      const v = b.valueOf(st.expression, { key: 'out/color', stmt: i })
      if (v.lit) input.literal = v.lit
      else b.link(input, v.ref, 'out')
      handled = true
    }

    if (!handled) b.codeNode(st, i, span, nm)
  })

  // Outputs whose last write is code (`s.roughness += 0.1;`, a write inside an if): drawn, not rewirable.
  for (const input of out.inputs) {
    if (input.span || input.link || input.literal) continue
    const ref = b.env.get(`${sv}.${input.id}`)
    if (ref) { b.link(input, ref, 'out', true); input.readonly = true }
    else if (opts.mode !== 'deferred') input.readonly = true
  }

  for (const symbol of opts.pinned ?? []) {
    const def = inputDef(symbol)
    if (def && def.modes.includes(opts.mode)) b.ensureInput(symbol)
  }

  // Every identifier in the file counts as taken: a new name must not shadow or collide with any of them.
  const taken = new Set<string>(src.match(IDENT_RE) ?? [])
  for (const u of opts.uniforms) taken.add(`u_${u.name}`)
  const helpers = new Set<string>()
  for (const n of program) {
    const name = n?.type === 'function' ? n.prototype?.header?.name?.identifier : undefined
    if (name?.startsWith('sg_')) helpers.add(name)
  }

  const lb = b.span(body.lb)
  const rb = b.span(body.rb)
  const firstStmt = b.statements[0]?.span[0]
  let indent = '    '
  if (firstStmt !== undefined) {
    const lineStart = src.lastIndexOf('\n', firstStmt - 1) + 1
    const lead = src.slice(lineStart, firstStmt)
    if (/^[ \t]*$/.test(lead) && lead.length > 0) indent = lead
  }

  const graph: ShaderGraph = {
    mode: opts.mode,
    entry: { name: entryName, span: fnSpan, bodyOpen: lb[1], bodyClose: rb[0], indent },
    nodes: [...b.nodes.values()],
    edges: b.edges,
    statements: b.statements,
    taken,
    helpers,
  }
  return { ok: true, graph }
}
