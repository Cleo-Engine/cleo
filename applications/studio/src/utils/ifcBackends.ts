// The IFC readers Studio has, and how it chooses between them: web-ifc first (small, and what every import has
// used), IFClite (utils/ifc/liteReader.ts) when web-ifc cannot read a file, or makes no geometry for a fifth of its
// elements. Whichever reads the file, the report says so and why. Both give the same result, in the same frame, so
// a model read by either lines up with one read by the other.
//
// A published application reads IFC at runtime with web-ifc alone (player/remote/remoteIfc.ts): IFClite's WebAssembly
// is 11 MB, too much to ship with every application for a fallback; an element file is what an application should be
// given anyway.

import type { ImportIssue } from 'cleo/elements/importReport'
import { readIfc, type IfcReader, type IfcReadOptions, type IfcReadResult } from './ifcRead'
import type { ReaderSlot } from './ifcReaders'
import { ifcFileBytes, isZip } from './ifc/ifcZip'

type Progress = (fraction: number, stage: string) => void

export interface IfcBackend {
  /** Its name in reports (`web-ifc`, `IFClite`). */
  id: string
  read(bytes: Uint8Array, onProgress: Progress, options: IfcReadOptions): Promise<IfcReadResult>
}

/** web-ifc, from a reader slot that starts it anew after a file it failed on. */
export function webIfcBackend(slot: ReaderSlot<IfcReader>): IfcBackend {
  return { id: 'web-ifc', read: (bytes, onProgress, options) => slot.run(api => readIfc(api, bytes, onProgress, options)) }
}

/** IFClite, loaded on the first file it reads. */
export const ifcLiteBackend: IfcBackend = {
  id: 'IFClite',
  read: async (bytes, onProgress, options) => (await import('./ifc/liteReader')).readIfcLite(bytes, onProgress, options),
}

/** A read that made no geometry for this share of its elements (and at least FALLBACK_MIN_FAILED) tries the next reader. */
export const FALLBACK_FAILED_SHARE = 0.2
export const FALLBACK_MIN_FAILED = 3

/** Why a result is poor enough to try another reader, or null. */
export function fallbackReason(r: IfcReadResult): string | null {
  if (r.report.issues.some(i => i.code === 'nothing-drawn')) return 'it made no geometry'
  const failed = r.report.issues.find(i => i.code === 'geometry-failed')?.count ?? 0
  if (failed >= FALLBACK_MIN_FAILED && failed / Math.max(1, r.report.elements) >= FALLBACK_FAILED_SHARE) {
    return `it made no geometry for ${failed.toLocaleString('en-US')} of ${r.report.elements.toLocaleString('en-US')} elements`
  }
  return null
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

/**
 * Reads an IFC file (or an .ifczip's) with the first reader of `backends` that reads it well: the next is tried when
 * one throws or {@link fallbackReason} finds its result poor, and the better of the two kept. Throws the first
 * reader's error when none reads it.
 */
export async function readIfcWithFallback(bytes: Uint8Array, onProgress: Progress, backends: readonly IfcBackend[],
                                          options: IfcReadOptions = {}): Promise<IfcReadResult> {
  const notes: string[] = [...(options.notes ?? [])]
  if (isZip(bytes)) onProgress(0.01, 'Unpacking the archive')
  const ifc = await ifcFileBytes(bytes, note => notes.push(note))
  let best: IfcReadResult | null = null
  let firstError: unknown = null
  let why = ''
  for (let i = 0; i < backends.length; i++) {
    const backend = backends[i]
    let result: IfcReadResult
    try {
      result = await backend.read(ifc, onProgress, { ...options, notes })
    } catch (error) {
      firstError ??= error
      why = `${backend.id} could not read it (${message(error)})`
      if (i + 1 < backends.length) onProgress(0.02, `${backend.id} could not read the file; trying ${backends[i + 1].id}`)
      continue
    }
    if (best && failedShare(result) >= failedShare(best)) {
      best = withNote(best, { code: 'fallback-reader', level: 'info', message: `${backend.id} was tried too, and did no better.`, count: 1, examples: [] })
      break
    }
    if (best || why) result = withNote(result, { code: 'fallback-reader', level: 'warning', message: `Read by ${backend.id}: ${why}.`, count: 1, examples: [] })
    best = result
    const reason = fallbackReason(result)
    if (!reason || i + 1 === backends.length) break
    why = `${backend.id} ${reason.replace(/^it /, '')}`
    onProgress(0.02, `${backend.id}: ${reason}; trying ${backends[i + 1].id}`)
  }
  if (best) return best
  throw firstError ?? new Error('No IFC reader is available')
}

function failedShare(r: IfcReadResult): number {
  if (r.report.issues.some(i => i.code === 'nothing-drawn')) return 1
  return (r.report.issues.find(i => i.code === 'geometry-failed')?.count ?? 0) / Math.max(1, r.report.elements)
}

function withNote(r: IfcReadResult, issue: ImportIssue): IfcReadResult {
  const order = { error: 0, warning: 1, info: 2 }
  const issues = [...r.report.issues.filter(i => i.code !== issue.code), issue].sort((a, b) => order[a.level] - order[b.level])
  return { ...r, report: { ...r.report, issues } }
}
