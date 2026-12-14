import type { AddonModule } from '../addons/types'
import AgentBridgeChip from './AgentBridgeChip'
import AgentBridgeHost from './AgentBridgeHost'

// The MCP server addon (Project ▸ Addons): the agent link -- Studio's end of the Cleo MCP server
// (applications/mcp) -- and its "Agent" item in the bottom bar. While it is on, Studio starts the agent host
// and links to it, so an AI agent (the Agent window's, or one in a terminal or an IDE) can read
// and edit the open project. The agent addons (Claude Code, Codex) require it. Turned off, its host component unmounts and
// closes the link (AgentBridgeHost).

const addon: AddonModule = {
  activate: () => ({
    slots: {
      statusbar: AgentBridgeChip,
      background: AgentBridgeHost,
    },
  }),
}

export default addon
