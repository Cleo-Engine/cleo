import { assetSourcePanel, localCatalogues, type AddonModule } from '../api'
import manifest from './manifest'
import { createCleoPrefabsSource } from './source'

// The Cleo Prefabs addon (Project ▸ Addons ▸ Studio, on by default): Cleo's own prefabs as an asset source of kind
// 'prefab', browsed in a "Prefabs" dock tab. A card dropped on the viewport installs the prefab (and the kits it builds
// on) and places it: a player as a Player Spawn, anything else as a copy.

const addon: AddonModule = {
  activate: () => {
    const source = createCleoPrefabsSource({ live: localCatalogues() })
    return { assetSources: [source], panels: { browser: assetSourcePanel(source, manifest) } }
  },
}

export default addon
