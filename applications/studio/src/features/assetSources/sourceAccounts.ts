import { useSyncExternalStore } from 'react'
import { SignInRequiredError, isSignInRequired, type AssetSource, type SourceCredentials, type SourceUser } from './types'
import { requestSignIn, withdrawSignIn } from './signInStore'

// The accounts the user has signed in to asset sources with (AssetSource.account): the token each source's site
// gave them, kept on THIS computer only. It never goes into the project (whose files travel: a shared or published
// project must not carry anyone's key), into an asset's provenance, or into the log.
//
// Where it is kept:
// - in the desktop app, in the main process (desktop/sourceTokens.js), encrypted with the operating system's key
//   store (Electron's safeStorage). Where there is none (Linux without a keyring), the token lives only in memory
//   until Studio closes, and the user signs in again next time;
// - in a browser, in this origin's localStorage: readable by any script running on the page, which the docs say.
// Who it belongs to (the name the browser's account button shows) is not a secret and is kept in localStorage in
// both, so the button can say who is signed in before the token itself is read.

const TOKENS_KEY = 'cleo_studio_source_tokens_v1'
const ACCOUNTS_KEY = 'cleo_studio_source_accounts_v1'

/** The desktop app's token store (preload.js `cleoDesktop.sourceTokens`). */
interface DesktopTokenStore {
  get(id: string): Promise<string | null>
  set(id: string, token: string): Promise<{ ok: boolean; persistent: boolean; error?: string }>
  clear(id: string): Promise<unknown>
}

const desktopStore = (): DesktopTokenStore | undefined =>
  (globalThis as { cleoDesktop?: { sourceTokens?: DesktopTokenStore } }).cleoDesktop?.sourceTokens

const storage = (): Storage | undefined => {
  try { return globalThis.localStorage } catch { return undefined }
}

function readJson<T>(key: string): Partial<Record<string, T>> {
  try {
    const raw = storage()?.getItem(key)
    const parsed = raw ? JSON.parse(raw) : {}
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch { return {} }
}

function writeJson(key: string, value: object): void {
  try { storage()?.setItem(key, JSON.stringify(value)) } catch { /* full or blocked: the token stays in memory */ }
}

/** Tokens read this session, by source id (null: looked for, none). */
const tokens = new Map<string, string | null>()
let users: Partial<Record<string, SourceUser>> = readJson<SourceUser>(ACCOUNTS_KEY)
const listeners = new Set<() => void>()

function changed() {
  for (const l of [...listeners]) l()
}

const isUser = (u: unknown): u is SourceUser => !!u && typeof (u as SourceUser).name === 'string'

/** The token the user signed in to `sourceId` with on this computer, or null. */
export async function sourceToken(sourceId: string): Promise<string | null> {
  if (tokens.has(sourceId)) return tokens.get(sourceId) ?? null
  let token: string | null = null
  const desktop = desktopStore()
  if (desktop) {
    try { token = await desktop.get(sourceId) } catch { token = null }
  } else {
    const stored = readJson<string>(TOKENS_KEY)[sourceId]
    token = typeof stored === 'string' && stored ? stored : null
  }
  tokens.set(sourceId, token)
  if (!token && users[sourceId]) forgetUser(sourceId)
  return token
}

/** Who is signed in to `sourceId` on this computer, as last verified, or null. */
export function signedInUser(sourceId: string): SourceUser | null {
  const u = users[sourceId]
  return isUser(u) ? u : null
}

function forgetUser(sourceId: string) {
  const { [sourceId]: _gone, ...rest } = users
  users = rest
  writeJson(ACCOUNTS_KEY, users)
  changed()
}

/**
 * Check `token` with the source and keep it: resolves to who it belongs to, rejects (keeping nothing) when the
 * source refuses it or cannot be reached.
 */
export async function signIn(source: AssetSource, token: string, signal?: AbortSignal): Promise<SourceUser> {
  if (!source.account) throw new Error(`${source.name} has no accounts`)
  const clean = token.trim()
  if (!clean) throw new Error(`Paste your ${source.account.tokenLabel}.`)
  const user = await source.account.verify(clean, signal)
  const desktop = desktopStore()
  if (desktop) {
    // Not kept on disk when the system has no key store: only for this session.
    const saved = await desktop.set(source.id, clean).catch(() => ({ ok: false, persistent: false }))
    if (!saved.ok && saved.persistent) throw new Error('The token could not be kept on this computer.')
  } else {
    writeJson(TOKENS_KEY, { ...readJson<string>(TOKENS_KEY), [source.id]: clean })
  }
  tokens.set(source.id, clean)
  users = { ...users, [source.id]: user }
  writeJson(ACCOUNTS_KEY, users)
  changed()
  return user
}

/** Forget the token and the account of `sourceId` on this computer. */
export async function signOut(sourceId: string): Promise<void> {
  tokens.set(sourceId, null)
  const desktop = desktopStore()
  if (desktop) await desktop.clear(sourceId).catch(() => undefined)
  else {
    const { [sourceId]: _gone, ...rest } = readJson<string>(TOKENS_KEY)
    writeJson(TOKENS_KEY, rest)
  }
  forgetUser(sourceId)
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Who is signed in to `sourceId`, re-rendering on a sign-in or out. */
export function useSourceAccount(sourceId: string): SourceUser | null {
  return useSyncExternalStore(subscribe, () => signedInUser(sourceId), () => signedInUser(sourceId))
}

/** The error a sign-in the user declined rejects with: an abort, so the download it was for counts as cancelled. */
const notSignedIn = () => new DOMException('Not signed in', 'AbortError')

/**
 * Run `run` (a download) with the user's credentials for `source`. With no token yet, the user is asked to sign in
 * first; a token the source refuses is forgotten and the user asked again, once. A source without accounts runs
 * with none. Declining to sign in rejects with an AbortError whose message is 'Not signed in'; `signal` aborting
 * while the sign-in is asked for takes the question back. With `prompt: false` (a caller acting for the user, the
 * AI agent) nobody is asked: it rejects with a SignInRequiredError instead.
 */
export async function withSourceCredentials<T>(
  source: AssetSource,
  run: (credentials?: SourceCredentials) => Promise<T>,
  signal?: AbortSignal,
  options: { prompt?: boolean } = {},
): Promise<T> {
  if (!source.account) return run(undefined)
  const ask = async (reason: 'missing' | 'rejected'): Promise<string> => {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    if (options.prompt === false) throw new SignInRequiredError(source.id, reason)
    const onAbort = () => withdrawSignIn(source.id)
    signal?.addEventListener('abort', onAbort, { once: true })
    let signedIn: boolean
    try { signedIn = await requestSignIn(source, reason) } finally { signal?.removeEventListener('abort', onAbort) }
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    if (!signedIn) throw notSignedIn()
    const token = await sourceToken(source.id)
    if (!token) throw notSignedIn()
    return token
  }
  const token = (await sourceToken(source.id)) ?? await ask('missing')
  try {
    return await run({ token })
  } catch (e) {
    if (!isSignInRequired(e)) throw e
    await signOut(source.id)
    return run({ token: await ask(e.reason) })
  }
}

/** For tests: forget what this session read. */
export function resetSourceAccountsForTests(): void {
  tokens.clear()
  users = readJson<SourceUser>(ACCOUNTS_KEY)
  changed()
}
