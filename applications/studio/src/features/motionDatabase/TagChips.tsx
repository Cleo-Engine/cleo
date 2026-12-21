import { useMemo } from 'react'
import { CloseIcon, ComboPanel, Popover, WarningIcon, cn, type ComboChoice } from '@cleo/app-kit/ui'
import { AddIcon } from './motionDatabaseIcons'

// Tags as chips: each chip takes itself off with its ×, and the "+" chip at the end assigns a tag the database
// already has (or one an animator searches) or makes a new one. A chip whose tag nothing searches carries a warning
// sign: frames tagged only that way never play.

const chip = 'inline-flex h-5 max-w-[160px] shrink-0 items-center gap-0.5 rounded bg-control pl-1.5 pr-0.5 text-ui-sm'

export interface TagChipsProps {
  tags: readonly string[]
  onChange: (tags: string[]) => void
  /** Tags offered by the "+" chip, besides typing a new one: the database's, then the ones animators search. */
  suggestions: readonly ComboChoice[]
  /** A chip's warning (why its tag is unused), or null. */
  warning?: (tag: string) => string | null
  /** A chip's tooltip. */
  describe?: (tag: string) => string
  /** What the tags pick, for the "+" chip's tooltip ("frames to search"). */
  what?: string
  /** Why no new tag can be made (the database has as many as its frames can carry): only existing ones are offered. */
  full?: string | null
  className?: string
}

export default function TagChips({ tags, onChange, suggestions, warning, describe, what = 'the frames', full, className }: TagChipsProps) {
  const choices = useMemo(() => suggestions.filter(c => !tags.includes(c.value)), [suggestions, tags])
  return (
    <div className={cn('flex flex-wrap items-center gap-1', className)}>
      {tags.map(t => {
        const warn = warning?.(t) ?? null
        return (
          <span key={t} className={cn(chip, warn && 'text-warning')} title={warn ?? describe?.(t) ?? t}>
            {warn && <span className='block h-3 w-3 shrink-0'><WarningIcon /></span>}
            <span className='truncate'>{t}</span>
            <button type='button' className='flex h-4 w-4 shrink-0 items-center justify-center rounded text-muted hover:bg-control-hover hover:text-fg'
              title={`Take the "${t}" tag off`} onClick={() => onChange(tags.filter(x => x !== t))}>
              <span className='block h-2.5 w-2.5'><CloseIcon /></span>
            </button>
          </span>
        )
      })}
      <Popover
        trigger={<span className='block h-3 w-3'><AddIcon /></span>}
        triggerClassName='inline-flex h-5 w-5 items-center justify-center rounded bg-control text-muted hover:bg-control-hover hover:text-fg'
        title={full ? `Tag ${what}: pick a tag. ${full}` : `Tag ${what}: pick a tag or type a new one`}
        className='p-0'>
        {close => (
          <ComboPanel value='' choices={choices} noun='tag' allowEmpty={false} allowCustom={!full}
            customLabel={typed => `New tag "${typed}"`}
            onPick={v => { const t = v.trim(); if (t && !tags.includes(t)) onChange([...tags, t]); close() }} />
        )}
      </Popover>
    </div>
  )
}
