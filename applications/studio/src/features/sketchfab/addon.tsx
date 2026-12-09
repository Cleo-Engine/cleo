import type { AddonModule, AddonPanelProps } from '../addons/types'
import AssetSourceBrowser from '../assetSources/AssetSourceBrowser'
import { createSketchfabSource } from './source'

// The Sketchfab addon (Project ▸ Addons ▸ Studio, experimental): Sketchfab's downloadable models as an asset source
// (features/assetSources), browsed in a "Sketchfab" dock tab. Each model keeps its own license, which the browser
// shows and Publish credits (CREDITS.txt). Browsing needs no account; downloading needs the user's Sketchfab API
// token, which Studio asks for on the first download and keeps on this computer only.

const addon: AddonModule = {
  activate: context => {
    const source = createSketchfabSource(context)
    const Browser = ({ active }: AddonPanelProps) => <AssetSourceBrowser source={source} active={active} experimental />
    return { assetSources: [source], panels: { browser: Browser } }
  },
}

export default addon
