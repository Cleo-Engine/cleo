import { agentBridge } from './bridgeClient'

// The agent host (applications/mcp/src/host.mjs): the Cleo MCP server Studio's agent link connects to, which
// also hosts the Agent window's terminals. Who starts it depends on the build (bridgeClient.ts header):
//   - dev: the dev server (POST /__cleo/agent-host/start, app-kit/vite.preset.ts);
//   - desktop: the installed app starts the Cleo Companion (cleoDesktop.agent.startCompanion), whose host it is;
//   - web: nobody -- a page cannot start a program. The companion runs on its own (it starts at login, or from
//     its link, cleo-companion://start), and the page only connects to it, once the user says so.
// While the MCP server addon is on (./addon.tsx), its AgentBridgeHost keeps the host running and the link up,
// window or not, and brings the host back when it idles out or is replaced. Opening the Agent window asks for it
// too. A link to something that cannot host the agent asked for (an older host, a standalone MCP server) goes
// through the same start, which replaces it.

export type AgentHostState = 'idle' | 'starting' | 'error'

export interface AgentHostStatus {
  state: AgentHostState
  /** Why the last start failed, while `state` is 'error'. */
  error: string | null
  /** The start failed because the Cleo Companion is not installed (desktop): the card offers the download. */
  noCompanion: boolean
}

let status: AgentHostStatus = { state: 'idle', error: null, noCompanion: false }
const listeners = new Set<() => void>()

function set(patch: Partial<AgentHostStatus>) {
  status = { ...status, ...patch }
  for (const cb of [...listeners]) cb()
}

export const agentHostStore = {
  subscribe(cb: () => void) { listeners.add(cb); return () => { listeners.delete(cb) } },
  getSnapshot(): AgentHostStatus { return status },
}

/** Why there is no host to link to, for a build that cannot start one itself. */
export function noHostMessage(): string {
  if (agentBridge.mode === 'unsupported') return "This browser does not let a web page reach programs on this computer (Safari blocks it). Use Chrome or Edge, or the desktop app."
  if (agentBridge.mode === 'web') return 'The MCP server and the agents run in the Cleo Companion, a small app on this computer.'
  return ''
}

let starting: Promise<void> | null = null
/** A start asked to link even though the user had turned the link off; honoured once the link is kept. */
let pendingConnect = false
/** Holders of keepAgentHost: the link runs only while there is one (the MCP server addon is on). */
let keepers = 0

/**
 * Make sure the agent host runs and the bridge is linked to it. `connect`: link even if the user turned the link
 * off (opening the Agent window, the chip's Connect); otherwise a Disconnect the user chose stands. `go`: the user
 * asked for it just now (a click), which a web page needs before it may knock on the companion. `agents`: the host
 * must run more than Claude Code (Codex): one that cannot is replaced, as one without the terminal is.
 */
export function ensureHost(options: { connect?: boolean; go?: boolean; agents?: boolean } = {}): Promise<void> {
  if (options.connect) pendingConnect = true
  const b = agentBridge.getSnapshot()
  if (b.state === 'connected' && b.capabilities.includes(options.agents ? 'agents' : 'terminal')) { pendingConnect = false; return Promise.resolve() }
  if (!agentBridge.supported) {
    set({ state: 'error', error: noHostMessage(), noCompanion: false })
    return Promise.resolve()
  }
  if (agentBridge.mode === 'web') {
    // Nothing to start from a page. A click connects (and lets the browser ask); a load reconnects only where the
    // browser will not ask (bridgeClient). A link the user allowed without the terminal is not replaced.
    if (options.go) agentBridge.connect()
    pendingConnect = false
    return Promise.resolve()
  }
  if (starting) return starting
  set({ state: 'starting', error: null, noCompanion: false })
  starting = (async () => {
    try {
      if (agentBridge.mode === 'desktop') {
        const res = await (globalThis as any).cleoDesktop.agent.startCompanion()
        if (!res?.ok) {
          set({ state: 'error', error: res?.error || 'The Cleo Companion did not start.', noCompanion: res?.code === 'not-installed' })
          return
        }
      } else {
        const res = await fetch('/__cleo/agent-host/start', { method: 'POST' })
        const body = await res.json().catch(() => ({}))
        if (!res.ok || !body.ok) throw new Error(body.error || `The dev server answered ${res.status}.`)
      }
      set({ state: 'idle', error: null })
      // The MCP server addon went off while the host started: it stays unlinked.
      if (keepers === 0) return
      const now = agentBridge.getSnapshot()
      // A link to an older or standalone server would block the host's: drop it and connect afresh. Not one that
      // has no terminal because the user did not allow it there.
      if (now.state === 'connected' && now.grant?.via !== 'approval') { agentBridge.disconnect(); agentBridge.connect() }
      // Not over another tab's link (standby) or a refused token unless asked: the chip offers those.
      else if (pendingConnect || (agentBridge.enabled && (now.state === 'searching' || now.state === 'off'))) agentBridge.connect()
      pendingConnect = false
    } catch (err) {
      set({ state: 'error', error: err instanceof Error ? err.message : String(err), noCompanion: false })
    } finally {
      starting = null
    }
  })()
  return starting
}

let wasLinked = false
let unsubscribe: (() => void) | null = null

/**
 * Keep the agent host running and the link up while held (AgentBridgeHost, mounted while the MCP server addon is
 * on): start it now, and again when a link it had drops because the host went away (it idled out, or a newer one
 * replaced it). A Disconnect the user chose stands. Returns the release.
 */
export function keepAgentHost(): () => void {
  keepers++
  if (keepers === 1) {
    wasLinked = agentBridge.getSnapshot().state === 'connected'
    unsubscribe = agentBridge.subscribe(() => {
      const now = agentBridge.getSnapshot().state
      if (now === 'connected') { wasLinked = true; return }
      if (wasLinked && now === 'searching' && agentBridge.enabled) { wasLinked = false; void ensureHost() }
    })
    void ensureHost()
  }
  let released = false
  return () => {
    if (released) return
    released = true
    if (--keepers === 0) { unsubscribe?.(); unsubscribe = null; wasLinked = false; pendingConnect = false }
  }
}
