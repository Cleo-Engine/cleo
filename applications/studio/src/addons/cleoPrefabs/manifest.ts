import { defineAddon } from '../api/manifest'

// Cleo's own prefabs: ready-made gameplay (a first-person or third-person player, a shooter, the kits they build on)
// to drag into a scene. On for every new project: what a new user reaches for first.

export default defineAddon({
  id: 'cleo-prefabs',
  name: 'Cleo Prefabs',
  description: 'Ready-made gameplay in a dock tab: drag a first-person or third-person player, a shooter or a kit onto the viewport, and play.',
  version: '1.0.0',
  author: 'Cleo',
  category: 'editor',
  docPage: 'studio/prefabs',
  defaultOn: true,
  panels: [{ id: 'browser', title: 'Prefabs', docPage: 'studio/prefabs', dock: 'bottom', renderer: 'always' }],
  load: () => import('./addon').then(m => m.default),
})
