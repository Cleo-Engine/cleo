import { useEffect, useRef, useState } from 'react'
import { Button, ExternalLinkIcon, Modal, ModalFooter, ModalHeader, cn, controlClass } from '@cleo/app-kit/ui'
import { answerSignIn, useSignInPrompt } from './signInStore'
import { signIn } from './sourceAccounts'
import { isSignInRequired } from './types'

// The sign-in an asset source's download asks for (signInStore.ts): the user pastes the token the source's site
// gives them, Studio checks it with the source and keeps it on this computer (sourceAccounts.ts). Mounted once in
// Editor; shows only while a prompt is waiting.

export default function SourceSignInModal() {
  const prompt = useSignInPrompt()
  if (!prompt) return null
  // Keyed by source: a new prompt starts with an empty field.
  return <SignInForm key={`${prompt.source.id}:${prompt.reason}`} />
}

function SignInForm() {
  const prompt = useSignInPrompt()
  const [token, setToken] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const abortRef = useRef<AbortController | null>(null)
  useEffect(() => () => abortRef.current?.abort(), [])
  if (!prompt) return null
  const { source, reason } = prompt
  const account = source.account
  if (!account) return null

  const cancel = () => { abortRef.current?.abort(); answerSignIn(false) }
  const submit = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    const abort = new AbortController()
    abortRef.current = abort
    try {
      await signIn(source, token, abort.signal)
      answerSignIn(true)
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') return
      setError(isSignInRequired(e)
        ? `${source.name} did not accept this ${account.tokenLabel}. Copy it again from its page.`
        : (e as Error)?.message ?? String(e))
    } finally {
      if (!abort.signal.aborted) setBusy(false)
    }
  }

  return (
    <Modal onClose={cancel} className='w-[420px]'>
      <ModalHeader title={`Sign in to ${source.name}`} doc='studio/asset-sources#signing-in' />
      <form className='px-4 py-3 flex flex-col gap-2 text-ui text-fg' onSubmit={e => { e.preventDefault(); void submit() }}>
        <p className='text-muted'>
          {reason === 'rejected' ? `${source.name} no longer accepts the ${account.tokenLabel} Studio had. ` : ''}
          Downloading from {source.name} needs your {account.tokenLabel}. Studio keeps it on this computer only, never
          in the project.
        </p>
        <a href={account.tokenPageUrl} target='_blank' rel='noreferrer noopener'
          className='inline-flex items-center gap-1 self-start text-highlight hover:underline'>
          Get your {account.tokenLabel} on {source.name}
          <span className='w-3.5 h-3.5'><ExternalLinkIcon /></span>
        </a>
        {/* A password field: the token is a key to the user's account, not something to show over a shoulder. */}
        <input type='password' value={token} onChange={e => setToken(e.target.value)} autoFocus autoComplete='off' spellCheck={false}
          placeholder={account.tokenLabel} aria-label={account.tokenLabel} disabled={busy} className={cn(controlClass, 'w-full')} />
        {error && <div className='text-ui-sm text-danger-fg'>{error}</div>}
        <button type='submit' hidden />
      </form>
      <ModalFooter>
        <Button onClick={cancel}>Cancel</Button>
        <Button variant='success' className='font-semibold' disabled={busy || !token.trim()} onClick={() => { void submit() }}>
          {busy ? 'Checking…' : 'Sign in'}
        </Button>
      </ModalFooter>
    </Modal>
  )
}
