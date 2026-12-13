import { defineAddon, imageLogo } from '../api/manifest'
import logo from './logo.svg'

// Sketchfab's mark: sketchfab-logo.svg from the press kit at https://sketchfab.com/press, unaltered (ATTRIBUTIONS.md §7).

export default defineAddon({
  id: 'sketchfab',
  name: 'Sketchfab',
  description: "Sketchfab's downloadable models in a dock tab, each under its own license: drag one onto the viewport or the Assets explorer to download, import and place it. Downloading needs your Sketchfab API token, kept on this computer only.",
  version: '1.0.0',
  author: 'Cleo',
  category: 'editor',
  docPage: 'studio/sketchfab',
  defaultOn: false,
  experimental: true,
  panels: [{ id: 'browser', title: 'Sketchfab', docPage: 'studio/sketchfab', dock: 'bottom', renderer: 'always' }],
  logo: imageLogo(logo),
  load: () => import('./addon').then(m => m.default),
})
