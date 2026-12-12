import { memo, useCallback, useEffect, useRef, useState, type UIEvent } from 'react'
import { Button, Slider, Hint, cn } from '@cleo/app-kit/ui'
import { CloseIcon } from '@cleo/app-kit/ui/icons'

/** Rows mounted at first, and added each time the list is scrolled near its end. */
const PAGE = 40

interface RowProps {
  name: string
  value: number
  /** The node inspector's rows: whether this placement holds the value (a clear button, full opacity). */
  held?: boolean
  onSet: (name: string, weight: number) => void
  onReset: (name: string) => void
}

// Memoized with stable callbacks, so dragging one slider re-renders that row, not the other 599.
const MorphRow = memo(function MorphRow({ name, value, held, onSet, onReset }: RowProps) {
  const slider = (
    <Slider className={cn(held !== undefined && 'flex-1', held === false && 'opacity-70')} label={name} doc={false}
            min={0} max={1} step={0.01} hardMax={2} value={value} readout
            onChange={v => onSet(name, v)} onReset={() => onReset(name)} />
  )
  if (held === undefined) return slider
  return (
    <div className='flex items-center gap-1'>
      {slider}
      <Button size='icon' variant='ghost' title='Let go: back to the asset and its animation' disabled={!held} onClick={() => onReset(name)}>
        <span className='block w-3 h-3'><CloseIcon /></span>
      </Button>
    </div>
  )
})

/**
 * The slider rows of a Morphs section, mounted a page at a time as the list scrolls: a Character Creator head
 * has hundreds of morphs, and mounting every slider at once made the section slow to open.
 */
export default function MorphRowList(props: {
  /** The rows to list, already filtered. */
  names: readonly string[]
  valueOf: (name: string) => number
  heldOf?: (name: string) => boolean
  onSet: (name: string, weight: number) => void
  onReset: (name: string) => void
  /** Back to the first page when this changes (the search). */
  resetKey: string
  className: string
}) {
  const [limit, setLimit] = useState(PAGE)
  useEffect(() => setLimit(PAGE), [props.resetKey])

  // The rows get stable callbacks that reach the latest props, or every row would re-render on every render.
  const latest = useRef(props)
  latest.current = props
  const onSet = useCallback((name: string, weight: number) => latest.current.onSet(name, weight), [])
  const onReset = useCallback((name: string) => latest.current.onReset(name), [])

  const { names } = props
  const shown = names.length > limit ? names.slice(0, limit) : names
  const onScroll = (e: UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    if (limit < names.length && el.scrollTop + el.clientHeight > el.scrollHeight - 120) setLimit(l => l + PAGE)
  }

  return (
    <div className={cn('space-y-0.5 overflow-y-auto', props.className)} onScroll={onScroll}>
      {shown.map(name => (
        <MorphRow key={name} name={name} value={props.valueOf(name)} held={props.heldOf?.(name)} onSet={onSet} onReset={onReset} />
      ))}
      {limit < names.length && <Hint>{names.length - limit} more below</Hint>}
      {!names.length && <Hint>No morph matches.</Hint>}
    </div>
  )
}
