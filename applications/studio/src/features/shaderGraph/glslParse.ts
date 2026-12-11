// The GLSL parser behind the Shader Graph (@shaderfrog/glsl-parser, ISC). It is ~480 KB of generated parser, so
// it is imported on demand, the first time a Shader Graph panel shows a custom material, like naga is.
import type { Span } from './types'

type ParseFn = (src: string, options?: Record<string, unknown>) => any

let parseFn: ParseFn | null = null
let loading: Promise<void> | null = null

/** Load the parser once. Resolves immediately when it is already in. */
export function ensureGlslParser(): Promise<void> {
  if (parseFn) return Promise.resolve()
  loading ??= import('@shaderfrog/glsl-parser').then(m => { parseFn = m.parse as ParseFn })
  return loading
}

export function glslParserReady(): boolean { return parseFn !== null }

export interface GlslSyntaxProblem { message: string; line?: number; column?: number }

/**
 * Parse a custom material's source. The prelude is not part of it, so prelude names (fragTexCoord, u_time,
 * getNormal…) are undeclared here: `quiet` keeps the parser from logging each one.
 */
export function parseGlsl(src: string): { ok: true; ast: any } | { ok: false; problem: GlslSyntaxProblem } {
  if (!parseFn) throw new Error('parseGlsl before ensureGlslParser()')
  try {
    return { ok: true, ast: parseFn(src, { quiet: true, includeLocation: true, stage: 'fragment' }) }
  } catch (e: any) {
    const start = e?.location?.start
    // Peggy's message names every token it expected, which runs to a paragraph: the first sentence is the point.
    const message = String(e?.message ?? e).split('\n')[0]
    return { ok: false, problem: { message, line: start?.line, column: start?.column } }
  }
}

/**
 * Which characters are whitespace or comment. A node's location runs to the end of its trailing whitespace (the
 * grammar hangs whitespace off the token before it), so spans are trimmed with this before they are spliced.
 */
export function triviaMask(src: string): Uint8Array {
  const mask = new Uint8Array(src.length)
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') mask[i++] = 1
    } else if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2)
      const stop = end < 0 ? src.length : end + 2
      while (i < stop) mask[i++] = 1
    } else if (c === ' ' || c === '\t' || c === '\n' || c === '\r') {
      mask[i++] = 1
    } else {
      i++
    }
  }
  return mask
}

/**
 * Raw [start, end) of a node. Some nodes carry no location of their own (the grammar folds binary expressions
 * together after parsing), so those take the union of their children's.
 */
function bounds(node: any): [number, number] | null {
  if (!node || typeof node !== 'object') return null
  const loc = node.location
  if (loc && !Array.isArray(node)) return [loc.start.offset, loc.end.offset]
  let s = Infinity
  let e = -Infinity
  for (const [k, v] of Object.entries(node)) {
    if (k === 'location' || !v || typeof v !== 'object') continue
    const b = bounds(v)
    if (b) { s = Math.min(s, b[0]); e = Math.max(e, b[1]) }
  }
  return s <= e ? [s, e] : null
}

/** A node's span with surrounding trivia removed. */
export function spanOf(node: any, mask: Uint8Array): Span {
  const b = bounds(node)
  if (!b) throw new Error(`AST node ${node?.type} has no location`)
  let [s, e] = b
  while (s < e && mask[s]) s++
  while (e > s && mask[e - 1]) e--
  return [s, e]
}

/** 1-based line of an offset. */
export function lineOf(src: string, offset: number): number {
  let line = 1
  for (let i = 0; i < offset && i < src.length; i++) if (src.charCodeAt(i) === 10) line++
  return line
}
