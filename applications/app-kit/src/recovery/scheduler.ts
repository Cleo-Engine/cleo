// When to take a recovery copy of an open document.
//
// A copy has to be recent enough that a crash loses seconds, not minutes, and cheap enough that nobody
// notices it being taken. Serializing a large scene is neither free nor sliceable, so the copy waits for the
// document to go quiet, never runs back to back, and backs off by what the last one cost:
//
// - quiet: a document is copied once nothing has touched it for `idleMs` (short for light documents, a
//   script or a small asset, longer for heavy ones, a scene or a model);
// - not starved: one edited without pause (a long sculpt) is still copied every `maxWaitMs`;
// - not hogged: copies of one document are at least `max(minIntervalMs, costFactor x last cost)` apart, so
//   one that takes 300 ms runs at most every 7.5 s — about 4% of the time at worst.
//
// The scheduler only decides WHEN; the app's `write` takes the copy and stores it, `remove` deletes it. A
// copy still being taken when the document is dropped (saved, discarded) is deleted again as soon as it
// lands, so a save racing a copy can never bring the copy back.

export type RecoveryWeight = 'light' | 'heavy'

export interface RecoveryClock {
  now(): number
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
  /** Run `fn` when the page is idle (or after `timeoutMs` at the latest). Absent: run at once. */
  idle?(fn: () => void, timeoutMs: number): void
}

export interface RecoverySchedulerOptions {
  /** Take the copy of `key` and store it. */
  write: (key: string) => Promise<void> | void
  /** Delete the stored copy of `key`. */
  remove: (key: string) => Promise<void> | void
  weightOf: (key: string) => RecoveryWeight
  /** While true, copies wait (Play running, a save running, recovery switched off). Polled, not observed. */
  blocked?: () => boolean
  clock?: RecoveryClock
  idleMs?: Partial<Record<RecoveryWeight, number>>
  maxWaitMs?: number
  minIntervalMs?: number
  costFactor?: number
  /** A failed copy is reported here; the document is tried again at its next touch. */
  onError?: (key: string, error: unknown) => void
}

interface Entry {
  /** Touched since its last copy started. */
  stale: boolean
  firstTouch: number
  lastTouch: number
  lastEnd: number
  lastCost: number
  timer: unknown
  running: Promise<void> | null
  generation: number
}

const BLOCKED_RETRY_MS = 500

export const realRecoveryClock: RecoveryClock = {
  now: () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
  idle: (fn, timeoutMs) => {
    const ric = (globalThis as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback
    if (ric) ric(fn, { timeout: timeoutMs })
    else fn()
  },
}

export class RecoveryScheduler {
  private readonly entries = new Map<string, Entry>()
  private readonly clock: RecoveryClock
  private readonly idleMs: Record<RecoveryWeight, number>
  private readonly maxWaitMs: number
  private readonly minIntervalMs: number
  private readonly costFactor: number
  private disposed = false

  constructor(private readonly options: RecoverySchedulerOptions) {
    this.clock = options.clock ?? realRecoveryClock
    this.idleMs = { light: 500, heavy: 1500, ...options.idleMs }
    this.maxWaitMs = options.maxWaitMs ?? 15_000
    this.minIntervalMs = options.minIntervalMs ?? 3_000
    this.costFactor = options.costFactor ?? 25
  }

  /** The document changed: copy it once it settles. */
  touch(key: string): void {
    if (this.disposed) return
    const now = this.clock.now()
    const entry = this.entry(key)
    if (!entry.stale) entry.firstTouch = now
    entry.stale = true
    entry.lastTouch = now
    // One timer per document, re-armed only when it fires: a drag touches dozens of times a second.
    if (entry.timer === null && !entry.running) this.arm(key, entry)
  }

  /** The document's copy is no longer wanted (saved, discarded, closed): forget it and delete the stored one. */
  drop(key: string): Promise<void> {
    const entry = this.entries.get(key)
    if (entry) {
      entry.generation++
      entry.stale = false
      if (entry.timer !== null) this.clock.clearTimeout(entry.timer)
      entry.timer = null
      if (!entry.running) this.entries.delete(key)
    }
    return Promise.resolve(this.options.remove(key))
  }

  /** Whether `key` has edits no stored copy holds yet (waiting, or being copied). */
  isPending(key: string): boolean {
    const entry = this.entries.get(key)
    return !!entry && (entry.stale || !!entry.running)
  }

  /** The documents with edits no stored copy holds yet. */
  pendingKeys(): string[] {
    return [...this.entries].filter(([, e]) => e.stale || e.running).map(([k]) => k)
  }

  /**
   * Copy every waiting document now, ignoring quiet time, spacing and `blocked`, and wait for copies under way:
   * for a page about to go on purpose (a reload, a restart into an update).
   */
  async flushAll(): Promise<void> {
    const runs: Promise<void>[] = []
    for (const [key, entry] of this.entries) {
      if (entry.running) runs.push(entry.running)
      if (entry.stale) {
        if (entry.timer !== null) this.clock.clearTimeout(entry.timer)
        entry.timer = null
        runs.push(entry.running ? entry.running.then(() => this.runNow(key)) : this.runNow(key))
      }
    }
    await Promise.all(runs)
  }

  /** Stop: cancel every timer. Copies under way finish; nothing new starts. */
  dispose(): void {
    this.disposed = true
    for (const entry of this.entries.values()) {
      if (entry.timer !== null) this.clock.clearTimeout(entry.timer)
      entry.timer = null
    }
    this.entries.clear()
  }

  private entry(key: string): Entry {
    let entry = this.entries.get(key)
    if (!entry) {
      entry = { stale: false, firstTouch: 0, lastTouch: 0, lastEnd: -Infinity, lastCost: 0, timer: null, running: null, generation: 0 }
      this.entries.set(key, entry)
    }
    return entry
  }

  /** When `entry` may next be copied. */
  private dueAt(key: string, entry: Entry): number {
    const settled = Math.min(entry.lastTouch + this.idleMs[this.options.weightOf(key)], entry.firstTouch + this.maxWaitMs)
    const spaced = entry.lastEnd + Math.max(this.minIntervalMs, this.costFactor * entry.lastCost)
    return Math.max(settled, spaced)
  }

  private arm(key: string, entry: Entry, delay = Math.max(0, this.dueAt(key, entry) - this.clock.now())): void {
    entry.timer = this.clock.setTimeout(() => this.fire(key), delay)
  }

  private fire(key: string): void {
    const entry = this.entries.get(key)
    if (!entry || this.disposed) return
    entry.timer = null
    if (!entry.stale || entry.running) return
    const wait = this.dueAt(key, entry) - this.clock.now()
    if (wait > 0) { this.arm(key, entry, wait); return }
    if (this.options.blocked?.()) { this.arm(key, entry, BLOCKED_RETRY_MS); return }
    const idle = this.clock.idle
    if (idle) idle(() => { void this.runNow(key) }, 2_000)
    else void this.runNow(key)
  }

  private runNow(key: string): Promise<void> {
    const entry = this.entries.get(key)
    if (!entry || !entry.stale) return Promise.resolve()
    if (entry.running) return entry.running
    entry.stale = false
    const generation = entry.generation
    const start = this.clock.now()
    // Started on a microtask, so `entry.running` is set before any of it runs: a write that throws at once
    // would otherwise clear `running` in `finally` before it was ever assigned, and leave it set for good.
    const run = Promise.resolve().then(async () => {
      try {
        await this.options.write(key)
        // Dropped while being copied: the copy just stored is of work the user saved or threw away.
        if (entry.generation !== generation) await this.options.remove(key)
      } catch (e) {
        // Not retried on a timer (a copy that cannot be taken would retry forever): the next touch tries again.
        this.options.onError?.(key, e)
      } finally {
        const end = this.clock.now()
        entry.lastEnd = end
        entry.lastCost = end - start
        entry.running = null
        if (entry.generation !== generation && !entry.stale) this.entries.delete(key)
        else if (entry.stale && !this.disposed && entry.timer === null) this.arm(key, entry)
      }
    })
    entry.running = run
    return run
  }
}
