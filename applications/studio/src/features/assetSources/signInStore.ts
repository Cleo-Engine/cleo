import { useSyncExternalStore } from 'react'
import type { AssetSource } from './types'

// The sign-in prompt of an asset source whose downloads need an account (sourceAccounts.ts): a download asks for
// it and waits; SourceSignInModal, mounted once in Editor, shows it and answers. Kept outside React so a download
// running in any hook can ask. One prompt at a time: a second download asking for the same source while the first
// is waiting shares its answer.

export interface SignInPrompt {
  readonly source: AssetSource
  /** `missing`: nobody is signed in; `rejected`: the source refused the token it had. */
  readonly reason: 'missing' | 'rejected'
}

interface Pending extends SignInPrompt {
  readonly answer: Promise<boolean>
  resolve(signedIn: boolean): void
}

let current: Pending | null = null
const queue: Pending[] = []
const listeners = new Set<() => void>()

function changed() {
  for (const l of [...listeners]) l()
}

function next() {
  current = queue.shift() ?? null
  changed()
}

/** Ask the user to sign in to `source`. Resolves to whether they did. */
export function requestSignIn(source: AssetSource, reason: 'missing' | 'rejected'): Promise<boolean> {
  const same = [current, ...queue].find(p => p?.source.id === source.id)
  if (same) return same.answer
  let resolve!: (signedIn: boolean) => void
  const answer = new Promise<boolean>(r => { resolve = r })
  queue.push({ source, reason, answer, resolve })
  if (!current) next()
  return answer
}

/**
 * Take back the prompt for `sourceId` (the download that asked was cancelled): every download waiting on it is told
 * no one signed in.
 */
export function withdrawSignIn(sourceId: string): void {
  if (current?.source.id === sourceId) { answerSignIn(false); return }
  const i = queue.findIndex(p => p.source.id === sourceId)
  if (i >= 0) queue.splice(i, 1)[0].resolve(false)
}

/** Answer the prompt showing: whether the user signed in. */
export function answerSignIn(signedIn: boolean): void {
  const p = current
  if (!p) return
  p.resolve(signedIn)
  next()
}

/** The prompt showing, or null. */
export function currentSignInPrompt(): SignInPrompt | null {
  return current
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useSignInPrompt(): SignInPrompt | null {
  return useSyncExternalStore(subscribe, currentSignInPrompt, currentSignInPrompt)
}
