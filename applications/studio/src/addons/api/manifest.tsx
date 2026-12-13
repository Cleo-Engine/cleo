import type { ComponentType } from 'react'
import type { AddonManifest } from '../../features/addons/types'

// The light half of the addon API: what an addon's `manifest.ts` needs. Studio reads every manifest at startup (the
// dock keeps the tab places of addons that are off), so this imports nothing heavy; the module the manifest's
// `load` imports is where the rest of the API (./index) is used.

export type { AddonCategory, AddonManifest, AddonNetwork, AddonPanelSpec } from '../../features/addons/types'

/** An addon id: lowercase words and dashes, as `poly-haven`. It names the addon in Project Settings and its tabs. */
export const ADDON_ID = /^[a-z0-9][a-z0-9-]{0,39}$/

/**
 * An addon's manifest, checked. Every folder of src/addons exports one as the default of its `manifest.ts`, which
 * is how Studio finds it (src/addons/index.ts).
 */
export function defineAddon(manifest: AddonManifest): AddonManifest {
  if (!ADDON_ID.test(manifest.id)) throw new Error(`Addon id "${manifest.id}" must be lowercase words and dashes`)
  const ids = new Set<string>()
  for (const panel of manifest.panels ?? []) {
    if (ids.has(panel.id)) throw new Error(`Addon "${manifest.id}" declares panel "${panel.id}" twice`)
    ids.add(panel.id)
  }
  for (const host of manifest.network?.hosts ?? []) {
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host)) throw new Error(`Addon "${manifest.id}" declares an odd host "${host}"`)
  }
  return manifest
}

/**
 * A logo from an image file (an SVG or PNG in the addon's folder, imported for its URL): an <img>, not inline SVG,
 * so the file stays its owner's own, never restyled by Studio's CSS.
 */
export function imageLogo(src: string): ComponentType<{ className?: string }> {
  const Logo = ({ className }: { className?: string }) =>
    <img src={src} alt='' aria-hidden draggable={false} className={className ?? 'w-full h-full object-contain'} />
  return Logo
}
