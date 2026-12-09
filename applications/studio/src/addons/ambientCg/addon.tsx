import { assetSourcePanel, type AddonModule } from '../api'
import manifest from './manifest'
import { createAmbientCgSource } from './source'

// The ambientCG addon (Project ▸ Addons ▸ Studio, experimental): ambientCG's CC0 materials, HDRI skies and models
// as an asset source, browsed in an "ambientCG" dock tab. Turned on, it registers the source (which the viewport's
// and the Assets explorer's drops download through) and fills its tab with Studio's browser, or, in a web browser,
// with a note that it needs the desktop app.

const addon: AddonModule = {
  activate: context => {
    const source = createAmbientCgSource(context)
    return { assetSources: [source], panels: { browser: assetSourcePanel(source, manifest) } }
  },
}

export default addon
