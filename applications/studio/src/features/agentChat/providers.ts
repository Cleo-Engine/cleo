import type { ComponentType } from 'react'
import type { AgentProviderId } from './agentDock'
import { ClaudeIcon, OpenAIIcon } from './chatIcons'

// What the Agent window says of each agent it can show: its names, its mark, and where to get it. The agents
// themselves are the agent host's (applications/mcp/src/terminal.mjs, codexTerminal.mjs); each is an addon
// (addons/registry.ts, AddonManifest.agent).

export interface AgentProvider {
  readonly id: AgentProviderId
  /** The addon that brings it (Project ▸ Addons). */
  readonly addonId: string
  /** What the selector and the top bar call it. */
  readonly name: string
  /** The program the window runs for it. */
  readonly tool: string
  /** Under its name in the selector: the program and who makes it. */
  readonly detail: string
  /** Its official mark, sized by its container. */
  readonly Icon: ComponentType<{ className?: string }>
  /** How to install the program. */
  readonly setupUrl: string
  /** What the window says while the program is not installed. */
  readonly install: string
  /** How it signs in, for the header's tooltip. */
  readonly signIn: string
}

export const AGENT_PROVIDERS: Readonly<Record<AgentProviderId, AgentProvider>> = {
  claude: {
    id: 'claude',
    addonId: 'claude-code',
    name: 'Claude',
    tool: 'Claude Code',
    detail: 'Claude Code · Anthropic',
    Icon: ClaudeIcon,
    setupUrl: 'https://code.claude.com/docs/en/setup',
    install: 'This window runs your own Claude Code, signed in with your Claude account. Install it, then check again.',
    signIn: 'It signs in on its own: /login to sign in or switch accounts, /status to see which one it uses.',
  },
  codex: {
    id: 'codex',
    addonId: 'codex',
    name: 'Codex',
    tool: 'Codex',
    detail: 'Codex CLI · OpenAI',
    Icon: OpenAIIcon,
    setupUrl: 'https://developers.openai.com/codex/cli',
    install: 'This window runs your own Codex, signed in with your ChatGPT account. Install the Codex CLI (or the Codex extension for VS Code, which ships it), then check again.',
    signIn: 'It signs in on its own, with your ChatGPT account: /status shows which one it uses, /logout signs out.',
  },
}

/** The agent an addon brings, if it brings one. */
export function providerOfAddon(addonId: string): AgentProvider | undefined {
  return Object.values(AGENT_PROVIDERS).find(p => p.addonId === addonId)
}
