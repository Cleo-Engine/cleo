import { agentBridge } from '../agentBridge/bridgeClient'
import type { AgentProviderId } from './agentDock'

// The agents hosted in Studio: the agent host runs the user's own agent CLI (Claude Code, Codex) in a
// pseudo-terminal (applications/mcp/src/terminal.mjs), one per agent, and this module is Studio's end of each:
// `terminalFor(provider)`. The processes and their screens live in the host, so a reload loses nothing: on every
// new link a terminal attaches and gets its screen back as a snapshot. Output is a stream, not React state, so it
// goes straight to that agent's terminal (AgentTerminalView registers it as the sink); only the session's state goes
// through the store.

export interface TerminalProblem { code: 'not-installed' | 'no-claude' | 'no-codex' | 'start-failed' | 'resume-failed'; message: string }

export interface TerminalState {
  /** Whose terminal it is (an older host, which runs Claude Code alone, leaves it out). */
  provider?: AgentProviderId
  available: boolean
  problem: TerminalProblem | null
  running: boolean
  pid: number | null
  /** Whether this host ever started a session: a fresh host starts one by itself, an exited one waits. */
  started: boolean
  exitCode: number | null
  cols: number
  rows: number
  cwd: string
  /** The program it runs, and its version once read. */
  program?: { path: string; version: string | null } | null
  /** The same, from a host older than the Agent window (Claude Code only). */
  claude?: { path: string; version: string | null } | null
  windowsBuild: number | null
  // From a host that follows conversations (the `sessions` capability, cleo-mcp 0.6.1); left out by older ones.
  /** The conversation the session is on, or was on when it ended. */
  sessionId?: string | null
  /** Whether that conversation is saved, so Continue last can pick it up. */
  resumable?: boolean
  /** The agent is working on a turn, not waiting for the user. */
  busy?: boolean
  /** The terminal title the agent set last (the header's title after a reload). */
  title?: string | null
  // From a host that signs the agents in (the `login` capability, cleo-mcp 0.12); left out by older ones.
  /** Whether the agent is signed in, as its own status command says. */
  auth?: AgentAuth
  /** A sign-in through the agent's own login, running or just failed; null otherwise. */
  login?: LoginState | null
}

/**
 * - `checking`: its status command runs (the window waits before it starts the agent);
 * - `signed-in` / `signed-out`: what it said (signed out, the window shows its sign-in screen);
 * - `unknown`: it could not say; the agent starts and signs in on its own, in its terminal.
 */
export interface AgentAuth {
  state: 'checking' | 'signed-in' | 'signed-out' | 'unknown'
  /** How it is signed in ('Claude subscription', 'ChatGPT', ...). */
  method?: string | null
  /** The account, where the agent says (an email). */
  account?: string | null
}

export interface LoginState {
  /** The sign-in picked on the screen (AgentProvider.signInMethods). */
  method: string
  /** The sign-in page's address, once the agent's login printed it: the screen offers it again. */
  url: string | null
  /** The login asks for a code from that page. */
  needsCode: boolean
  /** Why it ended without signing in. */
  error: string | null
  running: boolean
}

/** Whether the window shows the agent's sign-in screen instead of the agent. */
export function showsSignIn(term: TerminalState | null | undefined): boolean {
  if (!term || term.running) return false
  return term.auth?.state === 'signed-out' || !!term.login
}

/** A conversation an agent saved for the folder it runs in, as the picker lists it. */
export interface Conversation {
  id: string
  /** Its name, else the title the agent wrote for it, else its first prompt. */
  title: string
  prompt: string | null
  modifiedAt: number
  createdAt: number | null
  /** Where it was started: 'cli' (a terminal, this window included), 'claude-vscode', 'codex-vscode', ... */
  entrypoint: string | null
  branch: string | null
  /** Started in this window. */
  hosted: boolean
  /** Open in another program right now (that process), so it cannot be picked up here. */
  livePid: number | null
}

/** How a session starts: a fresh conversation, the last one (`true`), or a saved one by id. */
export type StartHow = { resume?: true | string }

/**
 * - `idle`: no link to a host yet.
 * - `outdated`: linked to a host that cannot run this agent (an older one).
 * - `not-allowed`: linked to the Cleo Companion, which the user let this Studio into without the agents.
 * - `attaching`: asked for the screen.
 * - `ready`: the screen is current and output streams.
 */
export type TerminalLink = 'idle' | 'outdated' | 'not-allowed' | 'attaching' | 'ready'

export interface TerminalSnapshot {
  link: TerminalLink
  term: TerminalState | null
  /**
   * What the session is about, from the title the agent gives its terminal (a short summary of the task once it
   * has one), or null while it has none: the window's header shows it, as an IDE shows a chat's title. The host
   * keeps the last one, so a reload shows it again.
   */
  title: string | null
  /** The title of the conversation picked in the header, shown until the agent titles the session itself. */
  picked: string | null
}

/** Where output goes: the agent's one terminal. */
export interface TerminalSink {
  reset(data: string): void
  write(data: string): void
  size(): { cols: number; rows: number }
  /** Called once the host has told us its platform, before the first output. */
  configure(state: TerminalState): void
}

export interface TerminalActions {
  /** The terminal is on screen: from now on its output goes there, and it is brought up to date. */
  registerSink(next: TerminalSink | null): void
  /** Start the agent: a fresh conversation, the last one (`resume: true`), or a saved one by id. */
  start(how?: StartHow): void
  /**
   * Carry on with a saved conversation (the header's picker), or a fresh one with null: the running session
   * ends first, its own conversation saved as it went.
   */
  open(conversation: Pick<Conversation, 'id' | 'title'> | null): void
  /**
   * The conversations the agent saved for the folder it runs in, the most recent first. `error` says why there are
   * none to show when the host could not list them.
   */
  listConversations(): Promise<{ conversations: Conversation[]; error: string | null }>
  /** The terminal's title changed (an OSC sequence in the agent's output). */
  setTitle(raw: string): void
  input(data: string): void
  resize(cols: number, rows: number): void
  stop(): void
  /** Stop the running session and start another: a fresh one unless `how` says otherwise. */
  restart(how?: StartHow): void
  /** Sign the agent in through its own login (`method`: one of its AgentProvider.signInMethods). */
  login(method: string): void
  /** Type the code the sign-in page showed into the login that asks for it. */
  loginCode(code: string): void
  cancelLogin(): void
  /**
   * Ask the agent again whether it is signed in (signed in elsewhere, in a terminal). `quiet`: the sign-in screen's
   * own polling, which never shows a check under way and answers only when something changed.
   */
  checkAuth(opts?: { quiet?: boolean }): void
}

export interface AgentTerminal {
  readonly provider: AgentProviderId
  readonly store: { subscribe(cb: () => void): () => void; getSnapshot(): TerminalSnapshot }
  readonly actions: TerminalActions
}

/** The host capability an agent needs: Codex runs only on a host that hosts more than one agent. */
const NEEDS: Record<AgentProviderId, string> = { claude: 'terminal', codex: 'agents' }

/** What an agent's terminal title says about its session, per agent. */
const TITLE_OF: Record<AgentProviderId, (raw: string) => string | null> = {
  claude: sessionTitle,
  codex: codexSessionTitle,
}

function createTerminal(provider: AgentProviderId): AgentTerminal {
  let state: TerminalSnapshot = { link: 'idle', term: null, title: null, picked: null }
  const listeners = new Set<() => void>()
  let sink: TerminalSink | null = null
  let attachedLink = -1
  /**
   * A host that has not run a session yet starts the agent by itself, once per link: the page just loaded, or the
   * host started again under it (the dev server restarted). It carries on with the conversation the window was on.
   * Once a session ran, starting is the user's call (a session they stopped stays stopped).
   */
  let autoStartedLink = -1
  /** Conversation lists asked of the host, by request. */
  const listRequests = new Map<number, (ev: any) => void>()
  let nextListRequest = 1

  const set = (patch: Partial<TerminalSnapshot>) => {
    state = { ...state, ...patch }
    for (const cb of [...listeners]) cb()
  }
  const store = {
    subscribe(cb: () => void) { listeners.add(cb); return () => { listeners.delete(cb) } },
    getSnapshot(): TerminalSnapshot { return state },
  }
  const send = (op: string, extra: Record<string, unknown> = {}) => agentBridge.sendTerm(op, { provider, ...extra })
  const titleOf = TITLE_OF[provider]
  /** The host follows conversations (lists them, resumes by id, remembers the last). */
  const hostHasSessions = () => agentBridge.getSnapshot().capabilities.includes('sessions')
  /** The host says whether the agent is signed in, and signs it in for the sign-in screen. */
  const hostSignsIn = () => agentBridge.getSnapshot().capabilities.includes('login')
  /** The agent was seen signed out: once it is signed in again (the sign-in screen, or elsewhere), it starts. */
  let signedOut = false

  const sendStart = (extra: Record<string, unknown>) => {
    const size = sink?.size() ?? { cols: 100, rows: 30 }
    if (state.title !== null) set({ title: null })
    send('start', { cols: size.cols, rows: size.rows, ...extra })
  }

  const maybeAutoStart = (term: TerminalState) => {
    if (!sink || term.running || term.started || !term.available) return
    // Not before the agent said it is signed in: signed out, the window shows its sign-in screen instead, and a
    // host older than the sign-in says nothing (it starts as it always did).
    if (term.auth?.state === 'checking' || term.auth?.state === 'signed-out' || term.login) return
    const link = agentBridge.getSnapshot().link
    if (link === autoStartedLink) return
    autoStartedLink = link
    // `auto`: the conversation the window was on if the host can pick it up, else a fresh one. An older host
    // ignores it and starts a fresh one (its `resume` would be --continue: the folder's latest conversation,
    // which may belong to another program).
    sendStart({ auto: true })
  }

  /**
   * After each state the host sends: an agent that was signed out and is signed in now (the sign-in screen just
   * finished, or it was signed in elsewhere) starts, carrying on with the window's conversation, even on a host
   * that ran a session before; otherwise the first-start rule (maybeAutoStart).
   */
  const followAuth = (term: TerminalState) => {
    const auth = term.auth?.state
    if (auth === 'signed-out') signedOut = true
    if (auth === 'signed-in' && term.running) signedOut = false
    if (auth === 'signed-in' && signedOut && sink && !term.running && term.available && !term.login) {
      signedOut = false
      autoStartedLink = agentBridge.getSnapshot().link
      sendStart({ auto: true })
      return
    }
    maybeAutoStart(term)
  }

  const attach = () => {
    if (!sink) return
    const b = agentBridge.getSnapshot()
    if (b.state !== 'connected') return
    if (!b.capabilities.includes(NEEDS[provider])) {
      const link: TerminalLink = b.grant?.via === 'approval' && !b.grant.terminal ? 'not-allowed' : 'outdated'
      if (state.link !== link) set({ link })
      return
    }
    if (b.link === attachedLink && state.link !== 'idle') return
    attachedLink = b.link
    if (send('attach')) set({ link: 'attaching' })
  }

  const onEvent = (ev: any) => {
    switch (ev?.kind) {
      case 'snapshot': {
        const term = ev.state as TerminalState
        if (sink) { sink.configure(term); sink.reset(String(ev.data ?? '')) }
        // The xterm title is not part of the screen: the host's copy of it names the session after a reload.
        set({ link: 'ready', term, ...(term.title !== undefined ? { title: term.title ? titleOf(term.title) : null } : {}) })
        followAuth(term)
        return
      }
      case 'output':
        sink?.write(String(ev.data ?? ''))
        return
      case 'state': {
        const { kind: _kind, ...term } = ev
        set({ term: term as TerminalState })
        // A sign-in check that answers after the screen came back can be what lets the agent start.
        if (state.link === 'ready') followAuth(term as TerminalState)
        return
      }
      case 'sessions': {
        const done = listRequests.get(ev.reqId)
        listRequests.delete(ev.reqId)
        done?.(ev)
        return
      }
      default:
        return
    }
  }

  const actions: TerminalActions = {
    registerSink(next) {
      sink = next
      // A fresh snapshot each time it is shown: what streamed while it was away was not drawn.
      if (next) { attachedLink = -1; attach() }
    },
    start(how = {}) {
      if (how.resume === undefined && state.picked !== null) set({ picked: null })
      sendStart(how.resume === undefined ? {} : { resume: how.resume })
    },
    open(conversation) {
      actions.restart(conversation ? { resume: conversation.id } : {})
      set({ picked: conversation?.title ?? null })
    },
    listConversations() {
      if (!hostHasSessions()) return Promise.resolve({ conversations: [], error: OUTDATED_HOST })
      const reqId = nextListRequest++
      return new Promise(resolve => {
        const timer = setTimeout(() => {
          listRequests.delete(reqId)
          resolve({ conversations: [], error: 'The agent host did not answer.' })
        }, 15_000)
        listRequests.set(reqId, ev => {
          clearTimeout(timer)
          resolve({ conversations: Array.isArray(ev.sessions) ? ev.sessions : [], error: ev.error ? String(ev.error) : null })
        })
        if (!send('sessions', { reqId })) {
          clearTimeout(timer)
          listRequests.delete(reqId)
          resolve({ conversations: [], error: 'Not linked to the agent host.' })
        }
      })
    },
    setTitle(raw) {
      const title = titleOf(raw)
      if (title !== state.title) set({ title })
    },
    input(data) {
      if (state.term?.running) send('input', { data })
    },
    resize(cols, rows) {
      send('resize', { cols, rows })
    },
    stop() { send('stop') },
    restart(how = {}) {
      if (!state.term?.running) { actions.start(how); return }
      const off = store.subscribe(() => {
        if (state.term && !state.term.running) { off(); actions.start(how) }
      })
      actions.stop()
    },
    login(method) { if (hostSignsIn()) send('login', { method }) },
    loginCode(code) { if (hostSignsIn()) send('login-code', { code }) },
    cancelLogin() { if (hostSignsIn()) send('login-cancel') },
    checkAuth(opts = {}) { if (hostSignsIn()) send('auth', opts.quiet ? { quiet: true } : {}) },
  }

  agentBridge.subscribe(() => {
    const b = agentBridge.getSnapshot()
    if (b.state === 'connected') attach()
    else if (state.link !== 'idle') { attachedLink = -1; set({ link: 'idle' }) }
  })

  return { provider, store, actions, onEvent } as AgentTerminal & { onEvent: (ev: any) => void }
}

const terminals = new Map<AgentProviderId, AgentTerminal & { onEvent: (ev: any) => void }>()

/** Studio's end of an agent's terminal, made the first time it is asked for. */
export function terminalFor(provider: AgentProviderId): AgentTerminal {
  let t = terminals.get(provider)
  if (!t) {
    t = createTerminal(provider) as AgentTerminal & { onEvent: (ev: any) => void }
    terminals.set(provider, t)
  }
  return t
}

/** Whose an event is: an older host runs Claude Code alone and says nothing. */
export function eventProvider(ev: any): AgentProviderId {
  return ev?.provider === 'codex' ? 'codex' : 'claude'
}

agentBridge.onTermEvent(ev => terminals.get(eventProvider(ev))?.onEvent(ev))

/** Why a host cannot list conversations: it predates them (cleo-mcp before 0.6.1). */
export const OUTDATED_HOST = 'The agent host running now is older than this Studio and cannot list conversations. Reload Studio to update it: the agent starts again with it, and its conversation can then be picked up here.'

/**
 * What the agents take as a new line in their prompt, rather than sending it: a line feed (Ctrl+J). Shift+Enter
 * and Shift+Space send it; plain Enter sends the prompt.
 */
export const NEWLINE = '\n'

/**
 * A session title from Claude Code's terminal title, or null when it names no task. Claude Code titles its terminal
 * "✳ Claude Code" until it knows what the session is about, then with a short summary, behind a glyph that
 * shows its state. Before that the console host titles it with the program's path.
 */
export function sessionTitle(raw: string): string | null {
  const text = raw.replace(/^[^\p{L}\p{N}]+/u, '').trim()
  if (!text || /^claude( code)?$/i.test(text)) return null
  if (/[\\/]/.test(text) && /\.(exe|cmd|bat)$|[\\/]claude$/i.test(text)) return null
  return text
}

const FULL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CUT_ID = /^[0-9a-f]{8}-[0-9a-f-]*(?:\.\.\.|…)$/i

/**
 * A session title from Codex's terminal title, or null when it names no task. The agent host has Codex title its
 * terminal with the conversation's id, a spinner while it works, and the conversation's title, which is its id until
 * it has one (applications/mcp/src/codexTerminal.mjs): only that title is the session's.
 */
export function codexSessionTitle(raw: string): string | null {
  const parts = raw.split(' | ').map(p => p.trim()).filter(Boolean)
  if (!parts.some(p => FULL_ID.test(p) || CUT_ID.test(p))) return null
  const rest = parts.filter(p => !FULL_ID.test(p) && !CUT_ID.test(p) && !(!/[\p{L}\p{N}]/u.test(p) && [...p].length <= 3))
  return rest.length ? rest.join(' | ') : null
}

/**
 * What a key does in the terminal before xterm sees it: Studio's copy and paste habits (Ctrl+C copies
 * when there is a selection, otherwise it is the program's interrupt; Ctrl+V pastes through the browser so
 * it arrives as one bracketed paste), a new line in the prompt on Shift+Enter or Shift+Space (as in a chat
 * box; xterm would send Shift+Enter as a plain Enter, which sends the prompt), and everything else goes to
 * the program. `swallow`: the keypress that follows a key already handled, which would type it again.
 */
export function terminalKeyAction(e: Pick<KeyboardEvent, 'type' | 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>, hasSelection: boolean): 'copy' | 'paste' | 'newline' | 'swallow' | 'pass' {
  const mod = e.ctrlKey || e.metaKey
  const key = e.key.toLowerCase()
  if (e.shiftKey && !mod && !e.altKey && (key === 'enter' || key === ' ')) {
    if (e.type === 'keydown') return 'newline'
    if (e.type === 'keypress') return 'swallow'
  }
  if (e.type !== 'keydown' || e.altKey) return 'pass'
  if (mod && key === 'c' && (hasSelection || e.shiftKey)) return 'copy'
  if (mod && key === 'v') return 'paste'
  if (e.shiftKey && !mod && key === 'insert') return 'paste'
  return 'pass'
}
