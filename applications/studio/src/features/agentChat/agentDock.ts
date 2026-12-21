// The Agent window's place in Studio: whether it is open, how wide it opens, and which agent it shows. Its own
// small module with no side effects, so the dock (layout/DockLayout.tsx) and the menu bar read it without loading
// the window itself: xterm and the agent host's link load with an agent addon only (addons/registry.ts).
//
// The window is a dock panel (`agent`), up in every mode and in Play while it is open and an agent addon runs. Which
// agents there are is the addons' (AddonManifest.agent); the user picks one at the top of the window.

/** The agents the Agent window can show: each one an addon, run by the agent host in a terminal of its own. */
export type AgentProviderId = 'claude' | 'codex'

/** In the order the selector lists them. */
export const AGENT_PROVIDER_IDS: readonly AgentProviderId[] = ['claude', 'codex']

export interface AgentDockState {
  open: boolean
  /** How wide the window opens as a column of its own. */
  width: number
  /** The agent picked last, whether or not its addon runs now. */
  selected: AgentProviderId
}

// The open and width keys predate the window (the Claude panel had them); kept so it opens as the user left it.
const OPEN_KEY = 'cleo_agent_chat_open'
const WIDTH_KEY = 'cleo_agent_chat_width'
const PROVIDER_KEY = 'cleo_agent_provider'
export const AGENT_MIN_WIDTH = 300
const DEFAULT_WIDTH = 420

function readLs(key: string): string | null { try { return localStorage.getItem(key) } catch { return null } }
function writeLs(key: string, v: string) { try { localStorage.setItem(key, v) } catch { /* private mode */ } }

const isProvider = (v: unknown): v is AgentProviderId => AGENT_PROVIDER_IDS.includes(v as AgentProviderId)

let state: AgentDockState = {
  open: readLs(OPEN_KEY) === '1',
  width: Math.max(AGENT_MIN_WIDTH, Number(readLs(WIDTH_KEY)) || DEFAULT_WIDTH),
  selected: ((v: string | null) => isProvider(v) ? v : 'claude')(readLs(PROVIDER_KEY)),
}
const listeners = new Set<() => void>()

function set(patch: Partial<AgentDockState>) {
  const next = { ...state, ...patch }
  if (next.open === state.open && next.width === state.width && next.selected === state.selected) return
  state = next
  for (const cb of [...listeners]) cb()
}

export const agentDock = {
  subscribe(cb: () => void) { listeners.add(cb); return () => { listeners.delete(cb) } },
  getSnapshot(): AgentDockState { return state },
  setOpen(open: boolean) {
    writeLs(OPEN_KEY, open ? '1' : '0')
    set({ open })
  },
  select(provider: AgentProviderId) {
    writeLs(PROVIDER_KEY, provider)
    set({ selected: provider })
  },
  /** The width the window was left at, for the next time it opens as a column. */
  setWidth(width: number) {
    const w = Math.round(Math.max(AGENT_MIN_WIDTH, width))
    if (!Number.isFinite(w)) return
    writeLs(WIDTH_KEY, String(w))
    set({ width: w })
  },
}

/**
 * The agent the window shows: the one picked, while its addon runs; otherwise the first that runs. Null when none
 * does.
 */
export function effectiveProvider(running: readonly AgentProviderId[], selected: AgentProviderId): AgentProviderId | null {
  if (running.includes(selected)) return selected
  return AGENT_PROVIDER_IDS.find(id => running.includes(id)) ?? null
}
