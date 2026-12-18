// An open IFC model's lines as the reader reads them: one that cannot be parsed is counted in the import report
// rather than dropped without a word, and its attributes come back as plain values. Pure apart from the reader.

import type { ImportIssues } from 'cleo/elements/importReport'
import type { IfcReader } from '../ifcRead'

/** A STEP value as web-ifc hands it (`{ value, type }`) unwrapped; anything else as it is. */
export const valueOf = (v: any): any => (v && typeof v === 'object' && !Array.isArray(v) && 'value' in v ? v.value : v)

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

  constructor(readonly api: IfcReader, readonly model: number, readonly issues: ImportIssues) {}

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
