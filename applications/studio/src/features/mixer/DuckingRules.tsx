import React, { useState } from 'react'
import { duckEnvelope } from 'cleo'
import type { DuckRule, MixerConfig } from 'cleo'
import { DuckIcon, FunctionPlot, NumberInput, Popover, Toggle, cn } from '@cleo/app-kit/ui'

// The Mixer's ducking rules, in a popover off its toolbar: while a trigger bus has a voice louder than the threshold,
// the target bus goes down by the amount (attack), stays down (hold) and comes back (release). The plot draws the
// selected rule's envelope for one second of speech.

export interface DuckingRulesProps {
  mixer: MixerConfig
  edit: (label: string, fn: (config: MixerConfig) => MixerConfig, final?: boolean) => void
}

export function DuckingRules({ mixer, edit }: DuckingRulesProps) {
  const [selected, setSelected] = useState<string | null>(mixer.ducking[0]?.id ?? null)
  const rule = mixer.ducking.find(r => r.id === selected) ?? mixer.ducking[0] ?? null
  const buses = mixer.buses.filter(b => b.kind === 'bus')
  const editRule = (id: string, label: string, fn: (r: DuckRule) => void) =>
    edit(label, config => ({ ...config, ducking: config.ducking.map(r => { if (r.id !== id) return r; const c = { ...r }; fn(c); return c }) }))

  const add = () => {
    let n = mixer.ducking.length + 1
    while (mixer.ducking.some(r => r.id === `duck-${n}`)) n++
    const id = `duck-${n}`
    const trigger = buses.find(b => b.id === 'voice')?.id ?? buses[1]?.id ?? 'sfx'
    const target = buses.find(b => b.id === 'music' && b.id !== trigger)?.id ?? buses.find(b => b.id !== trigger)?.id ?? 'music'
    edit('Add ducking rule', config => ({ ...config, ducking: [...config.ducking, {
      id, enabled: true, trigger, target, amount: -9, threshold: -40, attack: 0.08, hold: 0.25, release: 0.6,
    }] }))
    setSelected(id)
  }

  const num = (r: DuckRule, key: 'amount' | 'threshold' | 'attack' | 'hold' | 'release', label: string, step: number, min: number, max: number, unit: string) => (
    <label className='flex items-center gap-1 text-ui-xs text-dim' title={label}>
      <span className='w-[54px] shrink-0'>{label}</span>
      <NumberInput className='w-16' step={step} min={min} max={max} value={r[key]}
        onChange={v => editRule(r.id, `Ducking ${label.toLowerCase()}`, x => { x[key] = Math.max(min, Math.min(max, v)) })} />
      <span className='w-4'>{unit}</span>
    </label>
  )

  return (
    <Popover title='Ducking: a bus turned down while another plays' triggerClassName='rounded p-1 text-dim hover:text-fg'
      trigger={<span className='block h-3.5 w-3.5'><DuckIcon /></span>}>
      <div className='flex w-[360px] flex-col gap-1.5 p-1'>
        <div className='flex flex-col gap-0.5'>
          {mixer.ducking.length === 0 && <div className='text-ui-xs text-dim'>No rules: nothing is ducked.</div>}
          {mixer.ducking.map(r => (
            <div key={r.id} className={cn('flex items-center gap-1 rounded px-1 py-0.5', rule?.id === r.id ? 'bg-accent/20' : 'bg-surface-raised')}
              onClick={() => setSelected(r.id)}>
              <Toggle checked={r.enabled} onChange={enabled => editRule(r.id, enabled ? 'Turn ducking rule on' : 'Turn ducking rule off', x => { x.enabled = enabled })}
                title={r.enabled ? 'On: click to turn this rule off' : 'Off: click to turn it on'} />
              <select className='min-w-0 flex-1 rounded bg-control px-1 text-ui-xs' value={r.trigger} title='The bus that, while it plays, turns the other down'
                onChange={e => editRule(r.id, 'Ducking trigger', x => { x.trigger = e.target.value })}>
                {buses.map(b => <option key={b.id} value={b.id} disabled={b.id === r.target}>{b.name}</option>)}
              </select>
              <span className='text-ui-xs text-dim' aria-hidden>ducks</span>
              <select className='min-w-0 flex-1 rounded bg-control px-1 text-ui-xs' value={r.target} title='The bus turned down'
                onChange={e => editRule(r.id, 'Ducking target', x => { x.target = e.target.value })}>
                {buses.map(b => <option key={b.id} value={b.id} disabled={b.id === r.trigger}>{b.name}</option>)}
              </select>
              <button type='button' className='rounded p-0.5 text-dim hover:text-danger-fg' title='Delete this rule'
                onClick={e => { e.stopPropagation(); edit('Delete ducking rule', config => ({ ...config, ducking: config.ducking.filter(x => x.id !== r.id) })) }}>
                <svg viewBox='0 0 24 24' className='h-3 w-3' fill='none' stroke='currentColor' strokeWidth='2.2' strokeLinecap='round' aria-hidden><path d='M6 6l12 12M18 6L6 18' /></svg>
              </button>
            </div>
          ))}
          <button type='button' className='self-start rounded border border-dashed border-border px-2 py-0.5 text-dim hover:text-fg' title='Add a ducking rule' onClick={add}>
            <svg viewBox='0 0 24 24' className='h-3.5 w-3.5' fill='none' stroke='currentColor' strokeWidth='2.2' strokeLinecap='round' aria-hidden><path d='M12 5v14M5 12h14' /></svg>
          </button>
        </div>
        {rule && (
          <>
            <FunctionPlot height={90}
              x={{ min: 0, max: 1 + rule.hold + rule.release + 0.3, ticks: [0, 1], format: v => `${v}s` }}
              y={{ min: Math.min(-24, rule.amount - 3), max: 3, ticks: [0, rule.amount], format: v => `${Math.round(v)}` }}
              series={[{ fn: t => duckEnvelope(rule, 1, t), fill: true }]} />
            <div className='grid grid-cols-2 gap-x-2 gap-y-0.5'>
              {num(rule, 'amount', 'Amount', 0.5, -60, 0, 'dB')}
              {num(rule, 'threshold', 'Threshold', 1, -80, 0, 'dB')}
              {num(rule, 'attack', 'Attack', 0.01, 0, 2, 's')}
              {num(rule, 'hold', 'Hold', 0.05, 0, 5, 's')}
              {num(rule, 'release', 'Release', 0.05, 0, 10, 's')}
            </div>
          </>
        )}
      </div>
    </Popover>
  )
}
