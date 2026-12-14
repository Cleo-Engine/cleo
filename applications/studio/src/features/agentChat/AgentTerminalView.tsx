import { useEffect, useRef, useSyncExternalStore } from 'react'
import { Terminal, type ITheme } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebglAddon } from '@xterm/addon-webgl'
import '@xterm/xterm/css/xterm.css'
import { Button } from '@cleo/app-kit/ui/Button'
import { cn } from '@cleo/app-kit/ui/cn'
import { JOINED_DIVIDER_CLASS, JOINED_GROUP_CLASS } from '@cleo/app-kit/ui/SegmentedControl'
import { tokenHex } from '@cleo/app-kit/utils/cssTokens'
import { clamp } from '@cleo/app-kit/utils/math'
import { panelActions, panelStore } from './panelStore'
import { agentBridge } from '../agentBridge/bridgeClient'
import CompanionCard, { showsCompanionCard } from '../agentBridge/CompanionCard'
import { NEWLINE, showsSignIn, terminalFor, terminalKeyAction, type TerminalActions, type TerminalSink } from './terminalStore'
import LoginScreen from './LoginScreen'
import { AGENT_PROVIDERS } from './providers'
import type { AgentProviderId } from './agentDock'
import { ChatIcon, ContinueIcon, NewChatIcon } from './chatIcons'

// An agent itself, in a terminal in the Agent window. The agent host runs the user's own agent CLI (Claude Code,
// Codex) in a pseudo-terminal; this draws it (xterm.js) and sends the keys back. Each agent signs in through its own
// login, so it runs on the user's own plan, and it gets the `cleo` MCP tools for the open project.

const FONT = 'ui-monospace, "Cascadia Mono", "Cascadia Code", Consolas, "SF Mono", Menlo, monospace'

/** The text size, which Ctrl+wheel over a terminal changes; one for every agent, remembered across sessions. */
const FONT_KEY = 'cleo_agent_chat_font_size'
const FONT_MIN = 9, FONT_MAX = 20, FONT_DEFAULT = 12
/**
 * Line spacing on the GPU renderer, which draws box and block characters itself so the agents' frames and
 * logos stay joined. The DOM renderer, the fallback, draws them with the font, which leaves a gap between
 * rows at any spacing above 1.
 */
const GPU_LINE_HEIGHT = 1.15

/**
 * The 16 terminal colours: VS Code's dark terminal palette. The agents draw most of their screens in exact colours;
 * these are for what they leave to the terminal (their ANSI themes, the output of commands).
 */
const ANSI: ITheme = {
  black: '#000000', red: '#cd3131', green: '#0dbc79', yellow: '#e5e510',
  blue: '#2472c8', magenta: '#bc3fbc', cyan: '#11a8cd', white: '#e5e5e5',
  brightBlack: '#666666', brightRed: '#f14c4c', brightGreen: '#23d18b', brightYellow: '#f5f543',
  brightBlue: '#3b8eea', brightMagenta: '#d670d6', brightCyan: '#29b8db', brightWhite: '#e5e5e5',
}

/**
 * One agent's terminal for the page's lifetime. It moves into the window while the window shows that agent; the
 * host keeps the session, so hiding it only stops the drawing.
 */
interface View {
  term: Terminal
  fit: FitAddon
  gpu: WebglAddon | null
  holder: HTMLDivElement
  sink: TerminalSink
  /** Fits the terminal to the window again; set while the window shows it. */
  refitShown: (() => void) | null
}
const views = new Map<AgentProviderId, View>()

function readFontSize(): number {
  try {
    const n = Number(localStorage.getItem(FONT_KEY))
    return Number.isInteger(n) && n >= FONT_MIN && n <= FONT_MAX ? n : FONT_DEFAULT
  } catch { return FONT_DEFAULT }
}

/** Studio's colours (read when used: the stylesheet is not there yet when this module loads). */
function theme(): ITheme {
  return {
    background: tokenHex('--surface'), foreground: tokenHex('--text'),
    cursor: tokenHex('--text'), cursorAccent: tokenHex('--surface'),
    selectionBackground: tokenHex('--primary', 0.45), selectionInactiveBackground: tokenHex('--primary', 0.25),
    scrollbarSliderBackground: tokenHex('--control-hover', 0.45),
    scrollbarSliderHoverBackground: tokenHex('--control-hover', 0.75),
    scrollbarSliderActiveBackground: tokenHex('--text-dim', 0.6),
    ...ANSI,
  }
}

/**
 * Draw on the GPU where WebGL is there; fall back to the DOM renderer if it is not, or once it is lost.
 * The terminal is made with the GPU's line spacing, so the renderer measures its rows with it from the start:
 * a fit taken before a late change of spacing sizes the screen for more rows than show, and its top rows
 * end up scrolled out of sight.
 */
function drawOnGpu(view: View) {
  try {
    const addon = new WebglAddon()
    addon.onContextLoss(() => dropGpu(view))
    view.term.loadAddon(addon)
    view.gpu = addon
  } catch {
    dropGpu(view)
  }
}

function dropGpu(view: View) {
  try { view.gpu?.dispose() } catch { /* already gone with its context */ }
  view.gpu = null
  view.term.options.lineHeight = 1
  view.refitShown?.()
}

function viewFor(provider: AgentProviderId, actions: TerminalActions): View {
  const known = views.get(provider)
  if (known) return known
  const holder = document.createElement('div')
  holder.style.width = '100%'
  holder.style.height = '100%'
  const t = new Terminal({
    fontFamily: FONT, fontSize: readFontSize(), lineHeight: GPU_LINE_HEIGHT, letterSpacing: 0,
    cursorBlink: true, scrollback: 10000, allowProposedApi: true, theme: theme(),
    // The agents print links as OSC 8 hyperlinks (FORCE_HYPERLINK in the host).
    linkHandler: { activate: (_e, uri) => { if (/^https?:\/\//i.test(uri)) window.open(uri, '_blank', 'noopener,noreferrer') } },
  })
  const fit = new FitAddon()
  t.loadAddon(fit)
  const view: View = {
    term: t, fit, gpu: null, holder, refitShown: null,
    sink: {
      reset(data) { t.reset(); if (data) t.write(data) },
      write(data) { t.write(data) },
      size() { return { cols: t.cols, rows: t.rows } },
      configure(s) {
        if (s.windowsBuild) t.options.windowsPty = { backend: 'conpty', buildNumber: s.windowsBuild }
      },
    },
  }
  t.onData(d => actions.input(d))
  t.onTitleChange(title => actions.setTitle(title))
  t.attachCustomKeyEventHandler(e => {
    const action = terminalKeyAction(e, t.hasSelection())
    // A new line in the agent's prompt. Cancelling the keydown also stops the keypress and input events the
    // browser would follow it with, which xterm would send as a plain Enter or space.
    if (action === 'newline') {
      e.preventDefault()
      actions.input(NEWLINE)
      return false
    }
    if (action === 'swallow') { e.preventDefault(); return false }
    if (action === 'copy') {
      const text = t.getSelection()
      if (text) void navigator.clipboard?.writeText(text).catch(() => {})
      t.clearSelection()
      return false
    }
    // Left to the browser, whose paste event xterm turns into one bracketed paste.
    if (action === 'paste') return false
    return true
  })
  views.set(provider, view)
  return view
}

/** Put the agent's terminal into `container`, opening it there the first time. */
function showIn(view: View, container: HTMLElement) {
  container.appendChild(view.holder)
  if (!view.term.element) {
    view.term.open(view.holder)
    drawOnGpu(view)
  }
}

/** A card over the terminal while there is nothing to type to: starting, not installed, no link. */
function Notice({ tone = 'info', busy, title, children }: { tone?: 'info' | 'error'; busy?: boolean; title?: string; children: React.ReactNode }) {
  return (
    <div className='absolute inset-0 flex items-center justify-center p-6 bg-surface/95'>
      <div className={cn('w-full max-w-[320px] rounded-md border p-4 flex flex-col items-center text-center gap-2.5',
        tone === 'error' ? 'border-danger-border bg-danger/10' : 'border-border-subtle bg-surface-raised')}>
        <span className={cn('relative w-7 h-7', tone === 'error' ? 'text-danger-fg' : 'text-highlight')}>
          <ChatIcon />
          {busy && <span className='absolute -inset-1.5 rounded-full border-2 border-highlight/25 border-t-highlight animate-spin' />}
        </span>
        {title && <div className='text-ui-lg font-semibold text-fg'>{title}</div>}
        <div className={cn('flex flex-col items-center gap-2.5 text-ui-sm leading-relaxed', tone === 'error' ? 'text-danger-fg' : 'text-muted')}>
          {children}
        </div>
      </div>
    </div>
  )
}

export default function AgentTerminalView({ provider }: { provider: AgentProviderId }) {
  const ref = useRef<HTMLDivElement>(null)
  const { store, actions } = terminalFor(provider)
  const agent = AGENT_PROVIDERS[provider]
  const t = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const panel = useSyncExternalStore(panelStore.subscribe, panelStore.getSnapshot)
  const bridge = useSyncExternalStore(agentBridge.subscribe, agentBridge.getSnapshot)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const view = viewFor(provider, actions)
    showIn(view, el)
    const xt = view.term
    xt.options.theme = theme()
    let last = ''
    const fitNow = () => {
      if (el.clientWidth < 40 || el.clientHeight < 40) return
      try { view.fit.fit() } catch { return }
      const size = `${xt.cols}x${xt.rows}`
      if (size !== last) { last = size; actions.resize(xt.cols, xt.rows) }
    }
    // Again a frame later: a change of text size or renderer reaches the cell size the fit reads only when
    // the terminal next draws.
    const refit = () => { fitNow(); requestAnimationFrame(fitNow) }
    view.refitShown = refit
    const observer = new ResizeObserver(fitNow)
    observer.observe(el)
    refit()
    // Ctrl+wheel over the terminal zooms its text, as in an IDE's terminal (and not the whole page).
    let wheel = 0
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      e.stopPropagation()
      wheel += e.deltaY
      if (Math.abs(wheel) < 40) return
      const size = clamp((xt.options.fontSize ?? FONT_DEFAULT) + (wheel < 0 ? 1 : -1), FONT_MIN, FONT_MAX)
      wheel = 0
      if (size === xt.options.fontSize) return
      try { localStorage.setItem(FONT_KEY, String(size)) } catch { /* private mode */ }
      // Every agent's terminal takes the size: one text size for the window.
      for (const v of views.values()) v.term.options.fontSize = size
      refit()
    }
    el.addEventListener('wheel', onWheel, { capture: true, passive: false })
    actions.registerSink(view.sink)
    xt.focus()
    return () => {
      observer.disconnect()
      el.removeEventListener('wheel', onWheel, { capture: true })
      if (view.refitShown === refit) view.refitShown = null
      actions.registerSink(null)
      view.holder.remove()
    }
  }, [provider, actions])

  const s = t.term
  let notice: React.ReactNode = null
  if (showsCompanionCard()) {
    notice = (
      <Notice title='Cleo Companion' busy={bridge.state === 'approval'}>
        <div className='text-left w-full'><CompanionCard /></div>
      </Notice>
    )
  } else if (t.link === 'not-allowed') {
    notice = (
      <Notice title={`${agent.tool} is not allowed here`}>
        <div>
          {bridge.asking ? 'The Cleo Companion is asking whether this Studio may run the agents on this computer.'
            : `You let this Studio into the Cleo Companion without the agents. ${agent.tool} can read and change files and run commands on this computer.`}
        </div>
        {!bridge.asking && <Button size='sm' variant='primary' onClick={() => agentBridge.askTerminal()}>Allow the agents</Button>}
        {bridge.refused && !bridge.asking && <div>The companion said no. You can also allow it from the companion's tray.</div>}
      </Notice>
    )
  } else if (panel.link === 'error') {
    notice = (
      <Notice tone='error' title='No agent host'>
        <div>{panel.linkError ?? 'Could not reach the agent host.'}</div>
        <Button size='sm' onClick={() => panelActions.retry(provider)}>Retry</Button>
      </Notice>
    )
  } else if (t.link === 'outdated') {
    notice = (
      <Notice title='Agent host out of date'>
        <div>Studio is linked to an MCP server that cannot host {agent.tool} (an older agent host, or a standalone server).</div>
        <Button size='sm' variant='primary' onClick={() => panelActions.retry(provider)}>Start the agent host</Button>
      </Notice>
    )
  } else if (t.link !== 'ready' || !s) {
    notice = <Notice busy><div>Starting the agent host…</div></Notice>
  } else if (s.problem?.code === 'not-installed') {
    notice = <Notice tone='error' title='Agent package not installed'><div>{s.problem.message}</div></Notice>
  } else if (!s.available) {
    notice = (
      <Notice title={`${agent.tool} is not installed`}>
        <div>{agent.install}</div>
        <a href={agent.setupUrl} target='_blank' rel='noopener noreferrer' className='text-highlight underline-offset-2 hover:underline'>How to install {agent.tool}</a>
        <Button size='sm' variant='primary' onClick={() => actions.start()}>Check again</Button>
      </Notice>
    )
  } else if (showsSignIn(s)) {
    // Signed out: its sign-in screen, not the agent's own sign-in prompts in the terminal.
    notice = <LoginScreen provider={provider} term={s} actions={actions} />
  } else if (s.auth?.state === 'checking' && !s.running && !s.started) {
    notice = <Notice busy><div>Checking whether {agent.tool} is signed in…</div></Notice>
  }

  const stopped = !notice && s && !s.running
  // A host that follows conversations says whether the last one is saved; an older one continues the folder's
  // latest (--continue), whatever it is.
  const canContinue = s?.resumable !== false
  const segment = 'flex items-center gap-1.5 px-2.5 h-[24px] text-ui hover:bg-control disabled:opacity-50 disabled:cursor-default'
  return (
    <div className='flex-1 min-h-0 flex flex-col'>
      {/* The terminal draws here: the padding keeps its text off the window's edges, and the frame lights up
          while it has the keys. `isolate` keeps the terminal's own layers (its link layer, its scrollbar: raised
          with z-index) inside it, under the notices and the sign-in screen drawn over it, which take the clicks. */}
      <div className='relative flex-1 min-h-0 bg-surface ring-inset focus-within:ring-1 focus-within:ring-primary/40'>
        <div ref={ref} className='absolute inset-0 isolate pl-2.5 pr-1 pt-2 pb-1 text-fg' onMouseDown={() => views.get(provider)?.term.focus()} />
        {notice}
      </div>
      {stopped && (
        <div className='shrink-0 border-t border-border-subtle bg-surface-sunken px-2.5 py-2 flex items-center gap-2 text-ui-sm'>
          <span className={cn('min-w-0 truncate', s.problem ? 'text-danger-fg' : 'text-muted')}>
            {s.problem ? s.problem.message : s.started ? `${agent.tool} exited${s.exitCode !== null ? ` (code ${s.exitCode})` : ''}.` : `${agent.tool} is not running.`}
          </span>
          <div className={cn('ml-auto shrink-0', JOINED_GROUP_CLASS)}>
            <button type='button' className={cn(segment, 'bg-primary/25 text-fg hover:bg-primary/40')} onClick={() => actions.start()}
              title={`Start a fresh ${agent.tool} session`}>
              <span className='w-3.5 h-3.5'><NewChatIcon /></span>New session
            </button>
            <button type='button' className={cn(segment, JOINED_DIVIDER_CLASS, 'text-fg')} onClick={() => actions.start({ resume: true })}
              disabled={!canContinue}
              title={canContinue ? 'Pick up the conversation this window was on' : 'Nothing was said in the last session, so there is nothing to pick up'}>
              <span className='w-3.5 h-3.5'><ContinueIcon /></span>Continue last
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
