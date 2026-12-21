// An open IFC model's lines as the reader reads them: one that cannot be parsed is counted in the import report
// rather than dropped without a word, and its attributes come back as plain values. Pure apart from the reader.

import type { ImportIssues } from 'cleo/elements/importReport'
import type { IfcReader } from '../ifcRead'

/**
 * A STEP value as web-ifc hands it, unwrapped: `{ value, type }` (a reference, text, an enumeration, and a measure,
 * `IFCLENGTHMEASURE(2.5)`, whose `value` is a getter over its `_representationValue`); anything else as it is.
 */
export const valueOf = (v: any): any => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return v
  if ('value' in v) return v.value
  if ('_representationValue' in v) return v._representationValue
  return v
}

/** The measure or type a typed value was written as (`IFCLENGTHMEASURE`), '' for none. */
export const measureOf = (v: any): string => (v && typeof v === 'object' && typeof v.name === 'string' ? v.name : '')

/** A value as text ('' for none). */
export const text = (v: any): string => {
  const x = valueOf(v)
  return typeof x === 'string' ? x : x === undefined || x === null ? '' : String(x)
}

/** The ids a reference or a list of references points at. */
export const refs = (v: any): number[] => {
  const list = Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]
  return list.map(valueOf).filter((x: unknown): x is number => typeof x === 'number')
}

export class IfcLines {
  private readonly typeCodes = new Map<string, number>()

  /** `bytes` is the file the model was opened from: read again only for what the reader cannot parse. */
  constructor(readonly api: IfcReader, readonly model: number, readonly issues: ImportIssues, private readonly bytes?: Uint8Array) {}

  /**
   * Lines' arguments as the file writes them, split at the top level (`'2O2Fr$t4X7Zf8NOew3FLOH'`, `$`, `(#5,#6)`), for
   * what the reader drops: IFC4 lets a relation name a list of property sets where the reader expects one. One pass
   * over the file's text for every line asked for; a line not found is left out.
   */
  rawArguments(ids: Iterable<number>): Map<number, string[]> {
    const out = new Map<number, string[]>()
    const wanted = new Set(ids)
    if (!this.bytes || !wanted.size) return out
    let text: string
    try {
      text = new TextDecoder('latin1').decode(this.bytes)
    } catch {
      return out
    }
    const line = /#(\d+)\s*=\s*[A-Za-z0-9_]+\s*\(/g
    for (let m = line.exec(text); m && out.size < wanted.size; m = line.exec(text)) {
      const id = Number(m[1])
      if (!wanted.has(id)) continue
      const args: string[] = []
      let depth = 0, quoted = false, start = m.index + m[0].length
      for (let i = start; i < text.length; i++) {
        const c = text[i]
        if (quoted) { if (c === "'") { if (text[i + 1] === "'") i++; else quoted = false } continue }
        if (c === "'") quoted = true
        else if (c === '(') depth++
        else if (c === ')') {
          if (depth === 0) { args.push(text.slice(start, i).trim()); out.set(id, args); line.lastIndex = i; break }
          depth--
        } else if (c === ',' && depth === 0) { args.push(text.slice(start, i).trim()); start = i + 1 }
      }
    }
    return out
  }

  /** Line `id`, or null when it is missing or cannot be parsed (counted as an unreadable line). */
  get(id: number): any | null {
    try {
      const line = this.api.GetLine(this.model, id)
      return line && typeof line === 'object' ? line : null
    } catch {
      this.issues.note('unreadable-line', 'warning', 'Lines the reader could not parse were skipped.', id)
      return null
    }
  }

  /** The entity of line `id` (`IfcWall`), '' when unknown. */
  typeOf(id: number): string {
    try {
      const code = this.api.GetLineType(this.model, id)
      return code ? this.api.GetNameFromTypeCode(code) : ''
    } catch {
      return ''
    }
  }

  /** The entity name of a line already read. */
  typeName(line: any): string {
    return line && typeof line.type === 'number' ? this.api.GetNameFromTypeCode(line.type) : ''
  }

  /** Every line of entity `name` (`IFCELEMENT`), and of its subtypes unless `inherited` is false. */
  ids(name: string, inherited = true): number[] {
    let code = this.typeCodes.get(name)
    if (code === undefined) {
      try { code = this.api.GetTypeCodeFromName(name.toUpperCase()) } catch { code = 0 }
      this.typeCodes.set(name, code)
    }
    if (!code) return []
    try {
      const v = this.api.GetLineIDsWithType(this.model, code, inherited)
      const out: number[] = []
      for (let i = 0; i < v.size(); i++) out.push(v.get(i))
      return out
    } catch {
      return []
    }
  }
}
