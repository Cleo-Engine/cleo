import { parseSurface, surfaceSampleIds } from 'cleo'
import type { SurfaceData } from 'cleo'
import { cryptoRandomId } from './ids'

/**
 * A sound surface as Studio keeps it: one `.surface` asset each — what a footstep on it and a hit against it sound
 * like (engine: src/audio/surfaces.ts). Nothing embeds a copy: colliders, a landscape material's surfaces and water name
 * one by id, and the application resolves it through the library a published application ships as
 * `config.audio.surfaces`.
 */
export type SurfaceAsset = SurfaceData

/** The drag payload a surface carries from the Assets panel onto a picker. */
export const SURFACE_DRAG_MIME = 'text/cleo-surface'

/** A new, silent surface. */
export function buildSurfaceAsset(name = 'Surface', id?: string): SurfaceAsset {
  return parseSurface({ id: id ?? cryptoRandomId(), name })!
}

/** A stored surface read back through the engine's tolerant parser (null: not one). */
export function readSurfaceAsset(raw: unknown): SurfaceAsset | null {
  return parseSurface(raw)
}

/** Every sample a list of surfaces plays: what publishing ships with them. */
export function surfacesSampleIds(list: readonly SurfaceAsset[]): string[] {
  const out = new Set<string>()
  for (const s of list) for (const id of surfaceSampleIds(s)) out.add(id)
  return [...out]
}
