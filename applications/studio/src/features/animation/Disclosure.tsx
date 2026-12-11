import { useState } from 'react'
import { cn } from '@cleo/app-kit/ui'

// A closed-by-default group of settings in an inspector, with what it holds summed up on its closed row: the
// Animator's Properties show what a state plays and how fast, and keep timing, feet, reactions and grouping one
// click away instead of on screen for every state. A group that holds something other than its defaults opens by
// itself (and is marked), so nothing set is ever hidden.

export function Disclosure({ title, summary, open: initiallyOpen = false, marked = false, children, className }: {
  title: string
  /** One line saying what is set inside, shown while closed. */
  summary?: React.ReactNode
  /** Open to begin with: give it whether anything inside differs from its default. */
  open?: boolean
  /** A dot beside the title: something inside is set. */
  marked?: boolean
  children: React.ReactNode
  className?: string
}) {
  const [open, setOpen] = useState(initiallyOpen)
  return (
    <div className={cn('border-t border-border/60', className)}>
      <button type='button' className='flex w-full items-center gap-1.5 py-1.5 text-left hover:text-fg' onClick={() => setOpen(o => !o)}
        aria-expanded={open}>
        <svg viewBox='0 0 24 24' className={cn('h-3 w-3 shrink-0 text-dim transition-transform', open && 'rotate-90')} fill='none'
          stroke='currentColor' strokeWidth='2.4' strokeLinecap='round' strokeLinejoin='round' aria-hidden><path d='M9 5l7 7-7 7' /></svg>
        <span className='shrink-0 text-ui text-fg'>{title}</span>
        {marked && <span className='h-1.5 w-1.5 shrink-0 rounded-full bg-accent' title='Set' />}
        {!open && summary && <span className='ml-auto min-w-0 truncate pl-2 text-ui-xs text-dim'>{summary}</span>}
      </button>
      {open && <div className='flex flex-col gap-1.5 pb-2 pl-4'>{children}</div>}
    </div>
  )
}
