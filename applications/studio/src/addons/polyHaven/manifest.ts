import { defineAddon, imageLogo } from '../api/manifest'
import logo from './logo.svg'

// Poly Haven's mark: the Colored Icon of the Logo Kit linked from https://polyhaven.com/logo, unaltered (ATTRIBUTIONS.md
// §7: attribution use only, shape and colours unchanged).

export default defineAddon({
  id: 'poly-haven',
  name: 'Poly Haven',
  description: "Poly Haven's free CC0 models, materials and HDRI skies in a dock tab: drag one onto the viewport or the Assets explorer to download, import and place it.",
  version: '1.0.0',
  author: 'Cleo',
  category: 'editor',
  docPage: 'studio/poly-haven',
  defaultOn: false,
  experimental: true,
  panels: [{ id: 'browser', title: 'Poly Haven', docPage: 'studio/poly-haven', dock: 'bottom', renderer: 'always' }],
  logo: imageLogo(logo),
  load: () => import('./addon').then(m => m.default),
})
