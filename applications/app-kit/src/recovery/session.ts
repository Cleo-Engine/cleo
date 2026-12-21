// Who wrote a recovery copy, and whether that writer is still alive.
//
// Studio and the Creator keep copies of unsaved work so a crash or an accidental reload does not lose it. A
// copy left behind by a page that is GONE is work to bring back; a copy whose page is still open (a second
// window on the same project) is that page's own, still being edited, and must be left alone.
//
// "Still open" is a Web Lock each page holds for its whole life under its session id: the browser releases
// it when the page goes, crash included, with no code of ours having to run.

export const RECOVERY_LOCK_PREFIX = 'cleo-recovery:'

let sessionId: string | null = null

function newId(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto
  if (c?.randomUUID) return c.randomUUID()
  return `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
}

/** This page's session id, made (and its lock taken) on first use. */
export function recoverySessionId(): string {
  if (sessionId) return sessionId
  sessionId = newId()
  const locks: LockManager | undefined = typeof navigator !== 'undefined' ? navigator.locks : undefined
  // Held until the page goes: the callback's promise never settles.
  if (locks) void locks.request(RECOVERY_LOCK_PREFIX + sessionId, () => new Promise<void>(() => {})).catch(() => {})
  return sessionId
}

/**
 * The sessions whose pages are open right now, or null where the browser cannot say (no Locks API) — then
 * every copy not written by this page counts as left behind.
 */
export async function liveRecoverySessions(): Promise<Set<string> | null> {
  const locks: LockManager | undefined = typeof navigator !== 'undefined' ? navigator.locks : undefined
  if (!locks?.query) return null
  try {
    const snapshot = await locks.query()
    const live = new Set<string>()
    for (const lock of [...(snapshot.held ?? []), ...(snapshot.pending ?? [])]) {
      if (lock.name?.startsWith(RECOVERY_LOCK_PREFIX)) live.add(lock.name.slice(RECOVERY_LOCK_PREFIX.length))
    }
    return live
  } catch {
    return null
  }
}

/**
 * Whether a copy written by `session` is this page's to bring back: its own, or one whose page is gone. A copy
 * another open page is still keeping is not.
 */
export function isRecoverable(session: string, mine: string, live: Set<string> | null): boolean {
  if (session === mine) return true
  return !live || !live.has(session)
}

/** Tests only: forget the session, as a fresh page load would. */
export function resetRecoverySessionForTests(): void {
  sessionId = null
}
