import type { AddonCategory, AddonManifest } from './types'
import { ClaudeIcon } from '../agentChat/chatIcons'
import { PolyHavenLogo, SketchfabLogo } from './logos'

// The addons Studio ships with. Each loads its module only when a project turns it on (Project ▸ Addons).
// An addon that `requires` another runs only while that one is on too (dependencies.ts).

export const BUILT_IN_ADDONS: readonly AddonManifest[] = [
  {
    id: 'mcp-server',
    name: 'MCP server',
    description: 'The Cleo MCP server and the agent link: an AI agent (Claude Code here, in a terminal or in an IDE) reads and edits the open project through it.',
    version: '1.0.0',
    author: 'Cleo',
    category: 'ai',
    docPage: 'studio/ai-agent-link',
    defaultOn: true,
    confirmDisable: 'Turning the MCP server off closes the agent link: no agent can reach this project until it is back on.',
    load: () => import('../agentBridge/addon').then(m => m.default),
  },
  {
    id: 'claude-code',
    name: 'Claude Code',
    description: 'A Claude Code terminal beside Studio, working on the open project through the MCP server.',
    version: '1.0.0',
    author: 'Cleo',
    category: 'ai',
    docPage: 'studio/ai-agent-link',
    defaultOn: true,
    experimental: true,
    confirmDisable: 'Turning Claude Code off ends its running session.',
    requires: ['mcp-server'],
    logo: ClaudeIcon,
    load: () => import('../agentChat/addon').then(m => m.default),
  },
  {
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
    logo: PolyHavenLogo,
    load: () => import('../polyHaven/addon').then(m => m.default),
  },
  {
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
    logo: SketchfabLogo,
    load: () => import('../sketchfab/addon').then(m => m.default),
  },
]

/** The groups Project ▸ Addons lists addons under, in order. Each label is a heading in docs/studio/addons.md. */
export const ADDON_CATEGORIES: readonly { id: AddonCategory; label: string }[] = [
  { id: 'editor', label: 'Studio' },
  { id: 'ai', label: 'AI' },
]

/** `addons` grouped by category, in ADDON_CATEGORIES order, leaving out a category with none. */
export function addonsByCategory(addons: readonly AddonManifest[] = BUILT_IN_ADDONS): { id: AddonCategory; label: string; addons: AddonManifest[] }[] {
  return ADDON_CATEGORIES
    .map(c => ({ ...c, addons: addons.filter(a => a.category === c.id) }))
    .filter(g => g.addons.length > 0)
}

/** A built-in addon by id. */
export function addonById(id: string): AddonManifest | undefined {
  return BUILT_IN_ADDONS.find(a => a.id === id)
}
