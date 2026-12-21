import { useEffect, useState } from 'react'
import { Button } from '@cleo/app-kit/ui/Button'
import { cn } from '@cleo/app-kit/ui/cn'
import { TextInput } from '@cleo/app-kit/ui/inputs'
import { AGENT_PROVIDERS } from './providers'
import type { AgentProviderId } from './agentDock'
import type { TerminalActions, TerminalState } from './terminalStore'

// An agent's sign-in screen, over its terminal while it is signed out (terminalStore showsSignIn). Each button runs
// the agent's own login (the agent host's `login` op: `claude auth login`, `codex login`), which opens the browser
// and finishes the sign-in itself; the agent starts once it is signed in. Studio never sees a password or a token:
// only the sign-in page's address, to offer it again, and a code from that page when the login asks for one.

/** How often the screen asks whether the agent was signed in elsewhere (another editor, a terminal) meanwhile. */
const WATCH_MS = 5000

/**
 * While the screen waits on the user (not on a sign-in it started), ask the agent quietly every few seconds, and at
 * once when Studio comes back to the front, whether it is signed in now: a sign-in made elsewhere ends the screen
 * and starts the agent without a click. Not while Studio is hidden.
 */
function useSignInWatch(actions: TerminalActions, active: boolean) {
  useEffect(() => {
    if (!active) return
    const ask = () => { if (document.visibilityState === 'visible') actions.checkAuth({ quiet: true }) }
    const timer = window.setInterval(ask, WATCH_MS)
    window.addEventListener('focus', ask)
    document.addEventListener('visibilitychange', ask)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', ask)
      document.removeEventListener('visibilitychange', ask)
    }
  }, [actions, active])
}

export default function LoginScreen({ provider, term, actions }: { provider: AgentProviderId; term: TerminalState; actions: TerminalActions }) {
  const agent = AGENT_PROVIDERS[provider]
  const login = term.login ?? null
  const checking = term.auth?.state === 'checking'
  useSignInWatch(actions, !login?.running)
  return (
    <div className='absolute inset-0 overflow-y-auto bg-surface/95'>
      <div className='min-h-full flex items-center justify-center p-6'>
        <div className='w-full max-w-[340px] rounded-md border border-border-subtle bg-surface-raised p-5 flex flex-col items-center text-center gap-3'>
          <span className='w-9 h-9 text-fg'><agent.Icon /></span>
          <div className='text-ui-lg font-semibold text-fg'>Sign in to {agent.tool}</div>
          <div className='text-ui-sm leading-relaxed text-muted'>
            {agent.tool} runs here on your own account. Sign in once, in your browser, and it stays signed in.
          </div>
          {login?.running
            ? <Waiting provider={provider} url={login.url} needsCode={login.needsCode} actions={actions} />
            : (
              <>
                {login?.error && (
                  <div className='w-full rounded border border-danger-border bg-danger/10 px-2.5 py-1.5 text-ui-sm text-danger-fg text-left break-words'>
                    {login.error}
                  </div>
                )}
                <div className='w-full flex flex-col gap-1.5'>
                  {agent.signInMethods.map((m, i) => (
                    <Button key={m.id} variant={i === 0 ? 'primary' : 'default'} size='lg' disabled={checking}
                      className='w-full flex-col items-start gap-0 text-left' title={`Sign in to ${agent.tool}: ${m.label.toLowerCase()}. It opens your browser.`}
                      onClick={() => actions.login(m.id)}>
                      <span className='text-ui font-semibold'>{m.label}</span>
                      <span className={cn('text-ui-xs font-normal', i === 0 ? 'text-fg/80' : 'text-muted')}>{m.detail}</span>
                    </Button>
                  ))}
                </div>
                <div className='text-ui-xs leading-relaxed text-dim'><Note text={agent.signInNote} /></div>
              </>
            )}
          <div className='w-full border-t border-border-subtle pt-2.5 flex flex-col items-center gap-1 text-ui-xs leading-relaxed text-dim'>
            <span>{agent.tool} signs in on its own: Cleo never sees your password or tokens.</span>
            {!login?.running && (
              <Button variant='link' size='sm' disabled={checking} onClick={() => actions.checkAuth()}
                title={`Ask ${agent.tool} again whether it is signed in (after signing in elsewhere, in a terminal)`}>
                {checking ? 'Checking…' : 'Check again'}
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

/** A note, its "quoted" commands set as code that never breaks across lines. */
function Note({ text }: { text: string }) {
  return <>{text.split(/("[^"]+")/).map((part, i) => /^".+"$/.test(part)
    ? <code key={i} className='font-mono whitespace-nowrap text-muted'>{part.slice(1, -1)}</code>
    : part)}</>
}

/** A sign-in under way: finished in the browser; the page again, and a code from it when the login asks for one. */
function Waiting({ provider, url, needsCode, actions }: { provider: AgentProviderId; url: string | null; needsCode: boolean; actions: TerminalActions }) {
  const agent = AGENT_PROVIDERS[provider]
  const [code, setCode] = useState('')
  const [copied, setCopied] = useState(false)
  const submit = () => {
    if (!code.trim()) return
    actions.loginCode(code)
    setCode('')
  }
  return (
    <div className='w-full flex flex-col items-center gap-2.5'>
      <span className='w-6 h-6 rounded-full border-2 border-highlight/25 border-t-highlight animate-spin' />
      <div className='text-ui-sm text-fg'>Finish signing in in your browser.</div>
      {url
        ? (
          <div className='flex items-center gap-1.5'>
            <Button size='sm' title={url} onClick={() => window.open(url, '_blank', 'noopener,noreferrer')}>Open the sign-in page</Button>
            <Button size='sm' variant='ghost' title='Copy the sign-in page address'
              onClick={() => { void navigator.clipboard?.writeText(url).then(() => setCopied(true), () => {}) }}>
              {copied ? 'Copied' : 'Copy link'}
            </Button>
          </div>
        )
        : <div className='text-ui-xs text-dim'>Waiting for {agent.tool} to open the sign-in page…</div>}
      {needsCode && (
        <form className='w-full flex flex-col gap-1 text-left' onSubmit={e => { e.preventDefault(); submit() }}>
          <label className='text-ui-xs text-muted' htmlFor={`agent-login-code-${provider}`}>If the page shows a code, paste it here</label>
          <div className='flex items-center gap-1.5'>
            <TextInput id={`agent-login-code-${provider}`} value={code} onChange={setCode} autoComplete='off' spellCheck={false}
              placeholder='Code from the sign-in page' />
            <Button type='submit' size='sm' variant='primary' disabled={!code.trim()}>Submit</Button>
          </div>
        </form>
      )}
      <Button size='sm' variant='ghost' onClick={() => actions.cancelLogin()}>Cancel</Button>
    </div>
  )
}
