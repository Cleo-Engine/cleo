import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { agentDock, effectiveProvider } from '../src/features/agentChat/agentDock'
import { codexSessionTitle, eventProvider, sessionTitle, terminalFor } from '../src/features/agentChat/terminalStore'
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
