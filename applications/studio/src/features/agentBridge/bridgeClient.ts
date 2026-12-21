// Studio's end of the agent bridge: finds a running Cleo MCP server (applications/mcp), connects OUT to
// it over a loopback WebSocket, and runs the commands it relays through the handler the AgentBridgeHost
// installs: changes one at a time, pure reads as they come. No React here: a module singleton with a tiny external store, so the menu-bar
// chip and the host component share one connection.
//
// Wire protocol: see applications/mcp/src/bridge.mjs (the server is the authority on it).
//
// Finding the server depends on the build (companion.ts `bridgeMode`):
//   - dev: the server writes `{port, token}` to a discovery file; Studio's dev server serves that file back
//     at /__cleo/agent-bridge (app-kit vite.preset.ts, agentBridgeDiscoveryPlugin);
//   - desktop: the installed app's main process reads the Cleo Companion's discovery file (cleoDesktop.agent);
//   - web: a hosted page reads no file. It knocks on the companion's port with no token, and the companion asks
//     the user whether to let it in (the first time per site). The browser itself asks too (Chrome's local
//     network permission), so the web link knocks only once the user asked for it: a click on Connect or the
//     Agent window, or a site the browser already lets through.

import { bridgeMode, COMPANION_PORT, loopbackPermission, type BridgeMode } from './companion'

/** What the MCP server can ask for, and what the host answers with. */
export interface CommandResult {
  text?: string
  data?: unknown
  images?: { data: string; mimeType: string }[]
  isError?: boolean
}
/**
 * A long call's sign of life (a download moving, an import's next step): sent to the server as a `progress` frame,
 * which starts its wait for the answer again, so a call that keeps moving is never given up on as unanswered.
 */
export interface CallProgress { message?: string; progress?: number; total?: number }
export type ProgressReporter = (update: CallProgress) => void

/**
 * `signal` aborts when the agent cancels the call (the server sends a `cancel` frame for it). `progress` reports the
 * call is still moving (throttled here: report as often as there is news).
 */
export type CommandHandler = (method: string, params: any, signal: AbortSignal, progress: ProgressReporter) => Promise<CommandResult>

/** The most often a call's progress goes to the server. */
export const PROGRESS_EVERY_MS = 1000

/**
 * A reporter that sends at most one frame every `everyMs` (`send` given the newest update; the first at once), and
 * none once `done()` says the call answered. Pure, for the tests.
 */
export function throttledProgress(send: (update: CallProgress) => void, everyMs: number = PROGRESS_EVERY_MS,
                                  now: () => number = () => Date.now()): { report: ProgressReporter; done: () => void } {
  let last = -Infinity
  let finished = false
  return {
    report: update => {
      if (finished) return
      const t = now()
      if (t - last < everyMs) return
      last = t
      send(update)
    },
    done: () => { finished = true },
  }
}

export type BridgeState =
  /** Turned off by the user (or a build that cannot link). */
  | 'off'
  /** Web: not knocking yet; the user has not asked to connect in this browser (see the header). */
  | 'idle'
  /** Polling for a server; none is running. */
  | 'searching'
  | 'connecting'
  /** Web: the companion is asking the user whether this Studio may connect. */
  | 'approval'
  | 'connected'
  /** Another editor tab took the connection over; this one waits until asked to reconnect. */
  | 'standby'
  /** The server refused our token (a stale discovery file), or this site cannot ask; retried once the file changes. */
  | 'rejected'
  /** Web: the user did not let this Studio in (or took it back). Waits for Connect. */
  | 'denied'
  /** Web: nobody answered the companion's question in time. Waits for Connect. */
  | 'unapproved'

export interface BridgeActivity { method: string; startedAt: number }

/** What the link may do: a token link everything; a link the user allowed, the terminal only if they said so. */
export interface BridgeGrant { via: 'token' | 'approval'; terminal: boolean }

export interface BridgeStatus {
  state: BridgeState
  /** Bumped on every new connection, so a listener can tell a reconnect from a re-render. */
  link: number
  /** What the server offers beyond tool calls: 'terminal' when it is the agent host (the Agent window's backend); 'agents' when it hosts more than Claude Code. */
  capabilities: string[]
  /** What this link was allowed (protocol 2); null from an older host, which allows a token link everything. */
  grant: BridgeGrant | null
  /** The companion is asking the user about the terminal for this link (an `ask`). */
  asking: boolean
  /** The last `ask` for the terminal was answered no. */
  refused: boolean
  /** A server's discovery file is there (dev, desktop), or its port answered (web), whether or not this tab is connected to it. */
  available: boolean
  server: { name: string; version: string; port: number; protocol: number } | null
  /** The command running right now, for the chip's "working" pulse. */
  activity: BridgeActivity | null
  /** Commands handled since this page loaded. */
  calls: number
  lastMethod: string | null
  lastError: string | null
}

/** Unscoped on purpose: this is a property of the machine, not of a project. */
const ENABLED_KEY = 'cleo_agent_bridge'
const EXECUTE_KEY = 'cleo_agent_bridge_execute'
/**
 * Web: the user connected this browser to the companion before, so a load may knock without a click: '1' where the
 * browser asked for its permission, 'free' where linking needed none (a loopback page, a browser without it).
 */
const COMPANION_KEY = 'cleo_agent_companion'
const DISCOVERY_URL = '/__cleo/agent-bridge'
const POLL_MS = 3000
/** Web: a closed port costs a console error per knock, so the knocks slow down to this. */
const WEB_POLL_MAX_MS = 30_000

/** Close codes from the server (bridge.mjs CLOSE). */
const BAD_TOKEN = 4401
const DENIED = 4403
const UNAPPROVED = 4406
const REPLACED = 4409

interface Discovery { port: number; token: string | null; version?: string }

export interface HelloClient {
  app: 'cleo-studio'
  version: string
  origin: string
  desktop: boolean
  project: { id: string | null; name: string | null }
  /** What this Studio would like beyond tool calls: 'terminal' while an agent addon (Claude Code, Codex) is on. */
  want?: string[]
}

/** The state a close code from the server leaves the link in, and whether it waits for the user (parked). */
export function closeOutcome(code: number, enabled: boolean): { state: BridgeState; park: boolean } {
  if (code === BAD_TOKEN) return { state: 'rejected', park: true }
  if (code === REPLACED) return { state: 'standby', park: true }
  if (code === DENIED) return { state: 'denied', park: true }
  if (code === UNAPPROVED) return { state: 'unapproved', park: true }
  return { state: enabled ? 'searching' : 'off', park: false }
}

class AgentBridgeClient {
  private status: BridgeStatus = { state: 'off', link: 0, capabilities: [], grant: null, asking: false, refused: false, available: false, server: null, activity: null, calls: 0, lastMethod: null, lastError: null }
  private listeners = new Set<() => void>()
  private socket: WebSocket | null = null
  private timer: number | null = null
  private handler: CommandHandler | null = null
  private hello: () => Promise<HelloClient> = async () => ({
    app: 'cleo-studio', version: '0', origin: location.origin, desktop: false, project: { id: null, name: null },
  })
  private queue: Promise<void> = Promise.resolve()
  /** Methods that only read, run as they arrive (see `dispatch`). */
  private concurrent = new Set<string>()
  /** What is running now, oldest first: the chip shows the newest. */
  private inflight: BridgeActivity[] = []
  /** Each call not yet answered, queued or running, by id: a `cancel` frame aborts it. */
  private controllers = new Map<number, AbortController>()
  private termListeners = new Set<(event: any) => void>()
  private running = false
  /** A server this tab must not retry until asked: refused, denied, or handed over to another tab (its `parkKey`). */
  private parked: string | null = null
  /** Web: the user asked to connect in this page (a click), so knocking may raise the browser's question. */
  private armed = false
  /** Web: the next knock's delay, growing while nothing answers. */
  private webDelay = POLL_MS
  readonly mode: BridgeMode = bridgeMode()

  // --- store ---------------------------------------------------------------------------------------------

  readonly subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb)
    return () => { this.listeners.delete(cb) }
  }
  readonly getSnapshot = (): BridgeStatus => this.status

  private set(patch: Partial<BridgeStatus>) {
    this.status = { ...this.status, ...patch }
    for (const cb of [...this.listeners]) cb()
  }

  // --- settings ------------------------------------------------------------------------------------------

  /** The link is on unless the user turned it off. */
  get enabled(): boolean {
    try { return localStorage.getItem(ENABLED_KEY) !== 'off' } catch { return true }
  }
  /** Whether `execute` (arbitrary code from the agent) is allowed. On unless turned off. */
  get executeAllowed(): boolean {
    try { return localStorage.getItem(EXECUTE_KEY) !== 'off' } catch { return true }
  }
  setExecuteAllowed(on: boolean) {
    try { localStorage.setItem(EXECUTE_KEY, on ? 'on' : 'off') } catch { /* private mode */ }
    this.set({})
  }
  /** Whether this build can link at all: not in a browser that cannot reach the computer it runs on. */
  get supported(): boolean { return this.mode !== 'unsupported' }
  /** The link may make the browser ask the user (the web), so it waits for their go. */
  get needsGo(): boolean { return this.mode === 'web' }

  // --- terminal channel ----------------------------------------------------------------------------------

  /** Events from the agents the agent host runs for Studio (applications/mcp/src/terminal.mjs), each naming its agent. */
  onTermEvent(cb: (event: any) => void): () => void {
    this.termListeners.add(cb)
    return () => { this.termListeners.delete(cb) }
  }

  /** Send a terminal op to the host. False when there is no host link that offers the terminal. */
  sendTerm(op: string, extra: Record<string, unknown> = {}): boolean {
    const s = this.socket
    if (!s || s.readyState !== WebSocket.OPEN || this.status.state !== 'connected' || !this.status.capabilities.includes('terminal')) return false
    s.send(JSON.stringify({ type: 'term', op, ...extra }))
    return true
  }

  /**
   * Ask the companion for the terminal on a link the user allowed without it (the Agent window opened): it puts
   * the question to the user, and the answer comes back as a new grant. False when there is nothing to ask.
   */
  askTerminal(): boolean {
    const s = this.socket
    const g = this.status.grant
    if (!s || s.readyState !== WebSocket.OPEN || this.status.state !== 'connected' || g?.via !== 'approval' || g.terminal || this.status.asking) return false
    s.send(JSON.stringify({ type: 'ask', want: ['terminal'] }))
    this.set({ asking: true, refused: false })
    return true
  }

  // --- lifecycle -----------------------------------------------------------------------------------------

  /**
   * Installed by AgentBridgeHost once Studio is up. Replaces any previous one. `concurrent` names the
   * methods that only read, which need not wait their turn.
   */
  setHost(handler: CommandHandler | null, hello?: () => Promise<HelloClient>, concurrent?: Iterable<string>) {
    this.handler = handler
    if (hello) this.hello = hello
    if (concurrent) this.concurrent = new Set(concurrent)
  }

  start() {
    if (this.running) return
    this.running = true
    if (!this.supported) { this.set({ state: 'off' }); return }
    // Polled even while the user has the link off, so the chip can offer Connect when a server appears.
    this.schedule(0)
  }

  /** Close the link and stop looking for a host: the MCP server addon went off (AgentBridgeHost), or Studio did. */
  stop() {
    this.running = false
    if (this.timer !== null) { window.clearTimeout(this.timer); this.timer = null }
    const s = this.socket
    this.socket = null
    s?.close(1000, 'editor closed the link')
    if (this.status.state !== 'off' || this.status.server) this.set({ state: 'off', server: null, capabilities: [], grant: null })
  }

  /**
   * The chip's Connect: turn the link on and (re)connect now, taking over from another tab if need be. On the web
   * it is also the user's go: this browser knocks on the companion from now on (see the header).
   */
  connect() {
    try { localStorage.setItem(ENABLED_KEY, 'on') } catch { /* ignore */ }
    if (this.mode === 'web') {
      this.armed = true
      this.webDelay = POLL_MS
      try { localStorage.setItem(COMPANION_KEY, '1') } catch { /* ignore */ }
    }
    this.parked = null
    if (!this.running) { this.start(); return }
    if (!this.socket) this.schedule(0)
  }

  /** The chip's Disconnect: off until Connect, remembered across reloads. */
  disconnect() {
    try { localStorage.setItem(ENABLED_KEY, 'off') } catch { /* ignore */ }
    if (this.timer !== null) { window.clearTimeout(this.timer); this.timer = null }
    const s = this.socket
    this.socket = null
    s?.close(1000, 'disconnected by the user')
    this.set({ state: 'off', server: null, grant: null })
    if (this.running) this.schedule(POLL_MS * 2)
  }

  /** Look again soon: the companion was just started from the page (its link), so it should answer within seconds. */
  hurry() {
    if (!this.running || this.socket) return
    this.webDelay = POLL_MS
    this.schedule(500)
  }

  private schedule(ms: number) {
    if (this.timer !== null) window.clearTimeout(this.timer)
    this.timer = window.setTimeout(() => { this.timer = null; void this.poll() }, ms)
  }

  private async poll() {
    if (!this.running || this.socket) return
    // Not before Studio has installed its host: the hello must name the open project, and a call that
    // arrived first would only be refused.
    if (!this.handler) { this.schedule(250); return }
    if (this.mode === 'web') { await this.pollWeb(); return }
    const found = await this.discover()
    if (!this.running || this.socket) return
    if (this.status.available !== !!found) this.set({ available: !!found })
    if (!this.enabled) {
      if (this.status.state !== 'off') this.set({ state: 'off', server: null })
      this.schedule(POLL_MS * 2)
      return
    }
    if (!found) {
      if (this.status.state !== 'standby') this.set({ state: 'searching', server: null })
      this.schedule(POLL_MS)
      return
    }
    if (parkKey(found) === this.parked) { this.schedule(POLL_MS); return }
    this.open(found)
  }

  /** The web: knock on the companion's port, once the user gave the go (or the browser already lets this site). */
  private async pollWeb() {
    if (!this.enabled) {
      if (this.status.state !== 'off') this.set({ state: 'off', server: null })
      this.schedule(POLL_MS * 2)
      return
    }
    if (!this.armed && !(await this.mayKnockUnasked())) {
      if (this.status.state !== 'idle') this.set({ state: 'idle', server: null })
      return  // Connect (or the Agent window) arms it and polls again
    }
    if (!this.running || this.socket) return
    const found: Discovery = { port: COMPANION_PORT, token: null }
    if (parkKey(found) === this.parked) return  // denied, unanswered, refused or handed over: Connect again
    // A hidden tab knocks no more than it has to; it looks again when shown (visibilitychange below).
    if (typeof document !== 'undefined' && document.hidden && this.status.state === 'searching') { this.schedule(this.webDelay); return }
    this.open(found)
  }

  /** May a page load knock without a click? Only in a browser connected before, which will not ask again. */
  private async mayKnockUnasked(): Promise<boolean> {
    let before: string | null = null
    try { before = localStorage.getItem(COMPANION_KEY) } catch { /* ignore */ }
    if (!before) return false
    if (before === 'free') return true
    const permission = await loopbackPermission()
    return permission === 'granted' || permission === 'unknown'
  }

  /** Linked from the web: remember it, and whether the browser had to allow it (mayKnockUnasked). */
  private async rememberLinked() {
    const permission = await loopbackPermission()
    try { localStorage.setItem(COMPANION_KEY, permission === 'prompt' ? 'free' : '1') } catch { /* ignore */ }
  }

  private async discover(): Promise<Discovery | null> {
    if (this.mode === 'desktop') {
      try {
        const info = await (globalThis as any).cleoDesktop.agent.discovery()
        return typeof info?.port === 'number' && typeof info?.token === 'string' ? info : null
      } catch { return null }
    }
    try {
      const res = await fetch(DISCOVERY_URL, { cache: 'no-store' })
      if (!res.ok) return null
      const info = await res.json()
      return typeof info?.port === 'number' && typeof info?.token === 'string' ? info : null
    } catch { return null }
  }

  private open(found: Discovery) {
    this.set({ state: 'connecting' })
    let socket: WebSocket
    try { socket = new WebSocket(`ws://127.0.0.1:${found.port}`) } catch { this.retryLater(); return }
    this.socket = socket
    let welcomed = false
    socket.onopen = () => {
      if (this.mode === 'web' && !this.status.available) this.set({ available: true })
      void this.hello().then(({ want, ...client }) => {
        if (socket.readyState !== WebSocket.OPEN) return
        socket.send(JSON.stringify({ type: 'hello', ...(found.token ? { token: found.token } : {}), ...(want ? { want } : {}), client }))
      })
    }
    socket.onmessage = ev => {
      let msg: any
      try { msg = JSON.parse(String(ev.data)) } catch { return }
      if (msg?.type === 'pending') {
        if (msg.for === 'terminal') this.set({ asking: true })
        else this.set({ state: 'approval' })
      } else if (msg?.type === 'welcome') {
        welcomed = true
        this.webDelay = POLL_MS
        if (this.mode === 'web') void this.rememberLinked()
        this.set({
          state: 'connected', link: this.status.link + 1,
          capabilities: Array.isArray(msg.capabilities) ? msg.capabilities.map(String) : [],
          grant: grantOf(msg.grant),
          asking: false, refused: false,
          server: { name: msg.server?.name ?? 'MCP server', version: msg.server?.version ?? '', port: found.port, protocol: Number(msg.protocol) || 1 },
          lastError: null,
        })
      } else if (msg?.type === 'grant') {
        this.set({
          capabilities: Array.isArray(msg.capabilities) ? msg.capabilities.map(String) : [],
          grant: grantOf(msg.grant), asking: false, refused: !!msg.refused,
        })
      } else if (msg?.type === 'term-event') {
        for (const cb of [...this.termListeners]) cb(msg.event)
      } else if (msg?.type === 'call' && typeof msg.id === 'number') {
        this.dispatch(socket, msg.id, String(msg.method), msg.params)
      } else if (msg?.type === 'cancel' && typeof msg.id === 'number') {
        // The agent gave up on the call (Esc): a queued one never starts, a running one stops where it is.
        this.controllers.get(msg.id)?.abort()
      }
    }
    socket.onerror = () => { /* onclose follows and decides */ }
    socket.onclose = ev => {
      if (this.socket !== socket) return
      this.socket = null
      // Nobody is left to answer: stop what the old link's calls were doing.
      for (const c of this.controllers.values()) c.abort()
      this.controllers.clear()
      const outcome = closeOutcome(ev.code, this.enabled)
      if (outcome.park) this.parked = parkKey(found)
      // The web: a port nobody listens on closes before it opens. The companion is not running (yet).
      if (this.mode === 'web' && !welcomed && !outcome.park && this.status.state === 'connecting') this.set({ available: false })
      this.set({ state: outcome.state, server: null, capabilities: [], grant: null, asking: false })
      if (this.running) this.retryLater()
    }
  }

  private retryLater() {
    if (this.mode !== 'web') { this.schedule(POLL_MS); return }
    this.schedule(this.webDelay)
    this.webDelay = Math.min(WEB_POLL_MAX_MS, this.webDelay * 2)
  }

  /**
   * Changes run strictly one after another: Studio is one thread of React state and engine mutation, and
   * two open history transactions would fold into one undo step. Pure reads (the host's `concurrent` list)
   * skip the line, so a look at the scene never waits behind a capture, a Play run or a cold type check.
   */
  private dispatch(socket: WebSocket, id: number, method: string, params: unknown) {
    const controller = new AbortController()
    this.controllers.set(id, controller)
    if (this.concurrent.has(method)) { void this.run(socket, id, method, params, controller.signal); return }
    this.queue = this.queue.then(() => this.run(socket, id, method, params, controller.signal))
  }

  private async run(socket: WebSocket, id: number, method: string, params: unknown, signal: AbortSignal) {
    // Cancelled while it waited its turn: answered without running, so the queue behind it moves on.
    if (signal.aborted) {
      this.controllers.delete(id)
      if (socket.readyState === WebSocket.OPEN)
        socket.send(JSON.stringify({ type: 'result', id, ok: false, error: { code: 'cancelled', message: `"${method}" was cancelled before it ran.` } }))
      return
    }
    const activity = { method, startedAt: Date.now() }
    this.inflight.push(activity)
    this.set({ activity })
    // A sign of life for the server's wait (a download that keeps moving is never given up on); a server older than
    // the frame ignores it.
    const progress = throttledProgress(update => {
      if (socket.readyState !== WebSocket.OPEN) return
      const frame: Record<string, unknown> = { type: 'progress', id }
      if (update.message) frame.message = update.message
      if (typeof update.progress === 'number' && Number.isFinite(update.progress)) frame.progress = update.progress
      if (typeof update.total === 'number' && Number.isFinite(update.total) && update.total > 0) frame.total = update.total
      socket.send(JSON.stringify(frame))
    })
    let reply: object
    try {
      if (!this.handler) throw new Error('Studio is still starting up; try again in a moment.')
      reply = { type: 'result', id, ok: true, result: await this.handler(method, params, signal, progress.report) }
      this.set({ lastError: null })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      reply = { type: 'result', id, ok: false, error: { message } }
      this.set({ lastError: message })
    }
    progress.done()
    this.controllers.delete(id)
    this.inflight.splice(this.inflight.indexOf(activity), 1)
    this.set({ activity: this.inflight.at(-1) ?? null, calls: this.status.calls + 1, lastMethod: method })
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(reply))
  }

  /** A shown tab looks again at once: the companion may have started while it was hidden. */
  onShown() {
    if (this.mode === 'web' && this.running && !this.socket && this.status.state === 'searching') this.hurry()
  }
}

/** What identifies a server for parking: its token, or (no token: the web) its port. */
function parkKey(found: Discovery): string {
  return found.token ? `token:${found.token}` : `port:${found.port}`
}

function grantOf(g: any): BridgeGrant | null {
  return g && (g.via === 'token' || g.via === 'approval') ? { via: g.via, terminal: !!g.terminal } : null
}

export const agentBridge = new AgentBridgeClient()

if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (!document.hidden) agentBridge.onShown() })
