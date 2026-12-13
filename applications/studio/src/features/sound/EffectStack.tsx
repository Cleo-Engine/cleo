import React, { useState } from 'react'
import { EFFECT_KINDS, EFFECT_LABELS, defaultEffect, withEffectIds } from 'cleo'
import type { EffectKind, SoundEffect } from 'cleo'
import { Popover, StackAddMenu, StackCard, StackList, moveItem } from '@cleo/app-kit/ui'
import { CompressorIcon, DelayIcon, DistortionIcon, EqIcon, FilterIcon, ReverbIcon } from '../nodeInspector/effectIcons'
import { EffectParamFields } from './EffectParamFields'

// An effect rack as a stack of cards: drag to reorder (order is the signal path), a switch to bypass, a chevron to
// fold, × to remove, + to add. A sample's rack in the Sound tab; a bus's inserts in the Mixer, where `dense` folds
// each card to its header and its settings open in a popover.

export const EFFECT_ICONS: Record<EffectKind, (props: React.SVGProps<SVGSVGElement>) => React.ReactElement> = {
  filter: FilterIcon, eq: EqIcon, distortion: DistortionIcon, delay: DelayIcon, reverb: ReverbIcon, compressor: CompressorIcon,
}

const ADD_OPTIONS = EFFECT_KINDS.map(kind => ({
  value: kind, label: EFFECT_LABELS[kind], icon: React.createElement(EFFECT_ICONS[kind]),
}))

const SlidersGlyph = () => (
  <svg viewBox='0 0 24 24' className='h-3 w-3' fill='none' stroke='currentColor' strokeWidth='2' strokeLinecap='round' aria-hidden>
    <path d='M4 7h10M18 7h2M4 17h4M12 17h8' /><circle cx='16' cy='7' r='2' /><circle cx='10' cy='17' r='2' />
  </svg>
)

export interface EffectStackProps {
  effects: readonly SoundEffect[]
  /** `final` false while a slider drags. */
  onChange: (effects: SoundEffect[], final: boolean) => void
  /** Give every insert an id (a bus's inserts are named by it in snapshots). */
  ids?: boolean
  /** Compact cards whose settings open in a popover (a mixer strip). */
  dense?: boolean
  className?: string
}

export function EffectStack({ effects, onChange, ids, dense, className }: EffectStackProps) {
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const commit = (next: SoundEffect[], final: boolean) => onChange(ids ? withEffectIds(next) : next, final)
  const keyOf = (e: SoundEffect, i: number) => e.id ?? `${e.kind}-${i}`
  const replace = (index: number, effect: SoundEffect, final: boolean) =>
    commit(effects.map((e, i) => (i === index ? effect : e)), final)

  return (
    <StackList className={className} items={effects} keyOf={keyOf}
      onReorder={(from, to) => commit(moveItem(effects, from, to), true)}
      empty={dense ? null : <div className='text-ui-xs text-dim'>No inserts: the sound passes through untouched.</div>}
      footer={<StackAddMenu title='Add an effect' options={ADD_OPTIONS} onAdd={kind => commit([...effects, defaultEffect(kind as EffectKind)], true)} />}
      render={(effect, index) => {
        const key = keyOf(effect, index)
        const fields = <EffectParamFields effect={effect} onChange={(e, final) => replace(index, e, final)} />
        return (
          <StackCard dense={dense} title={EFFECT_LABELS[effect.kind]} icon={React.createElement(EFFECT_ICONS[effect.kind])}
            enabled={effect.enabled} enabledTitle={effect.enabled ? 'Bypass this insert' : 'Turn this insert on'}
            onEnabledChange={enabled => replace(index, { ...effect, enabled }, true)}
            onRemove={() => commit(effects.filter((_, i) => i !== index), true)} removeTitle='Remove this insert'
            collapsed={dense ? true : open[key] === false}
            onCollapsedChange={dense ? undefined : collapsed => setOpen(o => ({ ...o, [key]: !collapsed }))}
            actions={dense ? (
              <Popover title='Its settings' triggerClassName='rounded p-0.5 text-dim hover:text-fg' trigger={<SlidersGlyph />}>
                <div className='w-[260px] p-1'>{fields}</div>
              </Popover>
            ) : undefined}>
            {dense ? undefined : fields}
          </StackCard>
        )
      }} />
  )
}
