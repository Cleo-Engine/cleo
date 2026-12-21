import { agentBridge } from '../agentBridge/bridgeClient'
import { agentHostStore, ensureHost } from '../agentBridge/agentHost'
import { agentDock, type AgentProviderId } from './agentDock'

// The Agent window's link to the agent host (applications/mcp/src/host.mjs), which runs the agents for it, and the
// clicks that open and close it. Where the window is and which agent it shows are agentDock's; what runs IN it is
// terminalStore's.
//
// The link itself belongs to the MCP server addon (agentBridge/agentHost.ts), which keeps the host running while
// it is on. Opening the window asks for the host as well, and links even if the user had turned the link off.

export type PanelLink = 'idle' | 'starting' | 'connecting' | 'ready' | 'error'

export interface PanelState {
  link: PanelLink
  linkError: string | null
}

let state: PanelState = { link: 'idle', linkError: null }
const listeners = new Set<() => void>()

function set(patch: Partial<PanelState>) {
  state = { ...state, ...patch }
  for (const cb of [...listeners]) cb()
}

export const panelStore = {
  subscribe(cb: () => void) { listeners.add(cb); return () => { listeners.delete(cb) } },
  getSnapshot(): PanelState { return state },
}

/** The window's view of the link, from the bridge and the agent host's start. */
function syncLink() {
  const b = agentBridge.getSnapshot()
  const host = agentHostStore.getSnapshot()
  const link: PanelLink = b.state === 'connected' ? 'ready'
    : host.state === 'error' ? 'error'
    : host.state === 'starting' ? 'starting'
    : b.state === 'connecting' ? 'connecting'
    : 'idle'
  const linkError = link === 'error' ? host.error : null
  if (link !== state.link || linkError !== state.linkError) set({ link, linkError })
}
agentBridge.subscribe(syncLink)
agentHostStore.subscribe(syncLink)
syncLink()

/** Ask for a host that can run `provider`: Codex needs one that hosts more than one agent (cleo-mcp 0.10). */
function askHost(provider: AgentProviderId, go: boolean) {
  void ensureHost({ connect: true, go, agents: provider === 'codex' })
}

export const panelActions = {
  /** Open or close the window: a click (the toggle), so on the web it is also the go to connect to the companion. */
  setOpen(open: boolean) {
    agentDock.setOpen(open)
    if (open) {
      askHost(agentDock.getSnapshot().selected, true)
      // Allowed into the companion without the agents: opening the window is asking for them (the companion asks the user).
      const b = agentBridge.getSnapshot()
      if (b.state === 'connected' && b.grant?.via === 'approval' && !b.grant.terminal && !b.refused) agentBridge.askTerminal()
    }
  },
  toggle() { panelActions.setOpen(!agentDock.getSnapshot().open) },
  /** Show another agent (the selector): a click, so the host it needs may be started or replaced. */
  select(provider: AgentProviderId) {
    agentDock.select(provider)
    askHost(provider, true)
  },
  retry(provider: AgentProviderId = agentDock.getSnapshot().selected) { askHost(provider, true) },
}

// Opened at boot (remembered from last time): ask for the host right away. Not a click, so a web page connects only
// where the browser will not ask (bridgeClient); otherwise the window offers Connect.
if (agentDock.getSnapshot().open) queueMicrotask(() => { void ensureHost({ connect: true }) })
