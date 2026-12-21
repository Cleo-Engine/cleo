import { useState, useSyncExternalStore } from 'react'
import { Button } from '@cleo/app-kit/ui/Button'
import { cn } from '@cleo/app-kit/ui/cn'
import { CloseIcon } from '@cleo/app-kit/ui/icons'
import { Popover } from '@cleo/app-kit/ui/Popover'
import { JOINED_DIVIDER_CLASS, JOINED_GROUP_CLASS } from '@cleo/app-kit/ui/SegmentedControl'
import AgentTerminalView from './AgentTerminalView'
import ConversationButton, { SessionTitle } from './ConversationPicker'
import { panelActions, panelStore } from './panelStore'
import { showsSignIn, terminalFor, type TerminalSnapshot } from './terminalStore'
import { AGENT_PROVIDER_IDS, agentDock, effectiveProvider, type AgentProviderId } from './agentDock'
import { AGENT_PROVIDERS } from './providers'
import { ChevronDownIcon, CurrentIcon, NewChatIcon, StopSessionIcon } from './chatIcons'
import { agentBridge } from '../agentBridge/bridgeClient'
import { showsCompanionCard } from '../agentBridge/CompanionCard'
import type { AgentViewProps } from '../addons/types'

// The Agent window: a dock panel (layout/DockLayout.tsx), up in every mode and in Play while it is open. At its top,
// the agent it shows (one per agent addon that runs: Claude Code, Codex), then that agent's conversation, and one
// strip of its conversations (a chevron), New session and Stop; below, the agent itself in a terminal (AgentTerminalView). Each agent is the user's own CLI,
// hosted by the agent host and signed in with the user's own account; it works on the project through the Cleo MCP
// tools, each edit one undo step. Every agent keeps running while another one is shown.

/** A button of the header's joined strip. */
const ITEM = 'flex items-center justify-center w-[26px] h-[22px] text-muted hover:text-fg hover:bg-control disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-muted disabled:cursor-default'

/** The status dot of a session, and what it says. */
function sessionState(t: TerminalSnapshot, linkError: string | null, panelLinkError: boolean): { dot: string; state: string } {
  const term = t.term
  const card = showsCompanionCard()
  const ready = t.link === 'ready'
  const dot = panelLinkError && !card ? 'bg-danger' : card || t.link === 'not-allowed' ? 'bg-dim' : !ready ? 'bg-dim animate-pulse' : term?.running ? 'bg-success-fg' : 'bg-dim'
  const state = card ? 'Not linked to the Cleo Companion' : t.link === 'not-allowed' ? 'Not allowed for this Studio' : t.link === 'outdated' ? 'The agent host is out of date'
    : panelLinkError ? (linkError ?? 'No agent host') : !ready ? 'Connecting to the agent host' : term?.running ? (term.busy ? 'Working' : 'Running')
    : term?.login?.running ? 'Signing in' : showsSignIn(term) ? 'Signed out' : 'Not running'
  return { dot, state }
}

export default function AgentPanel({ providers }: AgentViewProps) {
  const dock = useSyncExternalStore(agentDock.subscribe, agentDock.getSnapshot)
  const provider = effectiveProvider(providers, dock.selected)
  if (!provider) return <div className='m-auto text-ui-sm text-dim'>No agent addon is on.</div>
  return <AgentWindow key={provider} provider={provider} providers={providers} />
}

function AgentWindow({ provider, providers }: { provider: AgentProviderId; providers: readonly AgentProviderId[] }) {
  const s = useSyncExternalStore(panelStore.subscribe, panelStore.getSnapshot)
  const { store, actions } = terminalFor(provider)
  const t = useSyncExternalStore(store.subscribe, store.getSnapshot)
  // Re-rendered with the link: whether the Cleo Companion's card stands in for the terminal depends on it.
  useSyncExternalStore(agentBridge.subscribe, agentBridge.getSnapshot)
  const agent = AGENT_PROVIDERS[provider]

  const term = t.term
  const program = term?.program ?? term?.claude ?? null
  const { dot, state } = sessionState(t, s.linkError, s.link === 'error')
  const about = [
    (t.title ?? t.picked) ? `${t.title ?? t.picked}\n` : null,
    `${program?.version ? `${agent.tool} ${program.version}` : agent.tool}: ${state.toLowerCase()}`,
    program?.path ?? null,
    term?.cwd ? `Started in ${term.cwd}` : null,
    agent.signIn,
    'Shift+Enter or Shift+Space starts a new line; Enter sends. Ctrl+wheel over the terminal zooms its text.',
  ].filter(Boolean).join('\n')

  return (
    <section className='flex flex-col h-full w-full min-h-0 bg-surface text-ui'>
      <div className='flex items-center gap-1.5 h-[32px] pl-1.5 pr-1.5 border-b border-border-subtle bg-surface-sunken shrink-0'>
        <ProviderSelector provider={provider} providers={providers} />
        <SessionTitle provider={provider} about={about} />
        <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', dot)} title={state} />
        <div className='ml-auto flex items-center gap-1 shrink-0'>
          <div className={JOINED_GROUP_CLASS}>
            <ConversationButton key={provider} provider={provider} className={ITEM} />
            <button type='button' className={cn(ITEM, JOINED_DIVIDER_CLASS)}
              title={showsSignIn(term) ? `Sign in to ${agent.tool} first` : `New session: end the running one and start a fresh ${agent.tool}`}
              disabled={t.link !== 'ready' || !term?.available || showsSignIn(term)} onClick={() => actions.restart()}>
              <span className='w-3.5 h-3.5'><NewChatIcon /></span>
            </button>
            <button type='button' className={cn(ITEM, JOINED_DIVIDER_CLASS)} title={`Stop ${agent.tool} (the conversation is kept: Continue last, or the conversations list, picks it up)`}
              disabled={!term?.running} onClick={() => actions.stop()}>
              <span className='w-3.5 h-3.5'><StopSessionIcon /></span>
            </button>
          </div>
          <Button variant='ghost' size='icon' className='p-1' title='Close the window (the agents keep running)' onClick={() => panelActions.setOpen(false)}>
            <span className='block w-3.5 h-3.5'><CloseIcon /></span>
          </Button>
        </div>
      </div>

      <AgentTerminalView key={provider} provider={provider} />
    </section>
  )
}

/**
 * The agent the window shows: its mark and name, the chevron in the same segment. The menu lists every agent, the
 * ones whose addon is off greyed with where to turn them on; each one that runs keeps running when another is shown.
 */
function ProviderSelector({ provider, providers }: { provider: AgentProviderId; providers: readonly AgentProviderId[] }) {
  const [open, setOpen] = useState(false)
  const agent = AGENT_PROVIDERS[provider]
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      title={`${agent.name} (${agent.tool}). Click to show another agent: each keeps running while another is shown.`}
      rootClassName='shrink-0'
      triggerClassName='flex items-center gap-1.5 h-[24px] pl-1.5 pr-1 rounded border border-border-subtle bg-surface hover:bg-control'
      className='p-1'
      trigger={
        <>
          <span className='w-3.5 h-3.5 shrink-0'><agent.Icon /></span>
          <span className='font-semibold text-fg'>{agent.name}</span>
          <span className='w-3 h-3 shrink-0 text-muted'><ChevronDownIcon /></span>
        </>
      }
    >
      <div className='w-[240px] flex flex-col'>
        {AGENT_PROVIDER_IDS.map(id => (
          <ProviderRow key={id} id={id} current={id === provider} on={providers.includes(id)}
            onPick={() => { setOpen(false); if (id !== provider) panelActions.select(id) }} />
        ))}
      </div>
    </Popover>
  )
}

function ProviderRow({ id, current, on, onPick }: { id: AgentProviderId; current: boolean; on: boolean; onPick: () => void }) {
  const agent = AGENT_PROVIDERS[id]
  const { store } = terminalFor(id)
  const t = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const running = !!t.term?.running
  const tip = !on ? `Turn the ${agent.name} addon on in Project ▸ Addons to use ${agent.tool} here.`
    : current ? `${agent.tool} is the agent shown.`
    : `Show ${agent.tool}${running ? ' (running)' : ''}.`
  return (
    <button type='button' disabled={!on} title={tip} onClick={onPick}
      className={cn('w-full flex items-center gap-2 px-2 py-1.5 rounded text-left hover:bg-control disabled:opacity-45 disabled:hover:bg-transparent disabled:cursor-default',
        current && 'bg-primary/15')}>
      <span className='w-4 h-4 shrink-0'><agent.Icon /></span>
      <span className='min-w-0 flex-1 flex flex-col'>
        <span className={cn('text-ui truncate', current ? 'text-primary' : 'text-fg')}>{agent.name}</span>
        <span className='text-ui-xs text-dim truncate'>{!on ? `${agent.detail} · addon off` : showsSignIn(t.term) ? `${agent.detail} · signed out` : agent.detail}</span>
      </span>
      {running && <span className={cn('w-1.5 h-1.5 rounded-full shrink-0 bg-success-fg', t.term?.busy && 'animate-pulse')} title={t.term?.busy ? 'Working' : 'Running'} />}
      {current && <span className='w-3.5 h-3.5 shrink-0 text-primary'><CurrentIcon /></span>}
    </button>
  )
}

/** The menu-bar button that opens and closes the Agent window: the mark and name of the agent it shows. */
export function AgentToggle({ providers }: AgentViewProps) {
  const dock = useSyncExternalStore(agentDock.subscribe, agentDock.getSnapshot)
  const provider = effectiveProvider(providers, dock.selected)
  if (!provider) return null
  const agent = AGENT_PROVIDERS[provider]
  return (
    <Button variant='subtle' size='sm' className='h-[25px]' active={dock.open}
      title={`${dock.open ? 'Close' : 'Open'} the Agent window: build, script and test with ${agent.tool}`}
      onClick={() => panelActions.toggle()}>
      <span className='w-3.5 h-3.5'><agent.Icon /></span> {agent.name}
    </Button>
  )
}
