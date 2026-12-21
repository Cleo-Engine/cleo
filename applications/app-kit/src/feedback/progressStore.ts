import { clamp } from '../utils/math';
// The shared progress store (Studio's and the Creator's): one place every long operation reports to, rendered by
// ProgressWindow. Lives outside React because producers are not all components.
//
// The snapshot must stay immutable and be replaced only on a real change: `useSyncExternalStore`
// compares by reference, so a fresh array per call spins forever.

export type StepStatus =
  | 'pending'   // not started
  | 'running'   // being worked on
  | 'paused'    // waiting on a human, not on work (the import's review modal); the bar stalls
  | 'done'
  | 'failed'
  | 'skipped'   // cancelled, or never reached

export interface TaskStep {
  name: string
  status: StepStatus
  /** What is happening to this step right now, or what it produced. */
  detail?: string
  error?: string
  /** 0..1 within this step. Defaults from `status` when absent — see stepFraction. */
  progress?: number
}

export interface Task {
  id: string
  title: string
  steps: TaskStep[]
  running: boolean
  cancelled: boolean
  cancellable: boolean
  /** No meaningful fraction to show (a single opaque operation) — the window shows a moving bar. */
  indeterminate: boolean
  /** Put away into the bottom bar's Tasks item: the popup does not show its card until it is restored. */
  minimized: boolean
  /** The kind of work it is, when the same work comes back on its own (StartTaskOptions.group). */
  group?: string
}

export interface TaskHandle {
  readonly id: string
  /** True once the user has asked to cancel. Owners poll this at a safe point and stop. */
  readonly cancelled: boolean
  setStep(index: number, patch: Partial<TaskStep>): void
  addStep(step: TaskStep): number
  setTitle(title: string): void
  /** Mark the run over. The window keeps the card up if anything failed/skipped, else self-dismisses. */
  finish(): void
}

export interface StartTaskOptions {
  title: string
  /** One row per unit of work. Names only — statuses default to 'pending'. */
  steps: Array<string | TaskStep>
  cancellable?: boolean
  indeterminate?: boolean
  /** Called when the user hits Cancel, in addition to flipping `handle.cancelled`. */
  onCancel?: () => void
  /**
   * The kind of work, for work that comes back on its own (the engine's shader builds, its GI captures): once a task
   * of a group is minimized, the next ones of that group start minimized too, until one is restored. Work the user
   * starts has none, so its card opens each time.
   */
  group?: string
}

/** How far through a step is, for the overall bar. A settled step counts as complete either way. */
export function stepFraction(step: TaskStep): number {
  if (step.progress !== undefined) return clamp(step.progress, 0, 1)
  switch (step.status) {
    case 'done':
    case 'failed':
    case 'skipped': return 1
    case 'running': return 0.5
    case 'paused': return 0.5
    default: return 0
  }
}

/** 0..1 across a whole task. Steps are weighted equally. */
export function taskFraction(task: Task): number {
  if (!task.steps.length) return task.running ? 0 : 1
  return task.steps.reduce((sum, s) => sum + stepFraction(s), 0) / task.steps.length
}

export const isSettled = (s: StepStatus): boolean => s === 'done' || s === 'failed' || s === 'skipped'

// ---------------------------------------------------------------------------------------------------

const AUTO_DISMISS_MS = 1500

let tasks: Task[] = []
let snapshot: readonly Task[] = tasks
const listeners = new Set<() => void>()
const cancelHandlers = new Map<string, () => void>()
/** The groups whose next tasks start minimized: one of them was minimized last (for this run of the app). */
const minimizedGroups = new Set<string>()
let nextId = 1

function publish(): void {
  snapshot = tasks
  for (const listener of listeners) listener()
}

/** Replace one task immutably. No-ops (and does not publish) if the task is already gone. */
function patch(id: string, fn: (task: Task) => Task): void {
  const index = tasks.findIndex(t => t.id === id)
  if (index === -1) return
  const next = tasks.slice()
  next[index] = fn(tasks[index])
  tasks = next
  publish()
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function getSnapshot(): readonly Task[] {
  return snapshot
}

export function startTask(options: StartTaskOptions): TaskHandle {
  const id = `task-${nextId++}`
  const task: Task = {
    id,
    title: options.title,
    steps: options.steps.map(s => (typeof s === 'string' ? { name: s, status: 'pending' as StepStatus } : s)),
    running: true,
    cancelled: false,
    cancellable: !!options.cancellable,
    indeterminate: !!options.indeterminate,
    minimized: !!options.group && minimizedGroups.has(options.group),
    ...(options.group ? { group: options.group } : {}),
  }
  if (options.onCancel) cancelHandlers.set(id, options.onCancel)

  tasks = [...tasks, task]
  publish()

  const handle: TaskHandle = {
    id,
    get cancelled() {
      return tasks.find(t => t.id === id)?.cancelled ?? false
    },
    setStep(index, stepPatch) {
      patch(id, t => {
        if (index < 0 || index >= t.steps.length) return t
        const steps = t.steps.slice()
        steps[index] = { ...steps[index], ...stepPatch }
        return { ...t, steps }
      })
    },
    addStep(step) {
      let index = -1
      patch(id, t => {
        index = t.steps.length
        return { ...t, steps: [...t.steps, step] }
      })
      return index
    },
    setTitle(title) {
      patch(id, t => ({ ...t, title }))
    },
    finish() {
      let clean = false
      patch(id, t => {
        clean = t.steps.every(s => s.status === 'done')
        return { ...t, running: false }
      })
      cancelHandlers.delete(id)

      // If anything failed or was skipped the card stays up until the user closes it.
      if (clean) {
        setTimeout(() => {
          const t = tasks.find(x => x.id === id)
          if (t && !t.running) dismissTask(id)
        }, AUTO_DISMISS_MS)
      }
    },
  }

  return handle
}

export function cancelTask(id: string): void {
  // Fire only on the transition into cancelled: onCancel has side effects (the import settles its review
  // modal with it) and must not run twice.
  const task = tasks.find(t => t.id === id)
  if (!task || task.cancelled) return

  patch(id, t => ({ ...t, cancelled: true }))
  cancelHandlers.get(id)?.()
}

export function dismissTask(id: string): void {
  if (!tasks.some(t => t.id === id)) return
  tasks = tasks.filter(t => t.id !== id)
  cancelHandlers.delete(id)
  publish()
}

/** Remember (or forget) that `task`'s group was put away, so its next tasks start the same way. */
function noteGroup(task: Task | undefined, minimized: boolean): void {
  if (!task?.group) return
  if (minimized) minimizedGroups.add(task.group)
  else minimizedGroups.delete(task.group)
}

/** Put a card away into the bottom bar. Its work goes on; done, it goes away as it would have. */
export function minimizeTask(id: string): void {
  const task = tasks.find(t => t.id === id)
  noteGroup(task, true)
  if (!task || task.minimized) return
  patch(id, t => ({ ...t, minimized: true }))
}

/** Bring a minimized card back into the popup. */
export function restoreTask(id: string): void {
  const task = tasks.find(t => t.id === id)
  noteGroup(task, false)
  if (!task || !task.minimized) return
  patch(id, t => ({ ...t, minimized: false }))
}

/** Minimize every card, or restore every one (the bottom bar's Tasks item). Publishes once. */
export function setAllMinimized(minimized: boolean): void {
  for (const t of tasks) noteGroup(t, minimized)
  if (tasks.every(t => t.minimized === minimized)) return
  tasks = tasks.map(t => (t.minimized === minimized ? t : { ...t, minimized }))
  publish()
}

/** Forget every remembered group (the tests). */
export function resetMinimizedGroups(): void {
  minimizedGroups.clear()
}
