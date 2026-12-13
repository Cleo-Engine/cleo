import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  resetSourceAccountsForTests, signIn, signOut, signedInUser, sourceToken, withSourceCredentials,
} from '../src/features/assetSources/sourceAccounts'
import { answerSignIn, currentSignInPrompt } from '../src/features/assetSources/signInStore'
import { SignInRequiredError, type AssetSource } from '../src/features/assetSources/types'
import { variantLabel } from '../src/features/assetSources/variants'
import { countLabel, hasMore } from '../src/features/assetSources/paging'

// The accounts Studio signs in to asset sources with: the token is kept per computer (here a browser's
// localStorage, or the desktop app's encrypted store), never in the project; a download without one asks for the
// sign-in, and a refused one is forgotten and asked for again, once.

class MemoryStorage {
  data = new Map<string, string>()
  getItem(k: string) { return this.data.get(k) ?? null }
  setItem(k: string, v: string) { this.data.set(k, v) }
  removeItem(k: string) { this.data.delete(k) }
}

const source = (verify = vi.fn(async (token: string) => {
  if (token !== 'good' && token !== 'newer') throw new SignInRequiredError('test-src', 'rejected')
  return { name: 'maker' }
})) => ({
  id: 'test-src', name: 'Test', account: { tokenLabel: 'API token', tokenPageUrl: 'https://example.com/token', verify },
}) as unknown as AssetSource

/** Answer the next sign-in prompt by signing in with `token` (or declining, with null). */
function answerNext(token: string | null) {
  const wait = setInterval(() => {
    const prompt = currentSignInPrompt()
    if (!prompt) return
    clearInterval(wait)
    if (token === null) { answerSignIn(false); return }
    void signIn(prompt.source, token).then(() => answerSignIn(true), () => answerSignIn(false))
  }, 1)
}

let storage: MemoryStorage
beforeEach(() => {
  storage = new MemoryStorage()
  vi.stubGlobal('localStorage', storage)
  resetSourceAccountsForTests()
})
afterEach(() => vi.unstubAllGlobals())

describe('signing in to a source', () => {
  it('checks the token, keeps it on this computer and says who is signed in', async () => {
    const s = source()
    await expect(signIn(s, '  ')).rejects.toThrow(/Paste your API token/)
    await expect(signIn(s, 'bad')).rejects.toBeInstanceOf(SignInRequiredError)
    expect(await sourceToken('test-src')).toBeNull()
    expect(await signIn(s, ' good ')).toEqual({ name: 'maker' })
    expect(await sourceToken('test-src')).toBe('good')
    expect(signedInUser('test-src')).toEqual({ name: 'maker' })
    expect(JSON.parse(storage.getItem('cleo_studio_source_tokens_v1')!)).toEqual({ 'test-src': 'good' })
    // A new session reads it back.
    resetSourceAccountsForTests()
    expect(await sourceToken('test-src')).toBe('good')
    await signOut('test-src')
    expect(await sourceToken('test-src')).toBeNull()
    expect(signedInUser('test-src')).toBeNull()
    expect(JSON.parse(storage.getItem('cleo_studio_source_tokens_v1')!)).toEqual({})
  })

  it('uses the desktop store where there is one, holding the token for the session when it cannot keep it', async () => {
    const kept = new Map<string, string>()
    const desktop = {
      get: vi.fn(async (id: string) => kept.get(id) ?? null),
      set: vi.fn(async () => ({ ok: false, persistent: false })),
      clear: vi.fn(async (id: string) => kept.delete(id)),
    }
    vi.stubGlobal('cleoDesktop', { sourceTokens: desktop })
    await signIn(source(), 'good')
    expect(desktop.set).toHaveBeenCalledWith('test-src', 'good')
    expect(storage.getItem('cleo_studio_source_tokens_v1')).toBeNull()
    expect(await sourceToken('test-src')).toBe('good')
    // Studio closed: nothing was kept, so nobody is signed in.
    resetSourceAccountsForTests()
    expect(await sourceToken('test-src')).toBeNull()
    expect(signedInUser('test-src')).toBeNull()
  })
})

describe('a download that needs an account', () => {
  it('runs with no credentials for a source without accounts', async () => {
    const run = vi.fn(async (c?: { token: string }) => c)
    expect(await withSourceCredentials({ id: 'free' } as AssetSource, run)).toBeUndefined()
  })

  it('asks for the sign-in when there is no token, and runs with it', async () => {
    const s = source()
    answerNext('good')
    const run = vi.fn(async (c?: { token: string }) => c?.token)
    expect(await withSourceCredentials(s, run)).toBe('good')
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('counts a declined sign-in as cancelled', async () => {
    answerNext(null)
    const e = await withSourceCredentials(source(), async () => 'ran').catch(err => err)
    expect(e).toMatchObject({ name: 'AbortError', message: 'Not signed in' })
  })

  it('takes the question back when the download is cancelled while it waits', async () => {
    const abort = new AbortController()
    const run = vi.fn(async () => 'ran')
    const waiting = withSourceCredentials(source(), run, abort.signal).catch(err => err)
    await new Promise(r => setTimeout(r, 5))
    expect(currentSignInPrompt()?.source.id).toBe('test-src')
    abort.abort()
    expect(await waiting).toMatchObject({ name: 'AbortError', message: 'Aborted' })
    expect(currentSignInPrompt()).toBeNull()
    expect(run).not.toHaveBeenCalled()
  })

  it('forgets a token the source refuses, asks again and tries once more', async () => {
    const s = source()
    await signIn(s, 'good')
    answerNext('newer')
    const run = vi.fn(async (c?: { token: string }) => {
      if (c?.token === 'good') throw new SignInRequiredError('test-src', 'rejected')
      return c?.token
    })
    expect(await withSourceCredentials(s, run)).toBe('newer')
    expect(run).toHaveBeenCalledTimes(2)
    expect(await sourceToken('test-src')).toBe('newer')
  })
})

describe('the browser chrome', () => {
  it('names variants', () => {
    expect(variantLabel('2k')).toBe('2K')
    expect(variantLabel('original')).toBe('Original')
    expect(variantLabel('Custom-1')).toBe('Custom-1')
  })

  it('pages by the total, or by whether more follow', () => {
    expect(hasMore(120, { total: 300 })).toBe(true)
    expect(hasMore(300, { total: 300 })).toBe(false)
    expect(hasMore(48, { more: true })).toBe(true)
    expect(hasMore(48, {})).toBe(false)
    expect(countLabel(120, 1234, true)).toBe('1,234 assets')
    expect(countLabel(96, undefined, true)).toBe('96+ assets')
    expect(countLabel(1, undefined, false)).toBe('1 asset')
  })
})
