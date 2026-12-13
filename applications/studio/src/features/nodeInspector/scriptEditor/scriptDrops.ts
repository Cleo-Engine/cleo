// What dropping a node or an asset into the script editor writes. Pure text work over the worker's reading of
// the drop point (cleoTsAnalysis.cursorContext), so the suite holds it (tests/scriptDrops.test.ts);
// MonacoScriptEditor applies the edits as one undo step.
//
// A node, dropped inside a method or between the members, becomes a typed field filled before onStart with the
// path from the node the script runs on (the anchor, scriptAnchors.ts), `@node('../Gate/Lamp') lamp: LightNode`
// (the parent too: `@node('..')`), and in a method `this.lamp` at the drop point. A node no path reaches wherever
// the script runs (pathFrom: the script runs on no node of the tree, or on a node of a template copy and the node
// is outside that copy) is found by name instead, `@find('Lamp')`. The script's own node is `this`. Code goes
// at the drop point when the point takes an expression, else on a line of its own (placeExpression): a drop at
// the end of a `// TODO` writes no code into the comment.
//
// An asset becomes what a script does with one: a script is imported, a template spawned, a scene loaded;
// anything else is its name as a string, which is how scripts name assets.
import { relativeNodePath, type Node } from 'cleo'
import type { CursorContext } from '@cleo/app-kit/code/cleoTsAnalysis'
import { importEdit, importedNames, type ImportNeeds, type TextEdit } from '@cleo/app-kit/code/scriptImports'
import { BASE_CLASS, type ScriptBaseType } from '../../../utils/scripts'
import { templateInstanceRootOf } from '../../../utils/templates'

export interface DropPlan {
  /** Against the source as it was: non-overlapping, any order. */
  edits: TextEdit[]
  /** Where the caret goes, as an offset into the source AFTER the edits. */
  caret?: number
  /** The undo step's name. */
  label: string
}

/** A script class a dropped node runs: its type is the script's, imported from its module. */
export interface NodeScriptType {
  className: string
  /** The import specifier, `@/Doors/Door`. */
  specifier: string
}

/** A string literal, single-quoted. */
export function quote(text: string): string {
  return `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
}

/** The engine class a node is, as scripts import it: `LightNode` for a light. */
export function nodeClassName(node: Node): string {
  return BASE_CLASS[node.nodeType as ScriptBaseType] ?? 'Node'
}

/** A field name for a node called `name`: camelCase, a valid identifier, none of `taken`. */
export function fieldNameFor(name: string, taken: Iterable<string>): string {
  const words = name.replace(/[^A-Za-z0-9_$]+/g, ' ').trim().split(/\s+/).filter(Boolean)
  let base = words.map((w, i) => (i === 0 ? w[0].toLowerCase() + w.slice(1) : w[0].toUpperCase() + w.slice(1))).join('') || 'node'
  if (/^[0-9]/.test(base)) base = `_${base}`
  const used = new Set(taken)
  if (!used.has(base) && !RESERVED.has(base)) return base
  for (let i = 2; ; i++) if (!used.has(`${base}${i}`)) return `${base}${i}`
}

const RESERVED = new Set(['this', 'super', 'class', 'new', 'delete', 'default', 'function', 'var', 'let', 'const', 'in', 'of', 'if', 'for', 'while', 'do', 'return', 'switch', 'case', 'break', 'continue', 'try', 'catch', 'finally', 'throw', 'typeof', 'instanceof', 'void', 'with', 'yield', 'import', 'export', 'extends', 'enum', 'true', 'false', 'null'])

/**
 * The path from `anchor` to `target`, when it holds wherever the script runs. A node of a template copy (or of the
 * template itself, in its tab) runs the template's script, and the template's other placements sit elsewhere: from
 * there only a node of the same copy has a path. Null otherwise, and when no path joins them (another scene).
 */
export function pathFrom(anchor: Node, target: Node): string | null {
  const copy = templateInstanceRootOf(anchor)
  if (copy) {
    let n: Node | null = target
    while (n && n !== copy) n = n.parent
    if (!n) return null
  }
  return relativeNodePath(anchor, target)
}

/** The edit that puts `text` at `offset`. */
function insert(offset: number, text: string): TextEdit {
  return { start: offset, end: offset, text }
}

/** Code dropped into a method: its edit, and where in the edit's text the caret goes (after the code). */
interface Placed { edit: TextEdit; caretIn: number }

/** Where a `//` comment starts in `line`, outside its strings; -1 if none. */
function commentStart(line: string): number {
  let quote = ''
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (quote) {
      if (c === '\\') i++
      else if (c === quote) quote = ''
    } else if (c === "'" || c === '"' || c === '`') quote = c
    else if (c === '/' && line[i + 1] === '/') return i
  }
  return -1
}

/** After these, code at the point is an expression the statement takes: `x = `, `f(`, `return `. */
const TAKES_EXPRESSION = /(?:[=(\[,!&|+\-*/%?:<>^~]|\b(?:return|await|yield|new|typeof|void|delete|throw|in|of|case))$/

/**
 * Where `text`, dropped at `offset` inside a method, goes. At the point when the point takes it: a blank line,
 * mid-line, after `=`, `(`, `,`, `return`. Otherwise on a line of its own: below the line when dropped past
 * the end of a statement or into a comment (one level in after a `{`), above it when dropped before its code.
 */
function placeExpression(source: string, offset: number, text: string, indentUnit: string): Placed {
  const lineStart = source.lastIndexOf('\n', offset - 1) + 1
  const eol = source.indexOf('\n', offset)
  const lineEnd = eol < 0 ? source.length : eol > 0 && source[eol - 1] === '\r' ? eol - 1 : eol
  const line = source.slice(lineStart, lineEnd)
  const before = source.slice(lineStart, offset)
  const indent = /^[ \t]*/.exec(line)![0]
  const comment = commentStart(line)
  const inComment = comment >= 0 && comment < before.length
  const code = (comment >= 0 ? line.slice(0, comment) : line).trimEnd()

  if (!inComment) {
    // Before the line's code: a line of its own above it.
    if (!before.trim() && line.slice(before.length).trim()) return { edit: insert(offset, `${text}\n${before}`), caretIn: text.length }
    // A blank line, or the middle of the line's code: just there.
    if (!before.trim() || before.length < code.length) return { edit: insert(offset, text), caretIn: text.length }
    const head = before.trimEnd()
    if (TAKES_EXPRESSION.test(head)) {
      const space = /[\w$]$/.test(before) ? ' ' : ''
      return { edit: insert(offset, space + text), caretIn: space.length + text.length }
    }
  }
  // Past a statement's end, or in a comment: the next line, one level in after an opening brace.
  const deeper = code.endsWith('{') ? indentUnit : ''
  const prefix = `\n${indent}${deeper}`
  return { edit: insert(lineEnd, prefix + text), caretIn: prefix.length + text.length }
}

/** Where `offset` of the old source lands after `edits`: those wholly before it shift it (one AT it does not). */
function shifted(edits: readonly TextEdit[], offset: number): number {
  let out = offset
  for (const e of edits) if (e.start < offset && e.end <= offset) out += e.text.length - (e.end - e.start)
  return out
}

/** `edits`, and before them the one edit that adds the imports they need (which ends before the class). */
function withImports(source: string, needs: ImportNeeds, edits: TextEdit[], lines: readonly string[] = []): TextEdit[] {
  const imports = importEdit(source, needs, lines)
  return imports ? [imports, ...edits] : edits
}

/** The default import of a script's class, unless the script imports that name already. */
function scriptImportLines(source: string, script: { className: string; specifier: string; module?: boolean }): string[] {
  if (importedNames(source).has(script.className)) return []
  return [script.module ? `import * as ${script.className} from ${quote(script.specifier)}` : `import ${script.className} from ${quote(script.specifier)}`]
}

/** The field a node of `decorator(arg)` is, if the class declares one already: its name. */
function existingField(source: string, decorator: string, arg: string): string | null {
  const re = new RegExp(`@${decorator}\\(\\s*${quote(arg).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\)\\s*(?:readonly\\s+)?([A-Za-z_$][\\w$]*)`)
  return re.exec(source)?.[1] ?? null
}

export interface NodeDrop {
  source: string
  /** The drop point. */
  offset: number
  ctx: CursorContext
  anchor: Node | null
  target: Node
  /** The target's own script class, when it runs one. */
  targetScript?: NodeScriptType
}

export function planNodeDrop(d: NodeDrop): DropPlan | null {
  const { source, offset, ctx, anchor, target } = d
  if (ctx.where === 'module') {
    // Outside the class there is no `this`: the node's name, which findNode and @find take.
    return { edits: [insert(offset, quote(target.name))], caret: offset + quote(target.name).length, label: 'Drop node name' }
  }
  const unit = ctx.memberIndent || '  '
  if (anchor === target) {
    // The script's own node: `this`, typed already.
    if (ctx.where !== 'method') return null
    const placed = placeExpression(source, offset, 'this', unit)
    return { edits: [placed.edit], caret: placed.edit.start + placed.caretIn, label: 'Drop node reference' }
  }

  // A field: @node with the path from the anchor, @find by name when no path holds.
  const path = anchor ? pathFrom(anchor, target) : null
  const decorator = path ? 'node' : 'find'
  const arg = path ?? target.name
  const type = d.targetScript?.className ?? nodeClassName(target)
  const needs: Record<string, string[]> = { 'cleo/decorators': [decorator] }
  if (!d.targetScript) needs.cleo = [type]
  const lines = d.targetScript ? scriptImportLines(source, d.targetScript) : []

  let name = existingField(source, decorator, arg)
  const edits: TextEdit[] = []
  if (!name) {
    name = fieldNameFor(target.name, ctx.members)
    const at = ctx.fieldInsert ?? offset
    const rest = source.slice(at)
    // An empty class (`{}`): the closing brace goes to a line of its own.
    const closes = /^[ \t]*\}/.test(rest)
    // The class's first member, methods right below: a blank line between them.
    const first = !closes && /\{[ \t]*$/.test(source.slice(0, at)) && !/^\r?\n[ \t]*\r?\n/.test(rest)
    edits.push(insert(at, `\n${ctx.memberIndent}@${decorator}(${quote(arg)}) ${name}: ${type}${closes || first ? '\n' : ''}`))
  }
  const placed = ctx.where === 'method' ? placeExpression(source, offset, `this.${name}`, unit) : null
  if (placed) edits.push(placed.edit)
  const all = withImports(source, needs, edits, lines)
  const caret = placed ? shifted(all, placed.edit.start) + placed.caretIn : undefined
  return { edits: all, caret, label: `Declare ${name}` }
}

export type DroppedAsset =
  | { kind: 'script'; className: string; specifier: string; module: boolean }
  | { kind: 'template'; name: string }
  | { kind: 'scene'; name: string }
  | { kind: 'other'; name: string }

export function planAssetDrop(source: string, offset: number, ctx: CursorContext, asset: DroppedAsset): DropPlan | null {
  const unit = ctx.memberIndent || '  '
  const inMethod = ctx.where === 'method'
  if (asset.kind === 'script') {
    const placed = inMethod ? placeExpression(source, offset, asset.className, unit) : null
    const edits = withImports(source, {}, placed ? [placed.edit] : [], scriptImportLines(source, asset))
    if (!edits.length) return null
    return { edits, caret: placed ? shifted(edits, placed.edit.start) + placed.caretIn : undefined, label: `Import ${asset.className}` }
  }
  const name = quote(asset.name)
  if (inMethod && asset.kind === 'template') {
    const placed = placeExpression(source, offset, `this.scene?.instantiate(${name})`, unit)
    return { edits: [placed.edit], caret: placed.edit.start + placed.caretIn, label: 'Drop template' }
  }
  if (inMethod && asset.kind === 'scene') {
    const placed = placeExpression(source, offset, `Game.loadScene(${name})`, unit)
    const edits = withImports(source, { cleo: ['Game'] }, [placed.edit])
    return { edits, caret: shifted(edits, placed.edit.start) + placed.caretIn, label: 'Drop scene' }
  }
  if (inMethod) {
    const placed = placeExpression(source, offset, name, unit)
    return { edits: [placed.edit], caret: placed.edit.start + placed.caretIn, label: 'Drop asset name' }
  }
  return { edits: [insert(offset, name)], caret: offset + name.length, label: 'Drop asset name' }
}

/** `source` with `edits` applied (for the suite, and to check a plan). */
export function applyEdits(source: string, edits: readonly TextEdit[]): string {
  let out = source
  for (const e of [...edits].sort((a, b) => b.start - a.start || b.end - a.end)) out = out.slice(0, e.start) + e.text + out.slice(e.end)
  return out
}
