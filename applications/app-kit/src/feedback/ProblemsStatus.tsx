import { useSyncExternalStore } from 'react'
import { logStore } from './logStore'
import { StatusItem } from '../ui/StatusBar'
import { ErrorIcon, WarningIcon } from '../ui/icons'
import { cn } from '../ui/cn'

// The bottom bar's errors and warnings: how many of each the console holds (logStore, the last 500 entries), and a
// click to it. Always there, dimmed at zero, so it never moves and a new error is seen where it always is.

export interface ProblemsStatusProps {
  /** Show the console (Studio's Console panel, the Creator's). Without it the item is not clickable. */
  onOpen?: () => void
}

export default function ProblemsStatus({ onOpen }: ProblemsStatusProps) {
  const { counts } = useSyncExternalStore(logStore.subscribe, logStore.getSnapshot)
  const errors = counts.error
  const warnings = counts.warn
  const title = `${errors} error${errors === 1 ? '' : 's'} and ${warnings} warning${warnings === 1 ? '' : 's'} in the console.`
    + (onOpen ? ' Click to show it.' : '')
  return (
    <StatusItem onClick={onOpen} title={title} aria-label={title} className='gap-2'>
      <span className={cn('flex items-center gap-1 tabular-nums', errors ? 'text-danger-fg' : 'text-dim')}>
        <span className='w-3 h-3'><ErrorIcon /></span>{errors}
      </span>
      <span className={cn('flex items-center gap-1 tabular-nums', warnings ? 'text-warning' : 'text-dim')}>
        <span className='w-3 h-3'><WarningIcon /></span>{warnings}
      </span>
    </StatusItem>
  )
}
