// A GLSL ES 3.0 parser for the Shader Graph: tokenizer, statements, and an expression parser by precedence climbing.
// Hand-written because the graph re-reads the code on every keystroke and every graph edit: a generated PEG parser
// (@shaderfrog/glsl-parser) took ~50 s on an 800-line screen shader, where this takes milliseconds. Its node shapes
// follow that parser's AST (what extract.ts reads), every node carrying `location` offsets. It does not check types
// or scopes: the GLSL compiler does that.

export interface Loc { start: { offset: number }; end: { offset: number } }

export class GlslParseError extends Error {
  constructor(message: string, public location: { start: { offset: number; line: number; column: number } }) {
    super(message)
  }
}

interface Token { kind: 'id' | 'num' | 'op' | 'pp' | 'eof'; text: string; start: number; end: number }

const OPS = [
  '<<=', '>>=', '++', '--', '<<', '>>', '<=', '>=', '==', '!=', '&&', '||', '^^', '+=', '-=', '*=', '/=', '%=', '&=', '^=', '|=',
  '+', '-', '*', '/', '%', '<', '>', '=', '!', '~', '&', '|', '^', '?', ':', ';', ',', '.', '(', ')', '[', ']', '{', '}',
]

const TYPE_KEYWORDS = new Set([
  'void', 'bool', 'int', 'uint', 'float', 'double',
  'vec2', 'vec3', 'vec4', 'bvec2', 'bvec3', 'bvec4', 'ivec2', 'ivec3', 'ivec4', 'uvec2', 'uvec3', 'uvec4',
  'dvec2', 'dvec3', 'dvec4',
  'mat2', 'mat3', 'mat4', 'mat2x2', 'mat2x3', 'mat2x4', 'mat3x2', 'mat3x3', 'mat3x4', 'mat4x2', 'mat4x3', 'mat4x4',
  'sampler2D', 'sampler3D', 'samplerCube', 'sampler2DShadow', 'samplerCubeShadow', 'sampler2DArray', 'sampler2DArrayShadow',
  'isampler2D', 'isampler3D', 'isamplerCube', 'isampler2DArray', 'usampler2D', 'usampler3D', 'usamplerCube', 'usampler2DArray',
])

const QUALIFIERS = new Set([
  'const', 'uniform', 'in', 'out', 'inout', 'centroid', 'flat', 'smooth', 'invariant', 'attribute', 'varying',
  'highp', 'mediump', 'lowp', 'layout', 'precise', 'buffer', 'shared', 'coherent', 'volatile', 'restrict', 'readonly', 'writeonly',
])

const ASSIGN_OPS = new Set(['=', '+=', '-=', '*=', '/=', '%=', '<<=', '>>=', '&=', '^=', '|='])

/** Binary operators by precedence, loosest first (comma and assignment are handled above these). */
const BINARY_LEVELS: string[][] = [
  ['||'], ['^^'], ['&&'], ['|'], ['^'], ['&'], ['==', '!='], ['<', '>', '<=', '>='], ['<<', '>>'], ['+', '-'], ['*', '/', '%'],
]

function tokenize(src: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  let lineStart = true
  const n = src.length
  while (i < n) {
    const c = src[i]
    if (c === '\n') { i++; lineStart = true; continue }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === '\v') { i++; continue }
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue }
    if (c === '/' && src[i + 1] === '*') {
      const e = src.indexOf('*/', i + 2)
      i = e < 0 ? n : e + 2
      continue
    }
    if (c === '#' && lineStart) {
      const start = i
      // To the end of the line, a backslash continuing it.
      while (i < n && !(src[i] === '\n' && src[i - 1] !== '\\')) i++
      let end = i
      while (end > start && /\s/.test(src[end - 1])) end--
      tokens.push({ kind: 'pp', text: src.slice(start, end), start, end })
      continue
    }
    lineStart = false
    if (/[A-Za-z_]/.test(c)) {
      const start = i
      while (i < n && /[A-Za-z0-9_]/.test(src[i])) i++
      tokens.push({ kind: 'id', text: src.slice(start, i), start, end: i })
      continue
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      const start = i
      if (c === '0' && (src[i + 1] === 'x' || src[i + 1] === 'X')) {
        i += 2
        while (i < n && /[0-9a-fA-F]/.test(src[i])) i++
      } else {
        while (i < n && /[0-9]/.test(src[i])) i++
        if (src[i] === '.') { i++; while (i < n && /[0-9]/.test(src[i])) i++ }
        if (src[i] === 'e' || src[i] === 'E') {
          let j = i + 1
          if (src[j] === '+' || src[j] === '-') j++
          if (/[0-9]/.test(src[j] ?? '')) { i = j; while (i < n && /[0-9]/.test(src[i])) i++ }
        }
      }
      if (/[uUfF]/.test(src[i] ?? '') && !/[A-Za-z0-9_]/.test(src[i + 1] ?? '')) i++
      tokens.push({ kind: 'num', text: src.slice(start, i), start, end: i })
      continue
    }
    const op = OPS.find(o => src.startsWith(o, i))
    if (!op) throw errorAt(src, i, `Unexpected character "${c}"`)
    tokens.push({ kind: 'op', text: op, start: i, end: i + op.length })
    i += op.length
  }
  tokens.push({ kind: 'eof', text: '', start: n, end: n })
  return tokens
}

function errorAt(src: string, offset: number, message: string): GlslParseError {
  let line = 1, col = 1
  for (let i = 0; i < offset && i < src.length; i++) {
    if (src.charCodeAt(i) === 10) { line++; col = 1 } else col++
  }
  return new GlslParseError(message, { start: { offset, line, column: col } })
}

const loc = (start: number, end: number): Loc => ({ start: { offset: start }, end: { offset: end } })

class Parser {
  private tokens: Token[]
  private p = 0
  /** Struct names met so far: `Name x;` is a declaration. */
  private structs = new Set<string>()

  constructor(private src: string) { this.tokens = tokenize(src) }

  // --- Tokens -------------------------------------------------------------------------------------------------

  peek(o = 0): Token { return this.tokens[Math.min(this.p + o, this.tokens.length - 1)] }
  next(): Token { return this.tokens[this.p++] ?? this.tokens[this.tokens.length - 1] }
  is(text: string, o = 0): boolean { const t = this.peek(o); return (t.kind === 'op' || t.kind === 'id') && t.text === text }
  prevEnd(): number { return this.tokens[this.p - 1]?.end ?? 0 }

  expect(text: string): Token {
    const t = this.peek()
    if (!this.is(text)) throw this.fail(`Expected "${text}" but found ${t.kind === 'eof' ? 'the end of the code' : `"${t.text}"`}`)
    return this.next()
  }

  fail(message: string): GlslParseError { return errorAt(this.src, this.peek().start, message) }

  lit(t: Token): any { return { type: 'literal', literal: t.text, location: loc(t.start, t.end) } }

  // --- Types --------------------------------------------------------------------------------------------------

  isTypeName(t: Token): boolean { return t.kind === 'id' && (TYPE_KEYWORDS.has(t.text) || this.structs.has(t.text)) }

  /** Does a declaration start here (rather than an expression)? */
  startsDeclaration(): boolean {
    const t = this.peek()
    if (t.kind !== 'id') return false
    if (QUALIFIERS.has(t.text) || t.text === 'struct' || t.text === 'precision') return true
    if (TYPE_KEYWORDS.has(t.text)) return !this.is('(', 1)
    // `Name x`, or `Name[2] x`: a type the file declares or the prelude does (ClusteredLight, Surface…).
    const after = this.peek(1)
    if (after.kind === 'id') return true
    if (this.is('[', 1)) {
      let depth = 0
      for (let k = 1; ; k++) {
        const u = this.peek(k)
        if (u.kind === 'eof') return false
        if (u.text === '[') depth++
        else if (u.text === ']' && --depth === 0) return this.peek(k + 1).kind === 'id'
      }
    }
    return false
  }

  qualifiers(): any[] {
    const out: any[] = []
    for (;;) {
      const t = this.peek()
      if (t.kind !== 'id' || !QUALIFIERS.has(t.text)) return out
      this.next()
      if (t.text === 'layout') {
        const lp = this.expect('(')
        let depth = 1
        while (depth > 0) {
          const u = this.next()
          if (u.kind === 'eof') throw this.fail('Unclosed layout(')
          if (u.text === '(') depth++
          else if (u.text === ')') depth--
        }
        out.push({ type: 'layout_qualifier', location: loc(t.start, this.prevEnd()), lp: this.lit(lp) })
      } else out.push({ type: 'keyword', token: t.text, location: loc(t.start, t.end) })
    }
  }

  arraySpecifiers(): any[] {
    const out: any[] = []
    while (this.is('[')) {
      const lb = this.next()
      const expression = this.is(']') ? null : this.expression()
      const rb = this.expect(']')
      out.push({ type: 'array_specifier', lb: this.lit(lb), expression, rb: this.lit(rb), location: loc(lb.start, rb.end) })
    }
    return out
  }

  /** `[qualifiers] type [array]`, the type a struct definition when it is one. */
  fullySpecifiedType(): any {
    const start = this.peek().start
    const qualifiers = this.qualifiers()
    let specifier: any
    const t = this.peek()
    if (t.kind === 'id' && t.text === 'struct') {
      specifier = this.structDefinition()
    } else if (t.kind === 'id') {
      this.next()
      specifier = TYPE_KEYWORDS.has(t.text)
        ? { type: 'keyword', token: t.text, location: loc(t.start, t.end) }
        : { type: 'type_name', identifier: t.text, location: loc(t.start, t.end) }
    } else throw this.fail(`Expected a type but found "${t.text}"`)
    const quantifier = this.arraySpecifiers()
    const typeSpecifier = { type: 'type_specifier', specifier, quantifier: quantifier.length ? quantifier : null, location: loc(t.start, this.prevEnd()) }
    return { type: 'fully_specified_type', qualifiers: qualifiers.length ? qualifiers : null, specifier: typeSpecifier, location: loc(start, this.prevEnd()) }
  }

  structDefinition(): any {
    const kw = this.next()
    const name = this.peek().kind === 'id' ? this.next() : null
    if (name) this.structs.add(name.text)
    const lb = this.expect('{')
    const members: any[] = []
    while (!this.is('}')) {
      if (this.peek().kind === 'eof') throw this.fail('Unclosed struct')
      const s = this.p
      const type = this.fullySpecifiedType()
      const names: any[] = []
      do {
        const id = this.next()
        if (id.kind !== 'id') throw errorAt(this.src, id.start, `Expected a member name but found "${id.text}"`)
        names.push({ type: 'quantified_identifier', identifier: { type: 'identifier', identifier: id.text, location: loc(id.start, id.end) }, quantifier: this.arraySpecifiers() })
      } while (this.is(',') && this.next())
      this.expect(';')
      members.push({ type: 'struct_declaration', declaration: { type: 'struct_declarator', specified_type: type, declarations: names }, location: loc(this.tokens[s].start, this.prevEnd()) })
    }
    const rb = this.expect('}')
    return {
      type: 'struct', struct: { type: 'keyword', token: 'struct' }, typeName: name ? { type: 'type_name', identifier: name.text, location: loc(name.start, name.end) } : null,
      lb: this.lit(lb), declarations: members, rb: this.lit(rb), location: loc(kw.start, rb.end),
    }
  }

  /** After the type: `a = 1.0, b[2]` up to (not including) the `;`. */
  declaratorList(type: any, start: number): any {
    const declarations: any[] = []
    while (this.peek().kind === 'id') {
      const id = this.next()
      const quantifier = this.arraySpecifiers()
      let equal: any, initializer: any
      if (this.is('=')) {
        equal = this.lit(this.next())
        initializer = this.assignment()
      }
      declarations.push({
        type: 'declaration', identifier: { type: 'identifier', identifier: id.text, location: loc(id.start, id.end) },
        quantifier: quantifier.length ? quantifier : null, ...(equal ? { equal, initializer } : {}), location: loc(id.start, this.prevEnd()),
      })
      if (!this.is(',')) break
      this.next()
    }
    return { type: 'declarator_list', specified_type: type, declarations, location: loc(start, this.prevEnd()) }
  }

  // --- The file -----------------------------------------------------------------------------------------------

  program(): any {
    const program: any[] = []
    while (this.peek().kind !== 'eof') program.push(this.external())
    return { type: 'program', program, scopes: [] }
  }

  external(): any {
    const t = this.peek()
    if (t.kind === 'pp') { this.next(); return { type: 'preprocessor', line: t.text, location: loc(t.start, t.end) } }
    if (this.is(';')) { const s = this.next(); return { type: 'expression_statement', expression: null, location: loc(s.start, s.end) } }
    if (this.is('precision')) return this.precision()
    const start = t.start
    const type = this.fullySpecifiedType()
    // A function: `type name(`.
    if (this.peek().kind === 'id' && this.is('(', 1)) {
      const name = this.next()
      const lp = this.expect('(')
      const parameters: any[] = []
      while (!this.is(')')) {
        const ps = this.peek().start
        const qualifier = this.qualifiers()
        const ptype = this.fullySpecifiedType()
        let identifier: any = null
        if (this.peek().kind === 'id') {
          const id = this.next()
          identifier = { type: 'identifier', identifier: id.text, location: loc(id.start, id.end) }
        }
        const quantifier = this.arraySpecifiers()
        parameters.push({ type: 'parameter_declaration', qualifier, specifier: ptype.specifier, identifier, quantifier, location: loc(ps, this.prevEnd()) })
        if (!this.is(',')) break
        this.next()
      }
      const rp = this.expect(')')
      const header = { type: 'function_header', returnType: type, name: { type: 'identifier', identifier: name.text, location: loc(name.start, name.end) }, lp: this.lit(lp) }
      const prototype = { type: 'function_prototype', header, parameters, rp: this.lit(rp), location: loc(start, rp.end) }
      if (this.is(';')) { const s = this.next(); return { type: 'declaration_statement', declaration: prototype, semi: this.lit(s), location: loc(start, s.end) } }
      const body = this.compound()
      return { type: 'function', prototype, body, location: loc(start, body.location.end.offset) }
    }
    const declaration = this.declaratorList(type, start)
    const semi = this.expect(';')
    return { type: 'declaration_statement', declaration, semi: this.lit(semi), location: loc(start, semi.end) }
  }

  precision(): any {
    const kw = this.next()
    const q = this.next()
    const ty = this.next()
    const semi = this.expect(';')
    return {
      type: 'declaration_statement',
      declaration: { type: 'precision', qualifier: { type: 'keyword', token: q.text }, specifier: { type: 'type_specifier', specifier: { type: 'keyword', token: ty.text } } },
      semi: this.lit(semi), location: loc(kw.start, semi.end),
    }
  }

  // --- Statements ---------------------------------------------------------------------------------------------

  compound(): any {
    const lb = this.expect('{')
    const statements: any[] = []
    while (!this.is('}')) {
      if (this.peek().kind === 'eof') throw this.fail('Expected "}" but found the end of the code')
      statements.push(this.statement())
    }
    const rb = this.expect('}')
    return { type: 'compound_statement', lb: this.lit(lb), statements, rb: this.lit(rb), location: loc(lb.start, rb.end) }
  }

  statement(): any {
    const t = this.peek()
    const start = t.start
    if (t.kind === 'pp') { this.next(); return { type: 'preprocessor', line: t.text, location: loc(t.start, t.end) } }
    if (this.is('{')) return this.compound()
    if (this.is(';')) { const s = this.next(); return { type: 'expression_statement', expression: null, location: loc(s.start, s.end) } }
    if (t.kind === 'id') {
      switch (t.text) {
        case 'if': {
          this.next()
          const lp = this.expect('(')
          const condition = this.expression()
          const rp = this.expect(')')
          const body = this.statement()
          const elseParts: any[] = []
          if (this.is('else')) {
            const e = this.next()
            elseParts.push({ type: 'keyword', token: 'else', location: loc(e.start, e.end) }, this.statement())
          }
          return { type: 'if_statement', if: { type: 'keyword', token: 'if' }, lp: this.lit(lp), condition, rp: this.lit(rp), body, else: elseParts, location: loc(start, this.prevEnd()) }
        }
        case 'for': {
          this.next()
          const lp = this.expect('(')
          const initStart = this.peek().start
          const init = this.is(';') ? null : this.startsDeclaration() ? this.declaratorList(this.fullySpecifiedType(), initStart) : this.expression()
          this.expect(';')
          const condition = this.is(';') ? null : this.expression()
          this.expect(';')
          const operation = this.is(')') ? null : this.expression()
          const rp = this.expect(')')
          const body = this.statement()
          return { type: 'for_statement', for: { type: 'keyword', token: 'for' }, lp: this.lit(lp), init, condition, operation, rp: this.lit(rp), body, location: loc(start, this.prevEnd()) }
        }
        case 'while': {
          this.next()
          const lp = this.expect('(')
          const condition = this.expression()
          const rp = this.expect(')')
          const body = this.statement()
          return { type: 'while_statement', while: { type: 'keyword', token: 'while' }, lp: this.lit(lp), condition, rp: this.lit(rp), body, location: loc(start, this.prevEnd()) }
        }
        case 'do': {
          this.next()
          const body = this.statement()
          this.expect('while')
          this.expect('(')
          const expression = this.expression()
          this.expect(')')
          const semi = this.expect(';')
          return { type: 'do_statement', body, expression, location: loc(start, semi.end) }
        }
        case 'switch': {
          this.next()
          this.expect('(')
          const expression = this.expression()
          this.expect(')')
          this.expect('{')
          const cases: any[] = []
          while (!this.is('}')) {
            if (this.peek().kind === 'eof') throw this.fail('Unclosed switch')
            if (this.is('case')) {
              const c = this.next()
              const test = this.expression()
              this.expect(':')
              cases.push({ type: 'switch_case', test, statements: [], location: loc(c.start, this.prevEnd()) })
            } else if (this.is('default')) {
              const c = this.next()
              this.expect(':')
              cases.push({ type: 'default_case', statements: [], location: loc(c.start, this.prevEnd()) })
            } else {
              const s = this.statement()
              const last = cases[cases.length - 1]
              if (last) last.statements.push(s)
              else cases.push(s)
            }
          }
          const rb = this.expect('}')
          return { type: 'switch_statement', expression, cases, location: loc(start, rb.end) }
        }
        case 'return': {
          this.next()
          const expression = this.is(';') ? null : this.expression()
          const semi = this.expect(';')
          return { type: 'return_statement', return: { type: 'keyword', token: 'return' }, expression, semi: this.lit(semi), location: loc(start, semi.end) }
        }
        case 'break': case 'continue': case 'discard': {
          this.next()
          const semi = this.expect(';')
          return { type: `${t.text}_statement`, semi: this.lit(semi), location: loc(start, semi.end) }
        }
        case 'precision': return this.precision()
      }
    }
    if (this.startsDeclaration()) {
      const type = this.fullySpecifiedType()
      // A bare struct definition: `struct S { … };`
      const declaration = this.declaratorList(type, start)
      const semi = this.expect(';')
      return { type: 'declaration_statement', declaration, semi: this.lit(semi), location: loc(start, semi.end) }
    }
    const expression = this.expression()
    const semi = this.expect(';')
    return { type: 'expression_statement', expression, semi: this.lit(semi), location: loc(start, semi.end) }
  }

  // --- Expressions --------------------------------------------------------------------------------------------

  expression(): any {
    let left = this.assignment()
    while (this.is(',')) {
      const op = this.next()
      const right = this.assignment()
      left = { type: 'binary', operator: this.lit(op), left, right, location: loc(left.location.start.offset, right.location.end.offset) }
    }
    return left
  }

  assignment(): any {
    const left = this.ternary()
    const t = this.peek()
    if (t.kind === 'op' && ASSIGN_OPS.has(t.text)) {
      this.next()
      const right = this.assignment()
      return { type: 'assignment', left, operator: this.lit(t), right, location: loc(left.location.start.offset, right.location.end.offset) }
    }
    return left
  }

  ternary(): any {
    const cond = this.binary(0)
    if (!this.is('?')) return cond
    const q = this.next()
    const left = this.expression()
    const colon = this.expect(':')
    const right = this.assignment()
    return { type: 'ternary', expression: cond, question: this.lit(q), left, colon: this.lit(colon), right, location: loc(cond.location.start.offset, right.location.end.offset) }
  }

  binary(level: number): any {
    if (level >= BINARY_LEVELS.length) return this.unary()
    let left = this.binary(level + 1)
    for (;;) {
      const t = this.peek()
      if (t.kind !== 'op' || !BINARY_LEVELS[level].includes(t.text)) return left
      this.next()
      const right = this.binary(level + 1)
      left = { type: 'binary', operator: this.lit(t), left, right, location: loc(left.location.start.offset, right.location.end.offset) }
    }
  }

  unary(): any {
    const t = this.peek()
    if (t.kind === 'op' && (t.text === '+' || t.text === '-' || t.text === '!' || t.text === '~' || t.text === '++' || t.text === '--')) {
      this.next()
      const expression = this.unary()
      return { type: 'unary', operator: this.lit(t), expression, location: loc(t.start, expression.location.end.offset) }
    }
    return this.postfix(this.primary())
  }

  postfix(expr: any): any {
    for (;;) {
      const start = expr.location.start.offset
      if (this.is('.')) {
        const dot = this.next()
        const id = this.next()
        if (id.kind !== 'id') throw errorAt(this.src, id.start, `Expected a field name but found "${id.text}"`)
        const selection = { type: 'identifier', identifier: id.text, location: loc(id.start, id.end) }
        expr = { type: 'postfix', expression: expr, postfix: { type: 'field_selection', dot: this.lit(dot), selection, location: loc(dot.start, id.end) }, location: loc(start, id.end) }
      } else if (this.is('[')) {
        const lb = this.next()
        const index = this.expression()
        const rb = this.expect(']')
        expr = { type: 'postfix', expression: expr, postfix: { type: 'quantifier', lb: this.lit(lb), expression: index, rb: this.lit(rb), location: loc(lb.start, rb.end) }, location: loc(start, rb.end) }
      } else if (this.is('++') || this.is('--')) {
        const op = this.next()
        expr = { type: 'postfix', expression: expr, postfix: this.lit(op), location: loc(start, op.end) }
      } else if (this.is('(')) {
        // A call on something that is not a name: a method (`a.length()`).
        expr = this.callArgs(expr, start)
      } else return expr
    }
  }

  callArgs(identifier: any, start: number): any {
    const lp = this.expect('(')
    const args: any[] = []
    while (!this.is(')')) {
      args.push(this.assignment())
      if (!this.is(',')) break
      args.push(this.lit(this.next()))
    }
    const rp = this.expect(')')
    return { type: 'function_call', identifier, lp: this.lit(lp), args, rp: this.lit(rp), location: loc(start, rp.end) }
  }

  primary(): any {
    const t = this.peek()
    if (t.kind === 'num') {
      this.next()
      const float = /[.eEfF]/.test(t.text) && !/^0[xX]/.test(t.text)
      const type = float ? 'float_constant' : /[uU]$/.test(t.text) ? 'uint_constant' : 'int_constant'
      return { type, token: t.text, location: loc(t.start, t.end) }
    }
    if (this.is('(')) {
      const lp = this.next()
      const expression = this.expression()
      const rp = this.expect(')')
      return { type: 'group', lp: this.lit(lp), expression, rp: this.lit(rp), location: loc(lp.start, rp.end) }
    }
    if (t.kind === 'id') {
      this.next()
      if (t.text === 'true' || t.text === 'false') return { type: 'bool_constant', token: t.text, location: loc(t.start, t.end) }
      // A constructor (`vec3(…)`, `float[3](…)`) or a call.
      if (TYPE_KEYWORDS.has(t.text)) {
        const quantifier = this.arraySpecifiers()
        const ident = { type: 'type_specifier', specifier: { type: 'keyword', token: t.text, location: loc(t.start, t.end) }, quantifier: quantifier.length ? quantifier : null, location: loc(t.start, this.prevEnd()) }
        if (!this.is('(')) throw this.fail(`Expected "(" after ${t.text}`)
        return this.callArgs(ident, t.start)
      }
      const ident = { type: 'identifier', identifier: t.text, location: loc(t.start, t.end) }
      if (this.is('(')) return this.callArgs(ident, t.start)
      return ident
    }
    throw this.fail(t.kind === 'eof' ? 'Unexpected end of the code' : `Unexpected "${t.text}"`)
  }
}

/** Parse a GLSL fragment source. Throws GlslParseError (with the offending line) when it does not parse. */
export function parseGlslProgram(src: string): any {
  return new Parser(src).program()
}
