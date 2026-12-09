import type { SourceAssetKind, SourceVariant } from '../api'
import type { AcgDownload } from './api'

// An ambientCG asset's downloads as the detail pane's variants. Each is one ZIP, named by ambientCG's attributes:
//   a material  '2K-JPG'     resolution and image format (1K to 8K, JPG or PNG)
//   an HDRI     '2K'         the panorama's width (1K to 16K; Studio stops at 8K, as it does for Poly Haven: a
//                            larger sky only makes the import slower, its faces are capped anyway)
//   a model     'SQ-1K-JPG'  detail (low, standard, high), then its textures' resolution and format

/** The variant a download of each kind starts on, until the project picks another. */
export const DEFAULT_VARIANT: Record<SourceAssetKind, string> = { material: '2K-JPG', hdri: '2K', model: 'SQ-1K-JPG' }

/** The widest HDRI offered, in K. */
export const MAX_HDRI_K = 8

const QUALITIES = ['LQ', 'SQ', 'HQ'] as const
const QUALITY_LABEL: Record<string, string> = { LQ: 'Low detail', SQ: 'Standard detail', HQ: 'High detail' }

interface Parsed {
  readonly id: string
  readonly k: number
  readonly format?: string
  readonly quality?: string
}

/** A variant id of `kind`, read; null when it is not one. */
export function parseVariant(kind: SourceAssetKind, id: string): Parsed | null {
  if (typeof id !== 'string') return null
  let m: RegExpExecArray | null
  if (kind === 'material' && (m = /^(\d+)K-(JPG|PNG)$/.exec(id))) return { id, k: Number(m[1]), format: m[2] }
  if (kind === 'hdri' && (m = /^(\d+)K$/.exec(id))) return { id, k: Number(m[1]) }
  if (kind === 'model' && (m = /^(LQ|SQ|HQ)-(\d+)K-(JPG|PNG)$/.exec(id))) return { id, k: Number(m[2]), format: m[3], quality: m[1] }
  return null
}

const offered = (kind: SourceAssetKind, p: Parsed) => p.k > 0 && (kind !== 'hdri' || p.k <= MAX_HDRI_K)

/** The ZIP downloads of `kind` that Studio offers, by variant id. */
export function downloadsOf(kind: SourceAssetKind, downloads: readonly AcgDownload[] | undefined): Map<string, AcgDownload> {
  const out = new Map<string, AcgDownload>()
  for (const d of downloads ?? []) {
    if (!d || d.extension !== 'zip' || typeof d.url !== 'string' || !d.url.startsWith('https://')) continue
    const p = parseVariant(kind, d.attributes)
    if (p && offered(kind, p) && !out.has(p.id)) out.set(p.id, d)
  }
  return out
}

const order = (a: Parsed, b: Parsed) =>
  QUALITIES.indexOf((a.quality ?? 'SQ') as typeof QUALITIES[number]) - QUALITIES.indexOf((b.quality ?? 'SQ') as typeof QUALITIES[number])
  || a.k - b.k || (a.format === 'JPG' ? 0 : 1) - (b.format === 'JPG' ? 0 : 1)

function labelOf(p: Parsed): string {
  return [p.quality ? QUALITY_LABEL[p.quality] : '', `${p.k}K`, p.format ?? ''].filter(Boolean).join(' · ')
}

/** The detail pane's variants, smallest detail and resolution first, JPG before PNG. */
export function variantsFor(kind: SourceAssetKind, downloads: readonly AcgDownload[] | undefined): SourceVariant[] {
  const found = downloadsOf(kind, downloads)
  return [...found.keys()]
    .map(id => parseVariant(kind, id)!)
    .sort(order)
    .map(p => ({ id: p.id, label: labelOf(p), ...(found.get(p.id)!.size > 0 ? { bytes: found.get(p.id)!.size } : {}) }))
}

/**
 * Of the variants `ids`, `wanted` when it is one, else the nearest: the same detail and format at the closest
 * resolution (the smaller on a tie), then another format, then another detail. Undefined when there are none.
 */
export function pickVariant(kind: SourceAssetKind, ids: readonly string[], wanted: string): string | undefined {
  if (ids.includes(wanted)) return wanted
  const want = parseVariant(kind, wanted) ?? parseVariant(kind, DEFAULT_VARIANT[kind])!
  let best: { id: string; score: number; k: number } | undefined
  for (const id of ids) {
    const p = parseVariant(kind, id)
    if (!p) continue
    const score = Math.abs(Math.log2(p.k / want.k)) + (p.format !== want.format ? 10 : 0) + (p.quality !== want.quality ? 20 : 0)
    if (!best || score < best.score || (score === best.score && p.k < best.k)) best = { id, score, k: p.k }
  }
  return best?.id
}
