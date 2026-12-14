import { useSyncExternalStore } from 'react'
import { getSnapshot, setAllMinimized, subscribe, taskFraction, type Task } from './progressStore'
import { StatusItem, StatusSpinner } from '../ui/StatusBar'
import { CheckCircleIcon, ErrorIcon } from '../ui/icons'
import { cn } from '../ui/cn'

// The bottom bar's Tasks item: the work in the progress popup (ProgressWindow), and the way back to the cards that
// were minimized. One task shows its title and how far it is; several show how many, and their mean. A click brings
// the minimized cards back, or, when every card is showing, puts them all away. Nothing in the popup: nothing here.

export interface TasksSummary {
  /** What the item says: the one task's title, or "3 tasks". */
  label: string
  /** 0..1 across the running tasks, or null when none has a fraction to show (all indeterminate, or none running). */
  fraction: number | null
  running: boolean
  failed: boolean
  /** Cards put away into the bar. */
  minimized: number
  /** A minimized card failed or was cancelled: the bar is where the user will see it. */
  minimizedFailed: boolean
}

const failedTask = (t: Task) => t.steps.some(s => s.status === 'failed')
const cancelledTask = (t: Task) => !t.running && t.steps.some(s => s.status === 'skipped')

/** What the Tasks item shows for these tasks (null: nothing to show). */
export function tasksSummary(tasks: readonly Task[]): TasksSummary | null {
  if (!tasks.length) return null
  const running = tasks.filter(t => t.running)
  const measured = running.filter(t => !t.indeterminate)
  const fraction = measured.length ? measured.reduce((sum, t) => sum + taskFraction(t), 0) / measured.length : null
  const minimized = tasks.filter(t => t.minimized)
  return {
    label: tasks.length === 1 ? tasks[0].title : `${tasks.length} tasks`,
    fraction,
    running: running.length > 0,
    failed: tasks.some(failedTask),
    minimized: minimized.length,
    minimizedFailed: minimized.some(t => failedTask(t) || cancelledTask(t)),
  }
}

/** One task's line in the item's tooltip. */
function taskLine(t: Task): string {
  const state = t.running
    ? (t.indeterminate ? 'working' : `${Math.round(taskFraction(t) * 100)}%`)
    : failedTask(t) ? 'failed' : cancelledTask(t) ? 'cancelled' : 'done'
  return `${t.title}: ${state}${t.minimized ? ' (minimized)' : ''}`
}

export default function TasksStatus() {
  const tasks = useSyncExternalStore(subscribe, getSnapshot)
  const summary = tasksSummary(tasks)
  if (!summary) return null

  const showing = summary.minimized > 0
  const title = [
    ...tasks.map(taskLine),
    '',
    showing ? 'Click to show the minimized cards.' : 'Click to minimize the cards into this bar.',
  ].join('\n')
  const percent = summary.fraction === null ? null : Math.round(summary.fraction * 100)
  const icon = summary.running ? <StatusSpinner />
    : summary.failed ? <ErrorIcon className='text-danger-fg' />
    : <CheckCircleIcon className='text-success-fg' />

  return (
    <StatusItem icon={icon} title={title} onClick={() => setAllMinimized(!showing)}
      aria-label={showing ? 'Show the minimized progress cards' : 'Minimize the progress cards'}
      className={cn(showing && 'text-fg', summary.minimizedFailed && 'text-danger-fg')}>
      <span className='max-w-[220px] truncate'>{summary.label}</span>
      {summary.running && (
        <span className='w-10 h-1 rounded-full bg-surface-raised overflow-hidden'>
          {percent === null
            ? <span className='block h-full w-1/2 rounded-full bg-primary animate-pulse' />
            : <span className='block h-full rounded-full bg-primary transition-[width] duration-200' style={{ width: `${percent}%` }} />}
        </span>
      )}
      {summary.running && percent !== null && <span className='tabular-nums'>{percent}%</span>}
      {showing && summary.minimized < tasks.length && <span className='tabular-nums text-dim'>· {summary.minimized} minimized</span>}
    </StatusItem>
  )
}
