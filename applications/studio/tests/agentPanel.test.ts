import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { agentDock, effectiveProvider } from '../src/features/agentChat/agentDock'
import { codexSessionTitle, eventProvider, sessionTitle, showsSignIn, terminalFor } from '../src/features/agentChat/terminalStore'
import { AGENT_PROVIDERS, providerOfAddon } from '../src/features/agentChat/providers'
import { conversationOrigin } from '../src/features/agentChat/conversations'
import { agentBridge } from '../src/features/agentBridge/bridgeClient'
import { BUILT_IN_ADDONS } from '../src/features/addons/registry'
import { PANEL_TITLES } from '../src/features/layout/panelTitles'

// The Agent window: a dock panel showing one of the AI agents the agent addons bring (Claude Code, Codex), picked at
// its top. Every agent runs in a terminal of its own in the agent host, side by side.

// DockLayout is read as source text: importing it pulls in Monaco, which needs a browser window.
const dock = readFileSync(join(__dirname, '../src/features/layout/DockLayout.tsx'), 'utf-8').replace(/\r\n/g, '\n')

describe('which agent the window shows', () => {
  it('shows the one picked while its addon runs, else the first that runs', () => {
    expect(effectiveProvider(['claude', 'codex'], 'codex')).toBe('codex')
    expect(effectiveProvider(['claude'], 'codex')).toBe('claude')
    expect(effectiveProvider(['codex'], 'claude')).toBe('codex')
    expect(effectiveProvider([], 'claude')).toBeNull()
  })

  it('keeps the pick, the open state and the width, telling its readers only of a change', () => {
    let changes = 0
    const off = agentDock.subscribe(() => { changes++ })
    agentDock.select('codex')
    agentDock.select('codex')
    expect(agentDock.getSnapshot().selected).toBe('codex')
    agentDock.setOpen(true)
    expect(agentDock.getSnapshot().open).toBe(true)
    agentDock.setWidth(120)
    expect(agentDock.getSnapshot().width).toBe(300)
    expect(changes).toBe(3)
    off()
    agentDock.setOpen(false)
    agentDock.select('claude')
  })

  it('has one addon per agent, each declaring the agent it brings and needing the MCP server', () => {
    for (const p of Object.values(AGENT_PROVIDERS)) {
      const addon = BUILT_IN_ADDONS.find(a => a.id === p.addonId)!
      expect(addon.agent, p.id).toBe(p.id)
      expect(addon.requires).toEqual(['mcp-server'])
      expect(providerOfAddon(p.addonId)).toBe(p)
    }
    // Codex is opt-in: a new project leaves it off.
    expect(BUILT_IN_ADDONS.find(a => a.id === 'codex')!.defaultOn).toBe(false)
    expect(BUILT_IN_ADDONS.filter(a => a.agent).map(a => a.id)).toEqual(['claude-code', 'codex'])
  })
})

describe('each agent its own terminal', () => {
  afterEach(() => { vi.restoreAllMocks() })

  it('names its agent in every frame it sends', () => {
    const sent: unknown[] = []
    vi.spyOn(agentBridge, 'sendTerm').mockImplementation((op, extra) => { sent.push([op, extra]); return true })
    terminalFor('codex').actions.stop()
    terminalFor('claude').actions.resize(80, 24)
    expect(sent).toEqual([['stop', { provider: 'codex' }], ['resize', { provider: 'claude', cols: 80, rows: 24 }]])
    expect(terminalFor('codex')).toBe(terminalFor('codex'))
  })

  it("takes an event without an agent as Claude Code's, from a host that runs it alone", () => {
    expect(eventProvider({ kind: 'output', provider: 'codex' })).toBe('codex')
    expect(eventProvider({ kind: 'output', provider: 'claude' })).toBe('claude')
    expect(eventProvider({ kind: 'output' })).toBe('claude')
  })

  it("reads each agent's session title from its terminal title", () => {
    expect(sessionTitle('✳ Fix the door')).toBe('Fix the door')
    expect(codexSessionTitle('01a2728f-5f29-71e3-89bc-c896a... | 01a2728f-5f29-71e3-89bc-c896aaf705fa')).toBeNull()
    expect(codexSessionTitle('01a2728f-5f29-71e3-89bc-c896a... | ⠋ | Build a door')).toBe('Build a door')
    expect(codexSessionTitle('C:\\tools\\codex.exe')).toBeNull()
  })

  it("marks a Codex conversation started in VS Code as an IDE's", () => {
    expect(conversationOrigin({ hosted: false, entrypoint: 'codex-vscode' })).toBe('ide')
    expect(conversationOrigin({ hosted: true, entrypoint: 'cli' })).toBe('panel')
  })
})

describe('the Agent window in the dock', () => {
  it('is a Studio panel, titled Agent', () => {
    expect(PANEL_TITLES.agent).toBe('Agent')
    expect(dock).toContain("const AGENT_PANEL = 'agent';")
  })

  it('is never hidden by a mode or by Play: no panel list names it', () => {
    const hidden = dock.slice(dock.indexOf('export function hiddenPanelIds'), dock.indexOf('function usePreviewIsCustom'))
    expect(hidden).not.toMatch(/AGENT_PANEL|'agent'/)
    const lists = dock.slice(dock.indexOf('const OPTIONS_PANELS'), dock.indexOf('const assertViewportLock'))
    expect(lists).not.toMatch(/AGENT_PANEL|'agent'/)
  })

  it('opens as a column of its own at the right edge, and closes when it is closed or no agent addon runs', () => {
    const sync = dock.slice(dock.indexOf('function syncAgentPanel'), dock.indexOf('/** How long a drag must hover'))
    expect(sync).toContain("addPanelAtRootEdge(api, { id: AGENT_PANEL, component: AGENT_PANEL, title: PANEL_TITLES[AGENT_PANEL] }, 'right', agentDock.getSnapshot().width);")
    expect(sync).toContain('if (!wanted) { panel?.api.close(); return; }')
    expect(dock).toContain('const agentWanted = projectSettingsReady ? agentOpen && activeAddons(enabledAddons).some(a => a.agent) : null;')
    // Synced after the tree is sized, in a mode's tree and after Reset Layout.
    expect(dock.match(/syncAgentPanel\(api, agentWantedRef\.current\);/g)).toHaveLength(2)
  })
})

describe('signing an agent in', () => {
  afterEach(() => { vi.restoreAllMocks() })

  /** A bridge linked to a host that signs agents in (or one that does not), on link `link`, recording what is sent. */
  function linked(link: number, capabilities = ['terminal', 'sessions', 'agents', 'login']) {
    const sent: [string, Record<string, unknown>][] = []
    vi.spyOn(agentBridge, 'getSnapshot').mockReturnValue({ ...agentBridge.getSnapshot(), state: 'connected', capabilities, link, grant: null } as any)
    vi.spyOn(agentBridge, 'sendTerm').mockImplementation((op, extra) => { sent.push([op, extra ?? {}]); return true })
    return sent
  }
  const sink = { reset() {}, write() {}, size: () => ({ cols: 90, rows: 30 }), configure() {} }
  const base = { available: true, problem: null, running: false, pid: null, started: false, exitCode: null, cols: 90, rows: 30, cwd: '/w', windowsBuild: null }
  const feed = (provider: 'claude' | 'codex', ev: object) => (terminalFor(provider) as any).onEvent({ provider, ...ev })
  const starts = (sent: [string, Record<string, unknown>][]) => sent.filter(([op]) => op === 'start')

  it('starts an agent only once it says it is signed in: not while it checks, not signed out', () => {
    const sent = linked(9001)
    const { actions } = terminalFor('claude')
    actions.registerSink(sink)
    feed('claude', { kind: 'snapshot', data: '', state: { ...base, auth: { state: 'checking' } } })
    feed('claude', { kind: 'state', ...base, auth: { state: 'signed-out' } })
    expect(starts(sent)).toEqual([])
    feed('claude', { kind: 'state', ...base, auth: { state: 'checking' }, login: { method: 'claudeai', url: null, needsCode: false, error: null, running: true } })
    expect(starts(sent)).toEqual([])
    feed('claude', { kind: 'state', ...base, auth: { state: 'signed-in', method: 'Claude subscription' }, login: null })
    feed('claude', { kind: 'state', ...base, auth: { state: 'signed-in', method: 'Claude subscription' }, login: null })
    expect(starts(sent)).toEqual([['start', { provider: 'claude', cols: 90, rows: 30, auto: true }]])
    actions.registerSink(null)
  })

  it('starts again once signed back in, even on a host that ran a session; an older host starts as it always did', () => {
    const sent = linked(9002)
    const { actions } = terminalFor('codex')
    actions.registerSink(sink)
    feed('codex', { kind: 'snapshot', data: '', state: { ...base, started: true, exitCode: 0, auth: { state: 'signed-out' } } })
    expect(starts(sent)).toEqual([])
    feed('codex', { kind: 'state', ...base, started: true, auth: { state: 'signed-in', method: 'ChatGPT' }, login: null })
    expect(starts(sent)).toEqual([['start', { provider: 'codex', cols: 90, rows: 30, auto: true }]])
    actions.registerSink(null)

    const older = linked(9003, ['terminal', 'sessions', 'agents'])
    actions.registerSink(sink)
    feed('codex', { kind: 'snapshot', data: '', state: { ...base } })
    expect(starts(older)).toEqual([['start', { provider: 'codex', cols: 90, rows: 30, auto: true }]])
    actions.registerSink(null)
  })

  it("sends the sign-in to a host that signs agents in, and nothing to one that does not", () => {
    const sent = linked(9004)
    const { actions } = terminalFor('codex')
    actions.login('chatgpt')
    actions.loginCode('abc')
    actions.cancelLogin()
    actions.checkAuth()
    actions.checkAuth({ quiet: true })
    expect(sent).toEqual([['login', { provider: 'codex', method: 'chatgpt' }], ['login-code', { provider: 'codex', code: 'abc' }],
      ['login-cancel', { provider: 'codex' }], ['auth', { provider: 'codex' }], ['auth', { provider: 'codex', quiet: true }]])
    vi.restoreAllMocks()
    const none = linked(9005, ['terminal', 'sessions', 'agents'])
    actions.login('chatgpt')
    actions.checkAuth()
    expect(none).toEqual([])
  })

  it('shows the sign-in screen while signed out or signing in, never over a running agent', () => {
    expect(showsSignIn({ ...base, auth: { state: 'signed-out' } } as any)).toBe(true)
    expect(showsSignIn({ ...base, auth: { state: 'checking' }, login: { method: 'console', url: null, needsCode: false, error: 'Denied', running: false } } as any)).toBe(true)
    expect(showsSignIn({ ...base, auth: { state: 'unknown' } } as any)).toBe(false)
    expect(showsSignIn({ ...base, running: true, auth: { state: 'signed-out' } } as any)).toBe(false)
    expect(showsSignIn({ ...base } as any)).toBe(false)
    expect(showsSignIn(null)).toBe(false)
  })

  it("offers each agent's own sign-ins, the ones its host runs", () => {
    // applications/mcp/src/terminal.mjs and codexTerminal.mjs `loginArgs` take these ids.
    expect(AGENT_PROVIDERS.claude.signInMethods.map(m => m.id)).toEqual(['claudeai', 'console'])
    expect(AGENT_PROVIDERS.codex.signInMethods.map(m => m.id)).toEqual(['chatgpt'])
    for (const p of Object.values(AGENT_PROVIDERS)) {
      expect(p.signInNote.length).toBeGreaterThan(0)
      for (const m of p.signInMethods) expect(m.label && m.detail).toBeTruthy()
    }
  })
})
