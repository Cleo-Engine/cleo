import { CAPS } from './variants'

// The Sketchfab addon's own settings in the project (Project Settings ▸ addons.settings['sketchfab']): the size a
// download's textures start capped at (the last one picked in the browser's detail pane). The account is NOT here:
// a project travels, and the API token stays on the computer it was entered on (assetSources/sourceAccounts.ts).

export interface SketchfabSettings {
  /** 'original', or a cap ('2k'). */
  textures: string
}

/** 2K textures: a prop seen up close still reads, and an 8K upload costs a sixteenth of its memory. */
export const DEFAULT_SKETCHFAB_SETTINGS: SketchfabSettings = { textures: '2k' }

const isVariant = (v: unknown): v is string => v === 'original' || (CAPS as readonly unknown[]).includes(v)

export function parseSketchfabSettings(raw: unknown): SketchfabSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as { textures?: unknown }
  return { textures: isVariant(r.textures) ? r.textures : DEFAULT_SKETCHFAB_SETTINGS.textures }
}
