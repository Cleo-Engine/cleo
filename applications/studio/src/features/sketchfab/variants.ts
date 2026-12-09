import type { SourceVariant } from '../assetSources/types'
import type { SfArchive } from './api'

// The downloads of a Sketchfab model to choose from. Sketchfab hands over a model's glTF with the textures it was
// uploaded with, often 4K or 8K each; a variant is the size Studio caps those textures at once the download is in
// (assetSources/textureCap.ts), or `original` to keep them as they came. Only caps below the model's largest
// texture are offered: capping a 2K model at 4K would change nothing.

export const CAPS = ['4k', '2k', '1k'] as const
export type TextureCap = (typeof CAPS)[number]

const SIDE: Record<TextureCap, number> = { '4k': 4096, '2k': 2048, '1k': 1024 }

/** The longest side `variant` caps textures at, or undefined for the original (or a variant Studio does not know). */
export function capSide(variant: string): number | undefined {
  return (SIDE as Record<string, number | undefined>)[variant]
}

const sideLabel = (px: number) => (px >= 1024 && px % 1024 === 0 ? `${px / 1024}K` : `${px} px`)

/**
 * The variants of a model whose glTF download is `archive` (from a search; absent when the model was not seen in
 * one). The original first, then each smaller cap. Without a search's facts, every cap is offered.
 */
export function variantsFor(archive: SfArchive | undefined): SourceVariant[] {
  const largest = archive?.textureMaxResolution ?? undefined
  const original: SourceVariant = {
    id: 'original',
    label: largest ? `Original textures (${sideLabel(largest)})` : 'Original textures',
    ...(archive?.size ? { bytes: archive.size } : {}),
  }
  // A model with no textures (largest 0) has nothing to cap.
  if (largest === 0) return [original]
  const caps = CAPS.filter(c => largest === undefined || SIDE[c] < largest)
    .map(c => ({ id: c, label: `Textures at most ${sideLabel(SIDE[c])}` }))
  return [original, ...caps]
}

/**
 * The variant a download starts on: `wanted` if offered, else the original. A cap is only missing from the list
 * when the model's textures are within it already, so the original is what that cap would have made.
 */
export function pickVariant(variants: readonly SourceVariant[], wanted: string): string {
  return variants.some(v => v.id === wanted) ? wanted : 'original'
}

/** The note a capped download keeps in its provenance, for a credit line. */
export function capNote(variant: string, scaled: number): string | undefined {
  const side = capSide(variant)
  return side && scaled > 0 ? `Textures reduced to at most ${sideLabel(side)} by Cleo Studio` : undefined
}