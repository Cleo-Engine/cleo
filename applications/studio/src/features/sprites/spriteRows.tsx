import { Button } from '@cleo/app-kit/ui'
import type { RowGroup } from '../properties/rowGroups'
import { FlipXIcon, FlipYIcon, PivotPicker } from './PivotPicker'

// A sprite's Appearance rows that draw as one (properties/rowGroups.ts): the pivot's nine points beside its numbers,
// and Flip, its two mirrors as icon toggles on a row of their own under the pivot.

const FLIPS = [
  { key: 'sprite.flipX', icon: FlipXIcon, on: 'Flipped left to right (click to unflip)', off: 'Flip X: mirror it left to right, about the pivot' },
  { key: 'sprite.flipY', icon: FlipYIcon, on: 'Flipped top to bottom (click to unflip)', off: 'Flip Y: mirror it top to bottom, about the pivot' },
] as const

export const SPRITE_ROW_GROUPS: readonly RowGroup[] = [
  {
    keys: ['sprite.pivot'],
    render: row => (
      <div className='flex min-w-0 items-center gap-1.5'>
        <PivotPicker value={row.value('sprite.pivot') as number[]} onChange={pivot => row.write('sprite.pivot', pivot)} />
        <div className='min-w-0 flex-1'>{row.field('sprite.pivot')}</div>
      </div>
    ),
  },
  {
    keys: FLIPS.map(f => f.key),
    label: 'Flip',
    render: row => (
      <div className='flex items-center gap-1'>
        {FLIPS.map(f => {
          const on = row.value(f.key) === true
          const Icon = f.icon
          return (
            <Button key={f.key} size='icon' className='h-6 w-6 p-1' active={on} aria-pressed={on} aria-label={row.label(f.key)}
              title={on ? f.on : f.off} onClick={() => row.write(f.key, !on)}><Icon /></Button>
          )
        })}
      </div>
    ),
  },
]
