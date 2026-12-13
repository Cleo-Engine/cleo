import { useEffect } from 'react'
import { AccountIcon, ExternalLinkIcon, Popover, SignOutIcon, cn } from '@cleo/app-kit/ui'
import { requestSignIn } from './signInStore'
import { signOut, sourceToken, useSourceAccount } from './sourceAccounts'
import type { AssetSource } from './types'

// The browser toolbar's account button, for a source whose downloads need the user's own account: signed out, it
// asks for the sign-in; signed in, it says as whom and opens a small panel with the profile link and Sign out.

export default function SourceAccountButton({ source }: { source: AssetSource }) {
  const user = useSourceAccount(source.id)
  // The name is remembered apart from the token: read the token once, so a name whose token is gone (a desktop
  // with no key store, restarted) is dropped and the button says signed out.
  useEffect(() => { void sourceToken(source.id) }, [source.id])

  const button = 'flex items-center justify-center w-[26px] h-[22px] rounded text-muted hover:text-fg hover:bg-control'
  if (!user) {
    return (
      <button type='button' className={button} title={`Sign in to ${source.name} to download`} aria-label={`Sign in to ${source.name}`}
        onClick={() => { void requestSignIn(source, 'missing') }}>
        <span className='w-4 h-4'><AccountIcon /></span>
      </button>
    )
  }
  const name = user.displayName && user.displayName !== user.name ? `${user.displayName} (${user.name})` : user.name
  return (
    <Popover align='right' title={`Signed in to ${source.name} as ${name}`} triggerClassName={cn(button, 'text-success')}
      trigger={<span className='inline-flex w-4 h-4'><AccountIcon /></span>}
      className='p-2 w-[220px]'>
      {close => (
        <div className='flex items-center gap-2 text-ui-sm'>
          <span className='flex-1 min-w-0 truncate text-fg' title={name}>{name}</span>
          {user.profileUrl && (
            <button type='button' className='w-5 h-5 text-dim hover:text-fg' title={`Open your page on ${source.name}`}
              aria-label={`Open your page on ${source.name}`} onClick={() => window.open(user.profileUrl, '_blank', 'noopener,noreferrer')}>
              <ExternalLinkIcon />
            </button>
          )}
          <button type='button' className='w-5 h-5 text-dim hover:text-fg' title={`Sign out of ${source.name} on this computer`}
            aria-label={`Sign out of ${source.name}`} onClick={() => { close(); void signOut(source.id) }}>
            <SignOutIcon />
          </button>
        </div>
      )}
    </Popover>
  )
}
