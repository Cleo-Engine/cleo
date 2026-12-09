import { assetSourcePanel, type AddonModule } from '../api'
import manifest from './manifest'
import { createPolyHavenSource } from './source'

// The Poly Haven addon (Project ▸ Addons ▸ Studio, experimental): Poly Haven's CC0 models, materials and HDRI skies
// as an asset source, browsed in a "Poly Haven" dock tab. Turned on, it registers the source (which the viewport's
// and the Assets explorer's drops download through) and fills its tab with Studio's browser.

const addon: AddonModule = {
  activate: context => {
    const source = createPolyHavenSource(context)
    return { assetSources: [source], panels: { browser: assetSourcePanel(source, manifest) } }
  },
}

export default addon
