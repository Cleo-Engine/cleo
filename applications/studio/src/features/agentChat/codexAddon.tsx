import type { AddonModule } from '../addons/types'
import AgentPanel, { AgentToggle } from './AgentPanel'
import AgentStatus from './AgentStatus'
import { terminalFor } from './terminalStore'

// The Codex addon (Project ▸ Addons): OpenAI's Codex CLI in the Agent window, beside Claude Code when both are on,
// signed in with the user's ChatGPT account. It runs on the MCP server addon (registry.ts `requires`), whose agent
// host runs Codex (applications/mcp/src/codexTerminal.mjs) with the Cleo tools. Loaded only while the project has it
// on, as the Claude Code addon is (./addon.tsx).

const addon: AddonModule = {
  activate: () => ({ agent: { provider: 'codex', Panel: AgentPanel, Toggle: AgentToggle, Status: AgentStatus } }),
  // Turned off: end the Codex session. A project closing leaves it running for the next project's window; a next
  // project with this addon off has it stopped by the agent link (agentBridge/AgentBridgeHost.tsx).
  deactivate: reason => {
    const { store, actions } = terminalFor('codex')
    if (reason === 'off' && store.getSnapshot().term?.running) actions.stop()
  },
}

export default addon
