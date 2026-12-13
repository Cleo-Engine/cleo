import type { ComponentType } from 'react'
import AssetSourceBrowser from '../../features/assetSources/AssetSourceBrowser'
import DesktopOnlyNotice from '../../features/assetSources/DesktopOnlyNotice'
import { canReachWithoutCors } from '../../features/addons/addonFetch'
import type { AddonManifest, AddonPanelProps } from '../../features/addons/types'
import type { AssetSource } from '../../features/assetSources/types'

/**
 * The dock panel of an asset-source addon: Studio's browser for `source` (search, categories, the details, the drag
 * and the download), with the manifest's mark beside the source's credit and its Experimental label. An addon that
 * needs the desktop app (AddonManifest.network.desktopOnly) shows why instead, in a browser.
 */
export function assetSourcePanel(source: AssetSource, manifest: AddonManifest): ComponentType<AddonPanelProps> {
  function AssetSourcePanel({ active }: AddonPanelProps) {
    if (manifest.network?.desktopOnly && !canReachWithoutCors()) {
      return <DesktopOnlyNotice name={manifest.name} docPage={manifest.docPage} logo={manifest.logo} />
    }
    return <AssetSourceBrowser source={source} active={active} experimental={!!manifest.experimental} logo={manifest.logo} />
  }
  return AssetSourcePanel
}
