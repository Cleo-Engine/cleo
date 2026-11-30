import type { SourceAssetKind } from '../assetSources/types'
import { RESOLUTIONS } from './plan'

// The Poly Haven addon's own settings in the project (Project Settings ▸ addons.settings['poly-haven']): which
// resolution a download of each kind starts on (the last one picked in the browser's detail pane). Whatever is
// stored is read through parsePolyHavenSettings, which keeps only values it understands.

export interface PolyHavenSettings {
  resolution: Record<SourceAssetKind, string>
}

export const DEFAULT_POLY_HAVEN_SETTINGS: PolyHavenSettings = {
  // A model's textures at 1k keep a placed prop light; a material is seen up close and tiled, so 2k; a 2k
  // panorama makes 512-pixel sky faces.
  resolution: { model: '1k', material: '2k', hdri: '2k' },
}

const isResolution = (v: unknown): v is string => typeof v === 'string' && (RESOLUTIONS as readonly string[]).includes(v)

export function parsePolyHavenSettings(raw: unknown): PolyHavenSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as { resolution?: Record<string, unknown> }
  const res = r.resolution && typeof r.resolution === 'object' ? r.resolution : {}
  const d = DEFAULT_POLY_HAVEN_SETTINGS
  return {
    resolution: {
      model: isResolution(res.model) ? res.model : d.resolution.model,
      material: isResolution(res.material) ? res.material : d.resolution.material,
      hdri: isResolution(res.hdri) ? res.hdri : d.resolution.hdri,
    },
  }
}
