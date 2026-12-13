import type { ComponentType } from 'react'
import type { AddonManifest } from './types'

// An addon's mark (AddonManifest.logo: the service it is built on, as its owner publishes it, from the addon's own
// folder) where Studio names the addon: Project ▸ Addons, the new-project list, its dock tabs, its browser's credit.

/** An addon's logo in a box of `className`'s size (`w-3.5 h-3.5` beside a tab title), or nothing when it has none. */
export function AddonLogo({ addon, className = 'w-3.5 h-3.5' }: { addon: AddonManifest | undefined; className?: string }) {
  return <LogoBox logo={addon?.logo} className={className} />
}

/** A logo component in a box of `className`'s size, or nothing. */
export function LogoBox({ logo: Logo, className = 'w-3.5 h-3.5' }: { logo?: ComponentType<{ className?: string }>; className?: string }) {
  if (!Logo) return null
  return <span className={`${className} shrink-0 inline-flex items-center justify-center`}><Logo /></span>
}
