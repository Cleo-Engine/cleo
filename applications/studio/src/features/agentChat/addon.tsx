import type { AddonModule } from '../addons/types'
import AgentPanel, { AgentToggle } from './AgentPanel'
import AgentStatus from './AgentStatus'
import { terminalFor } from './terminalStore'

// The Claude Code addon (Project ▸ Addons): Claude Code in the Agent window. It runs on the MCP server addon
// (registry.ts `requires`), which owns the agent link the window's terminals go through. Loaded only while the
// project has it on, so the window's stores -- which ask for the agent host as they load when the window was left
// open -- and xterm stay out of a project without an agent addon.

const addon: AddonModule = {
  activate: () => ({ agent: { provider: 'claude', Panel: AgentPanel, Toggle: AgentToggle, Status: AgentStatus } }),
  // Turned off: end the Claude Code session (the agent link stays up with the MCP server addon). A project closing
  // leaves it running: Claude Code lives in the agent host, not the page, so the next project's window shows the
  // same session. A next project with this addon off has it stopped by the agent link (agentBridge/AgentBridgeHost.tsx).
  deactivate: reason => {
    const { store, actions } = terminalFor('claude')
    if (reason === 'off' && store.getSnapshot().term?.running) actions.stop()
  },
}

export default addon
