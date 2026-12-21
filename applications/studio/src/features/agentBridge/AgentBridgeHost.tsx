import { useEffect, useRef } from 'react'
import { useCleoEngine } from '../EngineContext'
import { useHistory } from '../HistoryContext'
import { useSourceIngest } from '../assetSources/useSourceIngest'
import { APP_VERSION } from '../../version'
import { agentBridge } from './bridgeClient'
import { CONCURRENT_METHODS, projectInfo, runCommand, type BridgeHost } from './commands'
import { attachAgentLogs } from './agentLogs'
import { keepAgentHost } from './agentHost'
import { activeAddons } from '../addons/dependencies'
import { AGENT_PROVIDER_IDS } from '../agentChat/agentDock'

/**
 * Hands the agent bridge (bridgeClient.ts) Studio to act on. Renders nothing. Mounted by the MCP server
 * addon (./addon.tsx) in Studio's background slot, below HistoryProvider, so a command reaches the engine
 * context AND the undo stack.
 *
 * The host is a ref refreshed on every render, read at call time: a command must see the libraries and
 * the play state as they are when it runs, not as they were when the link opened.
 *
 * The link runs while the MCP server addon is on, Agent window or not: it starts the agent host (agentHost.ts)
 * and links to it, so an agent in a terminal or an IDE reaches the open project as the window's do. Turning
 * the addon off unmounts this and closes the link; Studio then makes no call to the agent host at all.
 */
export default function AgentBridgeHost() {
  const engine = useCleoEngine()
  const history = useHistory()
  const ingest = useSourceIngest()
  const hostRef = useRef<BridgeHost>({ engine, history, ingest })
  hostRef.current = { engine, history, ingest }
  // Read when the link says hello: the Cleo Companion offers the terminal in its question only to a Studio whose
  // project has an agent addon on (Claude Code, Codex).
  const { projectSettings, projectSettingsReady } = engine
  const agentsOn = activeAddons(projectSettings.addons.enabled).flatMap(a => a.agent ? [a.agent] : [])
  const agentsOff = AGENT_PROVIDER_IDS.filter(id => !agentsOn.includes(id))
  const wantRef = useRef(agentsOn.length > 0)
  wantRef.current = agentsOn.length > 0

  useEffect(() => {
    attachAgentLogs()
    agentBridge.setHost(
      (method, params, signal, progress) => runCommand(method, params, () => hostRef.current, signal, progress),
      async () => ({
        app: 'cleo-studio',
        version: APP_VERSION,
        origin: location.origin,
        desktop: typeof (window as any).cleoDesktop === 'object',
        project: await projectInfo(),
        want: wantRef.current ? ['terminal'] : [],
      }),
      CONCURRENT_METHODS,
    )
    agentBridge.start()
    const release = keepAgentHost()
    return () => { release(); agentBridge.setHost(null); agentBridge.stop() }
  }, [])

  // An agent's session outlives the project it was started in (the agent host runs it, and its addon leaves it
  // running when a project closes, so the next one's window carries on). A project with that addon off must not
  // have it working on it unseen: once linked, it is stopped. Its conversation stays saved.
  const offKey = agentsOff.join('|')
  useEffect(() => {
    if (!projectSettingsReady || !offKey) return
    const off = offKey.split('|')
    let stoppedOn = -1
    const stopOnLink = () => {
      const b = agentBridge.getSnapshot()
      if (b.state !== 'connected' || b.link === stoppedOn || !b.capabilities.includes('terminal')) return
      stoppedOn = b.link
      // A host that runs Claude Code alone takes a frame without a provider as Claude Code's: send Codex's only
      // where there is one.
      for (const provider of off) if (provider === 'claude' || b.capabilities.includes('agents')) agentBridge.sendTerm('stop', { provider })
    }
    stopOnLink()
    return agentBridge.subscribe(stopOnLink)
  }, [projectSettingsReady, offKey])

  return null
}
