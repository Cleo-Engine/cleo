import type { AddonCategory, AddonManifest } from './types'
import { ClaudeIcon, OpenAIIcon } from '../agentChat/chatIcons'
import { DISCOVERED_ADDONS } from '../../addons'

// The addons Studio ships with: its own (here) and every folder of src/addons (src/addons/index.ts). Each loads its
// module only when a project turns it on (Project ▸ Addons). An addon that `requires` another runs only while that
// one is on too (dependencies.ts).

export const BUILT_IN_ADDONS: readonly AddonManifest[] = [
  {
    id: 'mcp-server',
    name: 'MCP server',
    description: 'The Cleo MCP server and the agent link: an AI agent (Claude Code or Codex here, in a terminal or in an IDE) reads and edits the open project through it.',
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
    description: 'Claude Code in the Agent window beside Studio, signed in with your Claude account, working on the open project through the MCP server.',
    version: '1.1.0',
    author: 'Cleo',
    category: 'ai',
    docPage: 'studio/ai-agent-link',
    defaultOn: true,
    experimental: true,
    confirmDisable: 'Turning Claude Code off ends its running session.',
    requires: ['mcp-server'],
    agent: 'claude',
    logo: ClaudeIcon,
    load: () => import('../agentChat/addon').then(m => m.default),
  },
  {
    id: 'codex',
    name: 'Codex',
    description: "OpenAI's Codex in the Agent window beside Studio, signed in with your ChatGPT account, working on the open project through the MCP server.",
    version: '1.0.0',
    author: 'Cleo',
    category: 'ai',
    docPage: 'studio/ai-agent-link',
    defaultOn: false,
    experimental: true,
    confirmDisable: 'Turning Codex off ends its running session.',
    requires: ['mcp-server'],
    agent: 'codex',
    logo: OpenAIIcon,
    load: () => import('../agentChat/codexAddon').then(m => m.default),
  },
  // Then every addon folder of src/addons (src/addons/index.ts), by name.
  ...DISCOVERED_ADDONS,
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
