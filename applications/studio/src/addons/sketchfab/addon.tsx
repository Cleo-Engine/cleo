import { assetSourcePanel, type AddonModule } from '../api'
import manifest from './manifest'
import { createSketchfabSource } from './source'

// The Sketchfab addon (Project ▸ Addons ▸ Studio, experimental): Sketchfab's downloadable models as an asset source,
// browsed in a "Sketchfab" dock tab. Each model keeps its own license, which the browser shows and Publish credits
// (CREDITS.txt). Browsing needs no account; downloading needs the user's Sketchfab API token, which Studio asks for on
// the first download and keeps on this computer only.

const addon: AddonModule = {
  activate: context => {
    const source = createSketchfabSource(context)
    return { assetSources: [source], panels: { browser: assetSourcePanel(source, manifest) } }
  },
}

export default addon
