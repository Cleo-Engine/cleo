import { DesktopIcon, cn } from '@cleo/app-kit/ui'
import type { AddonManifest } from './types'

/**
 * The mark of an addon that works in the desktop app only (AddonNetwork.desktopOnly): a monitor, with why in its
 * tooltip. Nothing for any other addon.
 */
export default function DesktopOnlyTag({ addon, className }: { addon: AddonManifest; className?: string }) {
  if (!addon.network?.desktopOnly) return null
  return (
    <span className={cn('inline-flex w-3 h-3 shrink-0 text-muted', className)}
      title={`Desktop app only: ${addon.name}'s servers do not answer web pages, so it works in the Cleo desktop app.`}>
      <DesktopIcon />
    </span>
  )
}
