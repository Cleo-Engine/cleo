import type { AddonModule, AddonPanelProps } from '../addons/types'
import AssetSourceBrowser from '../assetSources/AssetSourceBrowser'
import { createPolyHavenSource } from './source'

// The Poly Haven addon (Project ▸ Addons ▸ Studio, experimental): Poly Haven's CC0 models, materials and HDRI skies
// as an asset source (features/assetSources), browsed in a "Poly Haven" dock tab. Turned on, it registers the source
// (which the viewport's and the Assets explorer's drops download through) and fills its tab with the browser.

const addon: AddonModule = {
  activate: context => {
    const source = createPolyHavenSource(context)
    const Browser = ({ active }: AddonPanelProps) => <AssetSourceBrowser source={source} active={active} experimental />
    return { assetSources: [source], panels: { browser: Browser } }
  },
}

export default addon
