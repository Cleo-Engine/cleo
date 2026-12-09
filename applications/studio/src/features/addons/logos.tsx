import type { AddonManifest } from './types'
import polyHavenLogo from './logos/poly-haven.svg'
import sketchfabLogo from './logos/sketchfab.svg'

// The marks of the services Studio's addons are built on, each exactly as its owner publishes it (fetched from their
// own pages, unaltered: see ATTRIBUTIONS.md §7), shown only beside that service's own name. An <img>, not inline
// SVG, so the file stays the vendor's: its colours and shapes are never restyled by Studio's CSS.
//
// - Poly Haven: the Colored Icon of the Logo Kit linked from https://polyhaven.com/logo.
// - Sketchfab: sketchfab-logo.svg from the press kit at https://sketchfab.com/press.

type LogoProps = { className?: string }

const imageLogo = (src: string) => {
  const Logo = ({ className }: LogoProps) =>
    <img src={src} alt='' aria-hidden draggable={false} className={className ?? 'w-full h-full object-contain'} />
  return Logo
}

export const PolyHavenLogo = imageLogo(polyHavenLogo)
export const SketchfabLogo = imageLogo(sketchfabLogo)

/** An addon's logo in a box of `className`'s size (`w-3.5 h-3.5` beside a tab title), or nothing when it has none. */
export function AddonLogo({ addon, className = 'w-3.5 h-3.5' }: { addon: AddonManifest | undefined; className?: string }) {
  const Logo = addon?.logo
  if (!Logo) return null
  return <span className={`${className} shrink-0 inline-flex items-center justify-center`}><Logo /></span>
}
