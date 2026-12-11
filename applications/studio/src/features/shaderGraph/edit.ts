// Graph → code. Every graph operation becomes text splices at the spans extract.ts recorded, so bytes the
// operation doesn't touch (formatting, comments, the code nodes) never change. Bigger operations run as steps,
// re-extracting between them: "connect" may first name an inline value (hoist it into a declaration), then move
// that declaration above its new reader, then point the reader at it. Each step leaves code that parses; the
// last result is parsed once more before it is returned, so the graph can never write code it can't read back.
import type { CustomRenderMode, CustomUniform } from 'cleo'
import { extractGraph, mainOutput } from './extract'
import {
  HELPERS, callById, defaultText, formatLiteral, isSampler, opDef, vecSize, type AddEntry, type OpDef,
} from './nodeCatalog'
import type { ShaderGraph, SgInput, SgNode, SgType, Span } from './types'

export interface EditContext {
  mode: CustomRenderMode
  uniforms: CustomUniform[]
  pinned: string[]
}

/** A key move: everything at `from` (and under `from/`) is now at `to`. Applied to the layout. */
export interface KeyRename { from: string; to: string }

export type EditOutcome =
  | {
      ok: true
      source: string
      /** The graph of `source`, as the edit's final check parsed it. */
      graph: ShaderGraph
      uniforms: CustomUniform[]
      pinned: string[]
      renames: KeyRename[]
      /** The node an add made (for placing it where the user dropped it). */
      created?: string
      /** Uniforms renamed by the edit: their values move with them. */
      uniformRenames?: { from: string; to: string }[]
    }
  | { ok: false; reason: string }

export type GraphOp =
  | { type: 'setLiteral'; node: string; input: string; value: number | boolean | number[] }
  | { type: 'connect'; from: { node: string; output: string }; to: { node: string; input: string } }
  | { type: 'disconnect'; to: { node: string; input: string } }
  | { type: 'add'; entry: AddEntry }
  | { type: 'delete'; nodes: string[] }
  | { type: 'setOp'; node: string; op: string }
  | { type: 'setSwizzle'; node: string; selection: string }
  | { type: 'rename'; node: string; name: string }
  | { type: 'promote'; node: string; input: string; name?: string }

/** A refusal the user should read: why the graph didn't do it. */
class Refusal extends Error {}

interface TextEdit { start: number; end: number; text: string }

/** Apply non-overlapping edits. An edit inside another's range is dropped (its text goes with the outer one). */
export function splice(src: string, edits: TextEdit[]): string {
  const sorted = [...edits].sort((a, b) => a.start - b.start || b.end - a.end)
  const kept: TextEdit[] = []
  for (const e of sorted) {
    const prev = kept[kept.length - 1]
    if (prev && e.start < prev.end) {
      if (e.end <= prev.end && prev.end > prev.start) continue   // contained in a replaced/removed range
      throw new Error('overlapping edits')
    }
    kept.push(e)
  }
  let out = src
  for (let i = kept.length - 1; i >= 0; i--) out = out.slice(0, kept[i].start) + kept[i].text + out.slice(kept[i].end)
  return out
}

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/
const RESERVED = new Set([
  'attribute', 'const', 'uniform', 'varying', 'layout', 'centroid', 'flat', 'smooth', 'break', 'continue', 'do', 'for',
  'while', 'switch', 'case', 'default', 'if', 'else', 'in', 'out', 'inout', 'float', 'int', 'void', 'bool', 'true',
  'false', 'invariant', 'discard', 'return', 'mat2', 'mat3', 'mat4', 'vec2', 'vec3', 'vec4', 'ivec2', 'ivec3', 'ivec4',
  'bvec2', 'bvec3', 'bvec4', 'uint', 'uvec2', 'uvec3', 'uvec4', 'lowp', 'mediump', 'highp', 'precision', 'sampler2D',
  'sampler3D', 'samplerCube', 'struct', 'Surface',
])

/** A GLSL type name for a graph type, or null when the graph doesn't know it well enough to declare a variable. */
function declType(t: SgType): string | null {
  return t === 'any' || isSampler(t) ? null : t
}

const SWIZZLE_RE = /^[xyzw]{1,4}$|^[rgba]{1,4}$|^[stpq]{1,4}$/

class Editor {
  graph!: ShaderGraph
  renames: KeyRename[] = []
  uniformRenames: { from: string; to: string }[] = []

  /** `graph`, when the caller has it, must be `src`'s: it saves a parse (the parser is the slow part of an edit). */
  constructor(public src: string, public ctx: EditContext, graph?: ShaderGraph) {
    if (graph) this.graph = graph
    else this.reparse()
  }

  reparse(): void {
    const r = extractGraph(this.src, this.ctx)
    if (!r.ok) throw new Error(`the edit produced code that does not parse (${r.error})`)
    this.graph = r.graph
  }

  apply(edits: TextEdit[]): void {
    this.src = splice(this.src, edits)
    this.reparse()
  }

  /** The key `key` has now, after the renames this edit has made so far. */
  track(key: string): string {
    let k = key
    for (const r of this.renames) if (k === r.from || k.startsWith(r.from + '/')) k = r.to + k.slice(r.from.length)
    return k
  }

  node(key: string): SgNode {
    const n = this.graph.nodes.find(x => x.key === this.track(key))
    if (!n) throw new Error(`no node ${key}`)
    return n
  }

  input(node: SgNode, id: string): SgInput {
    const i = node.inputs.find(x => x.id === id)
    if (!i) throw new Error(`no input ${node.key}.${id}`)
    return i
  }

  text(s: Span): string { return this.src.slice(s[0], s[1]) }

  // --- Positions ----------------------------------------------------------------------------------------------

  /** Where a new statement goes so it runs before statement `index` (or at the end of the body). */
  insertAt(index: number, code: string): TextEdit {
    const g = this.graph
    const indent = g.entry.indent
    const at = index < g.statements.length ? g.statements[index].span[0] : g.entry.bodyClose
    const lineStart = this.src.lastIndexOf('\n', at - 1) + 1
    if (/^[ \t]*$/.test(this.src.slice(lineStart, at)) && lineStart > g.entry.bodyOpen)
      return { start: lineStart, end: lineStart, text: `${indent}${code}\n` }
    return { start: at, end: at, text: index < g.statements.length ? `${code} ` : `\n${indent}${code}\n` }
  }

  /** Before the final return (forward and screen), else at the end: where added nodes go. */
  addIndex(): number {
    const g = this.graph
    if (g.mode !== 'deferred') {
      const out = g.nodes.find(n => n.key === 'out')
      const span = out?.inputs[0]?.span
      if (span) return this.stmtContaining(span[0])
    }
    return g.statements.length
  }

  stmtContaining(offset: number): number {
    return this.graph.statements.findIndex(s => s.span[0] <= offset && offset <= s.span[1])
  }

  /** The removal range of a statement: its whole line(s) when it has them to itself. */
  lineRange(span: Span): Span {
    const src = this.src
    const ls = src.lastIndexOf('\n', span[0] - 1) + 1
    const start = /^[ \t]*$/.test(src.slice(ls, span[0])) ? ls : span[0]
    let nl = src.indexOf('\n', span[1])
    if (nl < 0) nl = src.length
    const rest = src.slice(span[1], nl)
    const end = /^[ \t]*(\/\/.*)?\r?$/.test(rest) && start === ls ? Math.min(nl + 1, src.length) : span[1]
    return [start, end]
  }

  /** The statement a node reads its inputs in (for an Output socket, the assignment it edits). */
  consumerStmt(node: SgNode, input: SgInput): number {
    if (node.kind === 'output') return input.span ? this.stmtContaining(input.span[0]) : this.graph.statements.length
    return node.stmt
  }

  /** The last statement before which `node`'s value is not yet available (-1: always available). */
  defStmt(node: SgNode): number {
    return node.kind === 'param' || node.kind === 'input' ? -1 : node.stmt
  }

  uniqueName(base: string): string {
    const taken = this.graph.taken
    const clean = base.replace(/[^A-Za-z0-9_]/g, '') || 'v'
    const stem = /^[A-Za-z_]/.test(clean) ? clean : `v${clean}`
    for (let i = 1; ; i++) {
      const name = `${stem}${i}`
      if (!taken.has(name) && !RESERVED.has(name)) return name
    }
  }

  baseName(n: SgNode): string {
    if (n.catalogId) return callById(n.catalogId)?.base ?? 'v'
    const op = opDef(n.op)
    if (op) return op.family === 'compare' ? 'cmp' : op.family === 'vector' ? 'vec' : op.form === 'call' ? op.id : 'math'
    switch (n.kind) {
      case 'combine': return 'vec'
      case 'convert': return 'conv'
      case 'swizzle': return 'swz'
      case 'select': return 'sel'
      case 'call': return n.op ?? 'call'
      default: return 'v'
    }
  }

  // --- References ---------------------------------------------------------------------------------------------

  /** The text that reads `output` of `node`, or null when the node has no name yet (an inline value). */
  refText(node: SgNode, output: string): string | null {
    const out = node.outputs.find(o => o.id === output)
    const suffix = out?.suffix ?? ''
    switch (node.kind) {
      case 'param': return `u_${node.op}${suffix}`
      case 'input': return `${node.op}${suffix}`
      case 'code': return output
      default:
        if (node.decl && !node.inline) return `${node.decl.name}${suffix}`
        return null
    }
  }

  /** `ref` (of type `from`) as a value of type `to`, for a socket that wants exactly `to`. */
  convert(ref: string, from: SgType, to: SgType): string {
    if (from === to || from === 'any' || to === 'any') return ref
    const nf = vecSize(from), nt = vecSize(to)
    if (!nf || !nt) return ref
    if (to === 'bool') return `(${ref} != ${from === 'int' ? '0' : '0.0'})`
    if (to === 'int') return nf === 1 ? `int(${ref})` : `int(${ref}.x)`
    if (from === 'bool' || from === 'int') return nt === 1 ? `float(${ref})` : `${to}(float(${ref}))`
    if (nt === 1) return `${ref}.x`
    if (nf === 1) return `${to}(${ref})`
    if (nt < nf) return `${ref}.${'xyzw'.slice(0, nt)}`
    const pad = nt - nf === 1 ? (nt === 4 ? '1.0' : '0.0') : nt === 4 ? '0.0, 1.0' : '0.0'
    return `${to}(${ref}, ${pad})`
  }

  /** What an input falls back to when disconnected. */
  defaultFor(input: SgInput, node: SgNode): string {
    const t = input.type
    if (isSampler(t)) throw new Refusal(`${node.title}'s ${input.label} needs a texture: connect another one instead.`)
    const text = defaultText(t) ?? '0.0'
    return node.kind === 'op' && text.startsWith('-') ? `(${text})` : text
  }

  // --- Steps --------------------------------------------------------------------------------------------------

  /** Give an inline value a name: `T name = <its text>;` before its statement, and the name where it was. */
  hoist(key: string): string {
    const n = this.node(key)
    if (!n.inline) return n.key
    const out = mainOutput(n)
    const t = out ? declType(out.type) : null
    if (!t) throw new Refusal(`The graph can't name ${n.title}'s value (its type isn't known): edit it in the code.`)
    const name = this.uniqueName(this.baseName(n))
    const edits = [
      this.insertAt(n.stmt, `${t} ${name} = ${this.text(n.span)};`),
      { start: n.span[0], end: n.span[1], text: name },
    ]
    this.renames.push({ from: n.key, to: `var:${name}` })
    this.apply(edits)
    return `var:${name}`
  }

  /**
   * Move `node`'s declaration (and the declarations it reads that sit in between) to just before statement
   * `before`. Refused when that would change what any of them reads, or what a statement in between sees.
   */
  moveBefore(key: string, before: number): void {
    const g = this.graph
    const n = this.node(key)
    if (n.stmt < before) return
    const movable = (s: number) => {
      const st = g.statements[s]
      return st.declares.length > 0 && st.writes.every(w => st.declares.includes(w))
    }
    const set = new Set<number>([n.stmt])
    const queue = [n.stmt]
    while (queue.length) {
      const s = queue.pop()!
      for (const r of g.statements[s].reads) {
        let d = -1
        for (let t = s - 1; t >= 0; t--) if (g.statements[t].writes.includes(r)) { d = t; break }
        if (d >= before && !set.has(d)) { set.add(d); queue.push(d) }
      }
    }
    const why = `${n.decl?.name ?? n.title} is computed after the code that would read it, and moving it up would change what it reads.`
    for (const s of set) {
      if (!movable(s)) throw new Refusal(why)
      const st = g.statements[s]
      for (let t = before; t < s; t++) {
        if (set.has(t)) continue
        const other = g.statements[t]
        if (other.writes.some(w => st.reads.includes(w))) throw new Refusal(why)
        if (other.reads.some(r => st.writes.includes(r)) || other.writes.some(w => st.writes.includes(w))) throw new Refusal(why)
      }
    }
    const order = [...set].sort((a, b) => a - b)
    const edits: TextEdit[] = []
    let moved = ''
    for (const s of order) {
      const span = g.statements[s].span
      const range = this.lineRange(span)
      const whole = this.src.slice(range[0], range[1])
      moved += whole.endsWith('\n') ? whole : `${g.entry.indent}${this.text(span)}\n`
      edits.push({ start: range[0], end: range[1], text: '' })
    }
    // A line of its own when the reader starts a line; otherwise (a one-line body) inline before it.
    const at = this.insertAt(before, '')
    edits.push({ start: at.start, end: at.end, text: at.text.endsWith('\n') && !at.text.startsWith('\n') ? moved : `${moved.trim()} ` })
    this.apply(edits)
  }

  /** Before `at` takes a new value, keep the inline node it holds now (Blender keeps a replaced node too). */
  keepInlineSource(nodeKey: string, inputId: string): void {
    const input = this.input(this.node(nodeKey), inputId)
    if (!input.link) return
    const src = this.node(input.link.node)
    if (src.inline && src.key.startsWith(this.node(nodeKey).key + '/')) this.hoist(src.key)
  }

  // --- Operations ---------------------------------------------------------------------------------------------

  setLiteral(nodeKey: string, inputId: string, value: number | boolean | number[]): void {
    const n = this.node(nodeKey)
    const input = this.input(n, inputId)
    if (input.link) throw new Refusal(`${input.label} is connected: disconnect it to type a value.`)
    if (input.readonly) throw new Refusal(`${input.label} is set in the code: edit it there.`)
    const t = input.literal?.type ?? input.type
    let text = formatLiteral(t, value)
    if (n.kind === 'op' && text.startsWith('-')) text = `(${text})`
    if (input.span) { this.apply([{ start: input.span[0], end: input.span[1], text }]); return }
    if (n.kind === 'output') { this.apply([this.insertAt(this.graph.statements.length, this.assignField(input.id, text))]); return }
    throw new Refusal(`${input.label} has no place in the code to hold a value.`)
  }

  assignField(field: string, value: string): string {
    const sv = this.surfaceVar()
    return `${sv}.${field} = ${value};`
  }

  surfaceVar(): string {
    const m = /surface\s*\(\s*inout\s+Surface\s+([A-Za-z_]\w*)/.exec(this.src)
    return m?.[1] ?? 's'
  }

  /** Whether `target` feeds (directly or not) into `source`: connecting source → target would close a loop. */
  feeds(target: string, source: string): boolean {
    const seen = new Set<string>()
    const stack = [source]
    while (stack.length) {
      const k = stack.pop()!
      if (k === target) return true
      if (seen.has(k)) continue
      seen.add(k)
      for (const e of this.graph.edges) if (e.to.node === k) stack.push(e.from.node)
    }
    return false
  }

  connect(from: { node: string; output: string }, to: { node: string; input: string }): void {
    let toNode = this.node(to.node)
    let input = this.input(toNode, to.input)
    if (input.readonly || toNode.kind === 'code' || toNode.kind === 'expr')
      throw new Refusal(`${toNode.title}'s ${input.label} is read in the code: change it there.`)
    let fromNode = this.node(from.node)
    const out = fromNode.outputs.find(o => o.id === from.output)
    if (!out) throw new Error(`no output ${from.node}.${from.output}`)
    if (input.link && input.link.node === fromNode.key && input.link.output === out.id) return
    if (fromNode.key === toNode.key || this.feeds(toNode.key, fromNode.key))
      throw new Refusal('That connection would make a loop.')
    if (isSampler(input.type) !== isSampler(out.type) && input.type !== 'any' && out.type !== 'any')
      throw new Refusal(isSampler(input.type) ? `${input.label} takes a texture.` : `A texture can only go into a texture input.`)

    this.keepInlineSource(to.node, to.input)
    if (this.refText(this.node(from.node), from.output) === null) this.hoist(from.node)

    fromNode = this.node(from.node)
    toNode = this.node(to.node)
    input = this.input(toNode, to.input)
    const consumer = this.consumerStmt(toNode, input)
    if (this.defStmt(fromNode) >= consumer && consumer >= 0) {
      if (fromNode.kind === 'code') throw new Refusal(`${fromNode.title} runs after ${toNode.title}: reorder them in the code.`)
      this.moveBefore(from.node, consumer)
      fromNode = this.node(from.node)
      toNode = this.node(to.node)
      input = this.input(toNode, to.input)
    }

    const ref = this.refText(fromNode, from.output)!
    // A name reassigned between its definition and the reader would hand the reader a later value.
    const base = ref.split('.')[0]
    const readAt = this.consumerStmt(toNode, input)
    const def = this.defStmt(fromNode)
    if (def >= 0) for (let s = def + 1; s < readAt && s < this.graph.statements.length; s++)
      if (this.graph.statements[s].writes.includes(base))
        throw new Refusal(`${base} is reassigned before ${toNode.title} reads it, so this value can't reach it.`)

    const outType = fromNode.outputs.find(o => o.id === from.output)?.type ?? 'any'
    let text = input.fixed ? this.convert(ref, outType, input.type) : ref
    if (toNode.kind === 'op' && /[^\w.]/.test(text) && !/^[\w.]+\(.*\)$/.test(text)) text = `(${text})`
    if (input.span) this.apply([{ start: input.span[0], end: input.span[1], text }])
    else if (toNode.kind === 'output') this.apply([this.insertAt(this.graph.statements.length, this.assignField(input.id, text))])
    else throw new Refusal(`${input.label} has no place in the code to connect to.`)
  }

  disconnect(to: { node: string; input: string }): void {
    let n = this.node(to.node)
    let input = this.input(n, to.input)
    if (!input.link) return
    if (input.readonly) throw new Refusal(`${n.title}'s ${input.label} is read in the code: change it there.`)
    this.keepInlineSource(to.node, to.input)
    n = this.node(to.node)
    input = this.input(n, to.input)
    if (!input.span) return
    if (n.kind === 'output' && this.graph.mode === 'deferred') {
      const s = this.stmtContaining(input.span[0])
      const range = this.lineRange(this.graph.statements[s].span)
      this.apply([{ start: range[0], end: range[1], text: '' }])
      return
    }
    const text = n.kind === 'output' ? 'vec4(0.0, 0.0, 0.0, 1.0)' : this.defaultFor(input, n)
    this.apply([{ start: input.span[0], end: input.span[1], text }])
  }

  add(entry: AddEntry): string {
    switch (entry.kind) {
      case 'input': {
        if (!this.ctx.pinned.includes(entry.symbol)) this.ctx = { ...this.ctx, pinned: [...this.ctx.pinned, entry.symbol] }
        this.reparse()
        return `in:${entry.symbol}`
      }
      case 'param': {
        const stem = entry.color ? 'color' : entry.type === 'sampler2D' ? 'texture' : entry.type === 'samplerCube' ? 'cubemap' : 'value'
        const name = this.uniqueUniform(stem)
        const value = entry.type === 'float' ? 0 : entry.type === 'vec2' ? [0, 0]
          : entry.type === 'vec3' ? (entry.color ? [1, 1, 1] : [0, 0, 0]) : entry.type === 'vec4' ? [0, 0, 0, 1] : null
        this.ctx = { ...this.ctx, uniforms: [...this.ctx.uniforms, { name, type: entry.type, value }] }
        this.reparse()
        return `param:${name}`
      }
      case 'code': {
        const g = this.graph
        const before = new Set(g.nodes.map(n => n.key))
        const ind = g.entry.indent
        this.apply([this.insertAt(this.addIndex(), `{\n${ind}${ind}// Code: anything GLSL allows here.\n${ind}}`)])
        return this.graph.nodes.find(n => n.kind === 'code' && !before.has(n.key))?.key ?? ''
      }
      default: break
    }
    const helperEdits: TextEdit[] = []
    let decl: { type: string; base: string; expr: string }
    switch (entry.kind) {
      case 'value': decl = { type: 'float', base: 'value', expr: '0.0' }; break
      case 'op': {
        const op = opDef(entry.op)!
        const args = op.inputs.map(i => i.def)
        const t = op.out === 'gen' ? (op.family === 'vector' ? 'vec3' : 'float') : op.out
        decl = { type: t, base: this.baseName({ op: op.id } as SgNode), expr: emitOp(op, args) }
        break
      }
      case 'call': {
        const cd = callById(entry.call)!
        const args = cd.inputs.map(i => i.def)
        if (cd.fn.startsWith('texture')) args[0] = `u_${this.ensureSampler()}`
        if (cd.helper && !this.graph.helpers.has(cd.helper)) helperEdits.push(this.helperInsert(cd.helper))
        const main = cd.outputs.find(o => !o.suffix)!
        decl = { type: main.type, base: cd.base, expr: `${cd.fn}(${args.join(', ')})` }
        break
      }
      case 'combine': {
        const n = vecSize(entry.type)
        decl = { type: entry.type, base: 'vec', expr: `${entry.type}(${Array.from({ length: n }, () => '0.0').join(', ')})` }
        break
      }
      case 'swizzle': decl = { type: 'float', base: 'swz', expr: 'vec3(0.0).x' }; break
      case 'select': decl = { type: 'float', base: 'sel', expr: 'true ? 1.0 : 0.0' }; break
    }
    const name = this.uniqueName(decl.base)
    this.apply([...helperEdits, this.insertAt(this.addIndex(), `${decl.type} ${name} = ${decl.expr};`)])
    return `var:${name}`
  }

  helperInsert(helper: string): TextEdit {
    const at = this.graph.entry.span[0]
    const lineStart = this.src.lastIndexOf('\n', at - 1) + 1
    return { start: lineStart, end: lineStart, text: `${HELPERS[helper]}\n\n` }
  }

  uniqueUniform(stem: string): string {
    const names = new Set(this.ctx.uniforms.map(u => u.name))
    for (let i = 1; ; i++) {
      const n = `${stem}${i}`
      if (!names.has(n) && !this.graph.taken.has(`u_${n}`)) return n
    }
  }

  /** The texture a new Image Texture node samples: the first texture parameter, made when there is none. */
  ensureSampler(): string {
    const existing = this.ctx.uniforms.find(u => u.type === 'sampler2D')
    if (existing) return existing.name
    const name = this.uniqueUniform('texture')
    this.ctx = { ...this.ctx, uniforms: [...this.ctx.uniforms, { name, type: 'sampler2D', value: null }] }
    return name
  }

  delete(keys: string[]): void {
    let doomed = new Set(keys.filter(k => k !== 'out'))
    // 1. An inline value inside a doomed node survives (named) unless it is doomed itself.
    for (;;) {
      const live = new Set([...doomed].map(k => this.track(k)))
      const orphan = this.graph.nodes.find(n => n.inline && !live.has(n.key) && live.has(parentKey(n.key)))
      if (!orphan) break
      this.hoist(orphan.key)
    }
    doomed = new Set([...doomed].map(k => this.track(k)))

    // 2. Every reader outside the doomed set falls back to a default; every doomed node's own text goes.
    const edits: TextEdit[] = []
    let uniforms = this.ctx.uniforms
    let pinned = this.ctx.pinned
    const removeStmt = (span: Span) => { const r = this.lineRange(span); edits.push({ start: r[0], end: r[1], text: '' }) }
    for (const key of doomed) {
      const n = this.graph.nodes.find(x => x.key === key)
      if (!n) continue
      for (const e of this.graph.edges) {
        if (e.from.node !== key || doomed.has(e.to.node)) continue
        if (n.inline && e.to.node === parentKey(key)) continue
        const reader = this.graph.nodes.find(x => x.key === e.to.node)!
        const input = this.input(reader, e.to.input)
        if (input.readonly) throw new Refusal(`${n.decl?.name ?? n.title} is read by ${reader.title} code: edit the code first.`)
        if (!input.span) continue
        if (reader.kind === 'output' && this.graph.mode === 'deferred') removeStmt(this.graph.statements[this.stmtContaining(input.span[0])].span)
        else edits.push({ start: input.span[0], end: input.span[1], text: reader.kind === 'output' ? 'vec4(0.0, 0.0, 0.0, 1.0)' : this.defaultFor(input, reader) })
      }
      if (n.kind === 'param') uniforms = uniforms.filter(u => u.name !== n.op)
      else if (n.kind === 'input') pinned = pinned.filter(p => p !== n.op)
      else if (n.kind === 'code') removeStmt(n.span)
      else if (n.decl && !n.inline) removeStmt(n.decl.stmt)
      else if (n.inline && !doomed.has(parentKey(key))) {
        const parent = this.graph.nodes.find(x => x.key === parentKey(key))!
        const input = parent.inputs.find(i => i.link?.node === key)
        if (parent.kind === 'output' && this.graph.mode === 'deferred' && input?.span)
          removeStmt(this.graph.statements[this.stmtContaining(input.span[0])].span)
        else edits.push({ start: n.span[0], end: n.span[1], text: input ? (parent.kind === 'output' ? 'vec4(0.0, 0.0, 0.0, 1.0)' : this.defaultFor(input, parent)) : '0.0' })
      }
    }
    this.ctx = { ...this.ctx, uniforms, pinned }
    this.apply(dedupe(edits))
  }

  setOp(key: string, opId: string): void {
    const n = this.node(key)
    const cur = opDef(n.op)
    const next = opDef(opId)
    if (!cur || !next) throw new Refusal(`${n.title} has no operation to change.`)
    if (cur.id === next.id) return
    // Inputs the new operation doesn't have: keep what was wired into them (named), like Blender keeps nodes.
    for (const input of n.inputs.slice(next.inputs.length)) {
      if (!input.link) continue
      const src = this.node(input.link.node)
      if (src.inline && src.key.startsWith(n.key + '/')) this.hoist(src.key)
    }
    const node = this.node(key)
    const texts = next.inputs.map((def, i) => {
      const input = node.inputs[i]
      if (!input?.span) return def.def
      let t = this.text(input.span)
      if (next.form !== 'call') {
        const child = input.link ? this.graph.nodes.find(x => x.key === input.link!.node) : undefined
        const childOp = child?.inline ? opDef(child.op) : undefined
        const needs = (child?.kind === 'select')
          || (childOp?.form === 'binary' && (next.form === 'unary' || (childOp.prec ?? 0) < (next.prec ?? 0)
              || ((childOp.prec ?? 0) === (next.prec ?? 0) && i === 1)))
          || (input.literal && t.startsWith('-'))
        if (needs && !/^\(.*\)$/.test(t)) t = `(${t})`
      }
      return t
    })
    let text = emitOp(next, texts)
    if (node.inOperator && next.form !== 'call') text = `(${text})`
    this.apply([{ start: node.span[0], end: node.span[1], text }])
  }

  setSwizzle(key: string, selection: string): void {
    const n = this.node(key)
    if (n.kind !== 'swizzle' || !n.opSpan) throw new Refusal(`${n.title} isn't a swizzle.`)
    if (!SWIZZLE_RE.test(selection)) throw new Refusal(`"${selection}" isn't a swizzle: use up to four of xyzw, rgba or stpq.`)
    this.apply([{ start: n.opSpan[0], end: n.opSpan[1], text: selection }])
  }

  rename(key: string, name: string): void {
    const n = this.node(key)
    if (!NAME_RE.test(name) || RESERVED.has(name) || name.startsWith('gl_'))
      throw new Refusal(`"${name}" isn't a name GLSL allows.`)
    if (n.kind === 'param') {
      const old = n.op!
      if (old === name) return
      if (this.ctx.uniforms.some(u => u.name === name) || this.graph.taken.has(`u_${name}`))
        throw new Refusal(`There already is a u_${name}.`)
      this.ctx = { ...this.ctx, uniforms: this.ctx.uniforms.map(u => (u.name === old ? { ...u, name } : u)) }
      this.uniformRenames.push({ from: old, to: name })
      this.renames.push({ from: `param:${old}`, to: `param:${name}` })
      this.apply(identifierEdits(this.src, `u_${old}`, `u_${name}`, 0, this.src.length))
      return
    }
    if (!n.decl || n.inline) throw new Refusal(`${n.title} has no name to change.`)
    const old = n.decl.name
    if (old === name) return
    if (name.startsWith('u_') || this.graph.taken.has(name)) throw new Refusal(`"${name}" is already used in this shader.`)
    for (const node of this.graph.nodes) {
      const m = /^var:([^@/]+)(@\d+)?/.exec(node.key)
      if (m && m[1] === old) this.renames.push({ from: `var:${old}${m[2] ?? ''}`, to: `var:${name}${m[2] ?? ''}` })
    }
    this.apply(identifierEdits(this.src, old, name, n.decl.stmt[0], this.graph.entry.bodyClose))
  }

  promote(key: string, inputId: string, wanted?: string): void {
    const n = this.node(key)
    const input = this.input(n, inputId)
    if (!input.literal || !input.span) throw new Refusal(`${input.label} has no value to turn into a parameter.`)
    const lit = input.literal
    const t = lit.type
    if (t !== 'float' && t !== 'int' && t !== 'bool' && t !== 'vec2' && t !== 'vec3' && t !== 'vec4')
      throw new Refusal(`A ${t} can't be a parameter.`)
    const stem = (wanted ?? input.label).replace(/[^A-Za-z0-9_]/g, '').replace(/^[^A-Za-z_]+/, '') || 'value'
    const name = wanted && !this.ctx.uniforms.some(u => u.name === wanted) && !this.graph.taken.has(`u_${wanted}`)
      ? wanted : this.uniqueUniform(stem.charAt(0).toLowerCase() + stem.slice(1))
    const size = vecSize(t)
    const value = Array.isArray(lit.value)
      ? (lit.value.length === 1 ? Array.from({ length: size }, () => (lit.value as number[])[0]) : lit.value)
      : lit.value
    this.ctx = { ...this.ctx, uniforms: [...this.ctx.uniforms, { name, type: t, value }] }
    this.apply([{ start: input.span[0], end: input.span[1], text: `u_${name}` }])
  }
}

function parentKey(key: string): string { return key.slice(0, key.lastIndexOf('/')) }

function dedupe(edits: TextEdit[]): TextEdit[] {
  const seen = new Set<string>()
  return edits.filter(e => { const k = `${e.start}:${e.end}:${e.text}`; if (seen.has(k)) return false; seen.add(k); return true })
}

/** Text of an operator or function applied to argument texts. */
export function emitOp(op: OpDef, args: string[]): string {
  if (op.form === 'binary') return `${args[0]} ${op.id} ${args[1]}`
  if (op.form === 'unary') return `${op.id === 'neg' ? '-' : '!'}${args[0]}`
  return `${op.id}(${args.join(', ')})`
}

/** Replace every identifier token `from` with `to` in [start, end), skipping comments and field selections. */
function identifierEdits(src: string, from: string, to: string, start: number, end: number): TextEdit[] {
  const edits: TextEdit[] = []
  const re = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|[A-Za-z_][A-Za-z0-9_]*/g
  re.lastIndex = start
  for (let m = re.exec(src); m && m.index < end; m = re.exec(src)) {
    if (m[0] !== from) continue
    let p = m.index - 1
    while (p >= 0 && /\s/.test(src[p])) p--
    if (src[p] === '.') continue
    edits.push({ start: m.index, end: m.index + from.length, text: to })
  }
  return edits
}

/**
 * Run one graph operation against `source`. Nothing changes unless the whole operation succeeds. `graph`, when given,
 * must be extractGraph's result for exactly this source, uniforms and pins.
 */
export function applyGraphOp(source: string, ctx: EditContext, op: GraphOp, graph?: ShaderGraph): EditOutcome {
  try {
    const ed = new Editor(source, { ...ctx, pinned: [...ctx.pinned], uniforms: ctx.uniforms.map(u => ({ ...u })) }, graph)
    let created: string | undefined
    switch (op.type) {
      case 'setLiteral': ed.setLiteral(op.node, op.input, op.value); break
      case 'connect': ed.connect(op.from, op.to); break
      case 'disconnect': ed.disconnect(op.to); break
      case 'add': created = ed.add(op.entry); break
      case 'delete': ed.delete(op.nodes); break
      case 'setOp': ed.setOp(op.node, op.op); break
      case 'setSwizzle': ed.setSwizzle(op.node, op.selection); break
      case 'rename': ed.rename(op.node, op.name); break
      case 'promote': ed.promote(op.node, op.input, op.name); break
    }
    return {
      ok: true, source: ed.src, graph: ed.graph, uniforms: ed.ctx.uniforms, pinned: ed.ctx.pinned, renames: ed.renames,
      ...(created ? { created } : {}), ...(ed.uniformRenames.length ? { uniformRenames: ed.uniformRenames } : {}),
    }
  } catch (e: any) {
    if (e instanceof Refusal) return { ok: false, reason: e.message }
    return { ok: false, reason: `The graph couldn't make that change: ${e?.message ?? e}` }
  }
}
