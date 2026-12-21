import { useSyncExternalStore } from 'react'
import {
  Task, TaskStep, StepStatus, cancelTask, dismissTask, getSnapshot, isSettled, minimizeTask, subscribe, taskFraction,
} from './progressStore'
import { Button, cn, hintClass, sectionTitleClass, valueClass } from '../ui'
import { JOINED_DIVIDER_CLASS, JOINED_GROUP_CLASS } from '../ui/SegmentedControl'
import { CloseIcon, MinimizeIcon } from '../ui/icons'

// The one progress surface of Studio and the Creator: every long operation reports to progressStore and is
// rendered here (jobCard.ts gives a job of the app's own a card).
// Not a modal — it has to stay up underneath the import review modal. Several tasks stack.
// A card can be minimized into the bottom bar's Tasks item (TasksStatus.tsx), which brings it back; the popup sits
// just above that bar.

/** Leading glyph: spinner while working, a verdict once settled, a pause when it's waiting on a person. */
function StatusGlyph({ status }: { status: StepStatus }) {
  if (status === 'done') return <span className='text-success leading-none'>✓</span>
  if (status === 'failed') return <span className='text-danger leading-none'>✕</span>
  if (status === 'skipped') return <span className='text-dim leading-none'>⊘</span>
  if (status === 'pending') return <span className='text-dim leading-none'>○</span>
  if (status === 'paused') return <span className='text-warning leading-none'>⏸</span>
  return <span className='inline-block w-3 h-3 rounded-full border-2 border-primary border-t-transparent animate-spin' />
}

function StepRow({ step }: { step: TaskStep }) {
  const failed = step.status === 'failed'
  const text = failed ? (step.error || 'Failed') : (step.detail || '')
  return (
    <div className='flex items-start gap-2 px-3 py-1.5 border-b border-border-subtle last:border-b-0'>
      <div className='w-3.5 flex justify-center pt-0.5 shrink-0'><StatusGlyph status={step.status} /></div>
      <div className='min-w-0 flex-1'>
        <div className={cn(valueClass, 'truncate', step.status === 'skipped' && 'text-dim')} title={step.name}>
          {step.name}
        </div>
        {text && (
          <div className={cn(hintClass, 'truncate', failed && 'text-danger-fg select-text')} title={text}>{text}</div>
        )}
      </div>
    </div>
  )
}

function TaskCard({ task }: { task: Task }) {
  const { steps, running, cancelled, cancellable, indeterminate } = task

  const settled = steps.filter(s => isSettled(s.status)).length
  const done = steps.filter(s => s.status === 'done').length
  const failed = steps.filter(s => s.status === 'failed').length
  const skipped = steps.filter(s => s.status === 'skipped').length
  const percent = Math.round(taskFraction(task) * 100)

  // Keyed off what actually happened, not off `cancelled`: hitting Cancel on the last item skips
  // nothing, so that run really did complete.
  const heading = running
    ? (steps.length > 1 ? `${task.title} — ${Math.min(settled + 1, steps.length)} of ${steps.length}` : task.title)
    : failed ? `${task.title} — failed`
    : skipped ? `${task.title} — cancelled`
    : `${task.title} — complete`

  const summary = running
    ? (indeterminate ? 'Working…' : `${percent}%`)
    : [
        done ? `${done} done` : null,
        failed ? `${failed} failed` : null,
        skipped ? `${skipped} skipped` : null,
      ].filter(Boolean).join(' · ') || 'Nothing to do'

  return (
    <div className='w-[340px] bg-surface-raised border border-border rounded-md shadow-panel text-fg select-none'>
      <div className='px-3 py-2 border-b border-border'>
        <div className='flex items-center justify-between gap-2'>
          <span className={cn(sectionTitleClass, 'truncate')} title={heading}>{heading}</span>
          {/* Minimize (always) and Dismiss (once it is over), one joined strip. */}
          <div className={cn(JOINED_GROUP_CLASS, 'shrink-0')}>
            <button type='button' className={CARD_BUTTON} title='Minimize: keep it in the bottom bar, where its Tasks item brings it back'
              aria-label='Minimize' onClick={() => minimizeTask(task.id)}>
              <span className='w-3 h-3'><MinimizeIcon /></span>
            </button>
            {!running && (
              <button type='button' className={cn(CARD_BUTTON, JOINED_DIVIDER_CLASS, 'hover:text-danger-fg hover:bg-danger/15')}
                title='Dismiss' aria-label='Dismiss' onClick={() => dismissTask(task.id)}>
                <span className='w-3 h-3'><CloseIcon /></span>
              </button>
            )}
          </div>
        </div>

        <div className='mt-2 h-1.5 rounded-full bg-surface-sunken overflow-hidden'>
          {running && indeterminate ? (
            <div className='h-full w-1/3 rounded-full bg-primary animate-pulse' />
          ) : (
            <div
              className={cn(
                'h-full rounded-full transition-[width] duration-200',
                failed && !running ? 'bg-danger' : running ? 'bg-primary' : 'bg-success',
              )}
              style={{ width: `${running ? percent : 100}%` }}
            />
          )}
        </div>
        <div className={cn(hintClass, 'mt-1')}>{summary}</div>
      </div>

      {/* One row per unit of work. Scrolls once a folder import is more than a few files. A single-step
          task (a save, an export) says everything it needs to in the header, so the row is redundant. */}
      {steps.length > 1 && (
        <div className='max-h-[220px] overflow-y-auto'>
          {steps.map((s, i) => <StepRow key={`${s.name}-${i}`} step={s} />)}
        </div>
      )}
      {steps.length === 1 && steps[0].detail && (
        <div className={cn(hintClass, 'px-3 py-2')}>{steps[0].detail}</div>
      )}

      {running && cancellable && (
        <div className='px-3 py-2 border-t border-border flex items-center justify-end gap-2'>
          {/* Honest about what Cancel can do when there are several items: the one in flight is uninterruptible. A
              single job (a bake, an export) has no "current item" to finish. */}
          {steps.length > 1 && <span className={cn(hintClass, 'mr-auto')}>Finishes the current item first</span>}
          <Button variant='danger' size='sm' onClick={() => cancelTask(task.id)} disabled={cancelled}>
            {cancelled ? 'Cancelling…' : 'Cancel'}
          </Button>
        </div>
      )}
    </div>
  )
}

/** A card header's icon button, in its joined strip. */
const CARD_BUTTON = 'flex items-center justify-center w-[22px] h-[20px] text-dim hover:text-fg hover:bg-control transition-colors'

export default function ProgressWindow() {
  const tasks = useSyncExternalStore(subscribe, getSnapshot)
  const shown = tasks.filter(t => !t.minimized)
  if (!shown.length) return null

  return (
    // z-40 keeps this under the review modals (z-50). Just above the bottom bar (22 px), whose Tasks item it answers to.
    <div className='fixed bottom-[30px] right-2 z-40 flex flex-col gap-2 items-end'>
      {shown.map(t => <TaskCard key={t.id} task={t} />)}
    </div>
  )
}
