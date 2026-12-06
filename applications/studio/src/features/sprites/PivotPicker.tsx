import { ACTIVE_TINT, ACTIVE_TINT_HOVER, cn } from '@cleo/app-kit/ui'
import Glyph from '../sceneInspector/iconBase'

// A sprite's pivot as nine points on its quad (corners, edge middles, centre), and the icons of its two flips: drawn
// in the Appearance card's Pivot and Flip rows (spriteRows.tsx) and by a sprite animation's clips and frames.

/** The nine pivots, top row first: [x, y] with 0, 0 the bottom-left corner (V up, as the sprite's pivot is). */
export const PIVOT_POINTS: readonly { at: [number, number]; name: string }[] = [
  { at: [0, 1], name: 'top left' }, { at: [0.5, 1], name: 'top' }, { at: [1, 1], name: 'top right' },
  { at: [0, 0.5], name: 'left' }, { at: [0.5, 0.5], name: 'centre' }, { at: [1, 0.5], name: 'right' },
  { at: [0, 0], name: 'bottom left' }, { at: [0.5, 0], name: 'base (the feet)' }, { at: [1, 0], name: 'bottom right' },
]

/** The pivot point `value` sits on, if it is one of the nine. */
export function pivotPointOf(value: readonly number[]): number {
  return PIVOT_POINTS.findIndex(p => Math.abs(p.at[0] - value[0]) < 1e-6 && Math.abs(p.at[1] - value[1]) < 1e-6)
}

export function PivotPicker(props: { value: readonly number[]; onChange: (pivot: [number, number]) => void }) {
  const on = pivotPointOf(props.value)
  return (
    <div className='grid grid-cols-3 gap-0.5 w-[46px] shrink-0 p-0.5 rounded border border-control bg-surface-sunken' role='group' aria-label='Pivot'>
      {PIVOT_POINTS.map((p, i) => (
        <button key={p.name} type='button' title={`Pivot at the ${p.name}: ${p.at[0]}, ${p.at[1]}`}
          aria-pressed={i === on}
          className={cn('h-3.5 rounded-sm flex items-center justify-center text-muted hover:text-fg hover:bg-control-hover',
            i === on && `${ACTIVE_TINT} ${ACTIVE_TINT_HOVER}`)}
          onClick={() => props.onChange([p.at[0], p.at[1]])}>
          <span className='w-1 h-1 rounded-full bg-current' />
        </button>
      ))}
    </div>
  )
}

/** Mirrored left to right about a vertical axis. */
export const FlipXIcon = () => (
  <Glyph>
    <path d='M12 3v18' strokeDasharray='2 2.5' />
    <path d='M9 7 3 17h6z' fill='currentColor' />
    <path d='M15 7l6 10h-6z' />
  </Glyph>
)

/** Mirrored top to bottom about a horizontal axis. */
export const FlipYIcon = () => (
  <Glyph>
    <path d='M3 12h18' strokeDasharray='2 2.5' />
    <path d='M7 9 17 3v6z' fill='currentColor' />
    <path d='M7 15l10 6v-6z' />
  </Glyph>
)
