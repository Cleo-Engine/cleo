// Studio's transient notice surface: short, non-blocking messages that used to be window.alert.
//
// Rendered by ToastStack. Lives outside React, like progressStore, so non-component code can raise one.
// Distinct from the two neighbouring surfaces: progress/ProgressWindow reports long operations with
// steps, and logger/DebugOverlay mirrors Logger.debug inside the viewport. A toast is a one-line verdict
// on something the user just did.
//
// The snapshot must stay immutable and be replaced only on a real change: `useSyncExternalStore`
// compares by reference, so a fresh array per call spins forever.

export type ToastTone = 'info' | 'success' | 'warning' | 'error'

/**
 * A button on a notice: a verdict the user can act on from where they read it ("Discard all" on the notice
 * that work was recovered). Running one dismisses the toast.
 */
export interface ToastAction {
  label: string
  run: () => void
}

export interface Toast {
  id: string
  tone: ToastTone
  message: string
  title?: string
  actions?: readonly ToastAction[]
  /** ms until it dismisses itself; 0 means it stays until the user closes it. */
  duration: number
  /** How many times this same notice was raised while it was up — see the dedupe in showToast. */
  count: number
}

export interface ToastInput {
  message: string
  title?: string
  tone?: ToastTone
  duration?: number
  actions?: readonly ToastAction[]
}

/** Beyond this the oldest is dropped: a stack tall enough to hide Studio is worse than no toast. */
const MAX_TOASTS = 4

// An error has no natural read-by time, so it waits for the user. The rest expire.
const DEFAULT_DURATION: Record<ToastTone, number> = {
  info: 3500,
  success: 3500,
  warning: 5000,
  error: 0,
}

let toasts: Toast[] = []
let snapshot: readonly Toast[] = toasts
const listeners = new Set<() => void>()
const timers = new Map<string, ReturnType<typeof setTimeout>>()
let nextId = 1

function publish(): void {
  snapshot = toasts
  for (const listener of listeners) listener()
}

// ---------------------------------------------------------------------------------------------------
// The notices raised lately, kept after their toast is gone: the bottom bar's Recent notices list (NoticesStatus).
// A notice's buttons are not kept; they answer it only while it is up.

/** A notice as the Recent notices list keeps it. */
export interface Notice {
  /** Its toast's id. */
  id: string
  tone: ToastTone
  message: string
  title?: string
  /** When it was raised last (Date.now()). */
  at: number
  /** How many times it was raised while its toast was up. */
  count: number
}

export interface NoticeHistory {
  /** Newest first. */
  notices: readonly Notice[]
  /** Raised since the list was last opened. */
  unread: number
}

/** Beyond this the oldest notice is forgotten. */
export const NOTICE_HISTORY_MAX = 30

let history: NoticeHistory = { notices: [], unread: 0 }
const historyListeners = new Set<() => void>()

function setHistory(next: NoticeHistory): void {
  history = next
  for (const listener of historyListeners) listener()
}

export function subscribeNotices(listener: () => void): () => void {
  historyListeners.add(listener)
  return () => { historyListeners.delete(listener) }
}

export function getNotices(): NoticeHistory {
  return history
}

/** The list was opened: nothing in it is new any more. */
export function markNoticesRead(): void {
  if (history.unread) setHistory({ ...history, unread: 0 })
}

/** Forget every notice. */
export function clearNotices(): void {
  if (history.notices.length || history.unread) setHistory({ notices: [], unread: 0 })
}

function noteRaised(toast: Toast, repeat: boolean): void {
  const at = Date.now()
  if (repeat) {
    const kept = history.notices.find(n => n.id === toast.id)
    if (kept) {
      // A repeat is the same notice again, not a new one: it moves to the top with its count.
      const rest = history.notices.filter(n => n.id !== toast.id)
      setHistory({ notices: [{ ...kept, at, count: toast.count }, ...rest], unread: history.unread })
      return
    }
  }
  const notice: Notice = { id: toast.id, tone: toast.tone, message: toast.message, at, count: toast.count,
    ...(toast.title ? { title: toast.title } : {}) }
  setHistory({ notices: [notice, ...history.notices].slice(0, NOTICE_HISTORY_MAX), unread: history.unread + 1 })
}

function clearTimer(id: string): void {
  const timer = timers.get(id)
  if (timer === undefined) return
  clearTimeout(timer)
  timers.delete(id)
}

function arm(id: string, duration: number): void {
  clearTimer(id)
  if (duration > 0) timers.set(id, setTimeout(() => dismissToast(id), duration))
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function getSnapshot(): readonly Toast[] {
  return snapshot
}

/**
 * Raise a notice. An identical one that is still up is bumped rather than stacked — these fire from
 * validation guards on buttons, and clicking "Add" five times with nothing picked should read "x5", not
 * fill the corner with five copies of one sentence.
 */
export function showToast(input: string | ToastInput): string {
  const options = typeof input === 'string' ? { message: input } : input
  const tone = options.tone ?? 'info'
  const duration = options.duration ?? DEFAULT_DURATION[tone]

  const live = toasts.find(t => t.tone === tone && t.title === options.title && t.message === options.message)
  if (live) {
    const bumped = { ...live, count: live.count + 1, duration }
    toasts = toasts.map(t => (t.id === live.id ? bumped : t))
    publish()
    noteRaised(bumped, true)
    arm(live.id, duration) // the repeat resets the clock, so the count is readable
    return live.id
  }

  const id = `toast-${nextId++}`
  const raised: Toast = {
    id, tone, message: options.message, title: options.title, duration, count: 1,
    ...(options.actions?.length ? { actions: options.actions } : {}),
  }
  const next = [...toasts, raised]
  // Dropping the oldest silently would leak its timer, which then fires against an id that is gone.
  for (const dropped of next.slice(0, Math.max(0, next.length - MAX_TOASTS))) clearTimer(dropped.id)
  toasts = next.slice(-MAX_TOASTS)
  publish()
  noteRaised(raised, false)
  arm(id, duration)
  return id
}

export function dismissToast(id: string): void {
  if (!toasts.some(t => t.id === id)) return
  clearTimer(id)
  toasts = toasts.filter(t => t.id !== id)
  publish()
}

/** Run one of a toast's actions, then take the toast down: the notice has been answered. */
export function runToastAction(id: string, index: number): void {
  const action = toasts.find(t => t.id === id)?.actions?.[index]
  dismissToast(id)
  action?.run()
}

export function clearToasts(): void {
  for (const t of toasts) clearTimer(t.id)
  toasts = []
  publish()
}

/** The call sites' surface: `toast.warning('Pick a texture for the grass billboard.')`. */
export const toast = {
  info: (message: string, options: Omit<ToastInput, 'message' | 'tone'> = {}) =>
    showToast({ ...options, message, tone: 'info' }),
  success: (message: string, options: Omit<ToastInput, 'message' | 'tone'> = {}) =>
    showToast({ ...options, message, tone: 'success' }),
  warning: (message: string, options: Omit<ToastInput, 'message' | 'tone'> = {}) =>
    showToast({ ...options, message, tone: 'warning' }),
  error: (message: string, options: Omit<ToastInput, 'message' | 'tone'> = {}) =>
    showToast({ ...options, message, tone: 'error' }),
}
