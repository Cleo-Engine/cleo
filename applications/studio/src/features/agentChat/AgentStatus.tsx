import { useSyncExternalStore } from 'react'
import { StatusItem } from '@cleo/app-kit/ui/StatusBar'
import { cn } from '@cleo/app-kit/ui/cn'
import { panelActions } from './panelStore'
import { terminalFor } from './terminalStore'
import { agentDock } from './agentDock'
import { AGENT_PROVIDERS } from './providers'
import type { AgentProviderId } from './agentDock'
import type { AgentViewProps } from '../addons/types'

// The agents in the bottom bar: each agent whose session runs, and whether it is working on a turn, seen even while the
// Agent window is closed or shows the other agent. A click shows that agent in the window (opening it). An agent with
// no session says nothing.

function AgentStatusItem({ provider }: { provider: AgentProviderId }) {
  const terminal = terminalFor(provider)
  const t = useSyncExternalStore(terminal.store.subscribe, terminal.store.getSnapshot)
  const dock = useSyncExternalStore(agentDock.subscribe, agentDock.getSnapshot)
  // Only while linked: the last state a dropped link left behind is not news about the agent.
  if (t.link !== 'ready' || !t.term?.running) return null
  const agent = AGENT_PROVIDERS[provider]
  const busy = !!t.term.busy
  const about = t.title ?? t.picked
  const shown = dock.open && dock.selected === provider
  const title = `${agent.tool} is ${busy ? 'working on a turn' : 'waiting for you'}${about ? `: ${about}` : ''}.`
    + (shown ? '' : ' Click to show it in the Agent window.')
  return (
    <StatusItem icon={<agent.Icon />} title={title} aria-label={title} className={cn(busy && 'text-fg')}
      onClick={() => { panelActions.select(provider); if (!dock.open) panelActions.setOpen(true) }}>
      <span className={cn('w-1.5 h-1.5 rounded-full', busy ? 'bg-highlight animate-pulse' : 'bg-success-fg')} />
      {busy ? `${agent.name} working` : agent.name}
    </StatusItem>
  )
}

/** The bottom bar's agents: one item per agent addon that runs (AgentContribution.Status). */
export default function AgentStatus({ providers }: AgentViewProps) {
  return <>{providers.map(p => <AgentStatusItem key={p} provider={p} />)}</>
}
