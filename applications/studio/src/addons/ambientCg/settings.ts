import type { SourceAssetKind } from '../api'
import { DEFAULT_VARIANT, parseVariant } from './variants'

// The ambientCG addon's own settings in the project (Project Settings ▸ addons.settings.ambientcg): which variant a
// download of each kind starts on (the last one picked in the browser's detail pane). Whatever is stored is read
// through parseAmbientCgSettings, which keeps only values it understands.

export interface AmbientCgSettings {
  variant: Record<SourceAssetKind, string>
}

export const DEFAULT_AMBIENTCG_SETTINGS: AmbientCgSettings = { variant: { ...DEFAULT_VARIANT } }

export function parseAmbientCgSettings(raw: unknown): AmbientCgSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as { variant?: Record<string, unknown> }
  const stored = r.variant && typeof r.variant === 'object' ? r.variant : {}
  const pick = (kind: SourceAssetKind): string => {
    const v = stored[kind]
    return typeof v === 'string' && parseVariant(kind, v) ? v : DEFAULT_VARIANT[kind]
  }
  return { variant: { material: pick('material'), hdri: pick('hdri'), model: pick('model') } }
}
