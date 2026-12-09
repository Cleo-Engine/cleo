import { defineAddon, imageLogo } from '../api/manifest'
import logo from './logo.png'

// ambientCG's mark: the sphere symbol of the full-colour logo on https://docs.ambientcg.com/brand, cropped and
// otherwise unaltered (ATTRIBUTIONS.md §7: used to name ambientCG, implying no endorsement).

export default defineAddon({
  id: 'ambientcg',
  name: 'ambientCG',
  description: "ambientCG's free CC0 materials, HDRI skies and models in a dock tab: drag one onto the viewport or the Assets explorer to download, import and place it. Desktop app only: ambientCG's servers do not answer web pages.",
  version: '1.0.0',
  author: 'Cleo',
  category: 'editor',
  docPage: 'studio/ambientcg',
  defaultOn: false,
  experimental: true,
  panels: [{ id: 'browser', title: 'ambientCG', docPage: 'studio/ambientcg', dock: 'bottom', renderer: 'always' }],
  // The API and the download links send no CORS headers; the thumbnails (acg-media.struffelproductions.com) do.
  network: { hosts: ['ambientcg.com', 'acg-download.struffelproductions.com'], desktopOnly: true },
  logo: imageLogo(logo),
  load: () => import('./addon').then(m => m.default),
})
