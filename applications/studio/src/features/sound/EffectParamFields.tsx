import React from 'react'
import { EFFECT_PARAMS, compressorOutputDb, effectResponseDb } from 'cleo'
import type { SoundEffect } from 'cleo'
import { FunctionPlot, SegmentedControl, Slider } from '@cleo/app-kit/ui'
import { formatDb, formatHz } from '@cleo/app-kit/audio'

// One insert's parameters, drawn from the engine's table (src/audio/effectParams.ts): sliders on the right scale and
// unit (a cutoff on a log axis in Hz, a gain in dB), choices as segments, and, for a filter, an EQ or a compressor,
// the curve the settings make. Shared by a sample's rack (the Sound tab) and a bus's inserts (the Mixer).

const FREQ_TICKS = [100, 1000, 10000]
const DB_TICKS = [-12, 0, 12]

export interface EffectParamFieldsProps {
  effect: SoundEffect
  /** `final` false while a slider drags (coalesce into one undo step). */
  onChange: (effect: SoundEffect, final: boolean) => void
  /** Draw the response curve above the sliders. */
  plot?: boolean
}

export function EffectParamFields({ effect, onChange, plot = true }: EffectParamFieldsProps) {
  const set = (key: string, value: unknown, final: boolean) => onChange({ ...effect, [key]: value } as SoundEffect, final)
  const values = effect as unknown as Record<string, unknown>
  return (
    <div className='flex flex-col gap-0.5'>
      {plot && <EffectCurve effect={effect} />}
      {EFFECT_PARAMS[effect.kind].map(spec => {
        if (spec.kind === 'enum') {
          return (
            <div key={spec.key} className='flex items-center gap-2 py-0.5'>
              <span className='w-[70px] shrink-0 truncate text-ui text-muted'>{spec.label}</span>
              <SegmentedControl size='sm' grow value={String(values[spec.key])} options={spec.options ?? []}
                onChange={v => set(spec.key, v, true)} />
            </div>
          )
        }
        return (
          <Slider key={spec.key} label={spec.label} min={spec.min ?? 0} max={spec.max ?? 1} step={spec.step ?? 0.01}
            scale={spec.scale} unit={spec.format} readoutClassName='w-[62px]' doc={false}
            value={typeof values[spec.key] === 'number' ? values[spec.key] as number : 0}
            onChange={v => set(spec.key, v, false)} />
        )
      })}
    </div>
  )
}

/** The response a filter or an EQ makes over frequency, or a compressor's curve; nothing for the other kinds. */
export function EffectCurve({ effect, height = 84 }: { effect: SoundEffect; height?: number }) {
  if (effect.kind === 'filter' || effect.kind === 'eq') {
    return (
      <FunctionPlot height={height}
        x={{ min: 20, max: 20000, scale: 'log', ticks: FREQ_TICKS, format: v => formatHz(v).replace(' Hz', '').replace(' kHz', 'k') }}
        y={{ min: -24, max: 24, ticks: DB_TICKS, format: v => `${v > 0 ? '+' : ''}${v}` }}
        series={[{ fn: f => effectResponseDb(effect, f) ?? 0, fill: true, colorToken: effect.enabled ? '--accent' : '--text-dim' }]} />
    )
  }
  if (effect.kind === 'compressor') {
    return (
      <FunctionPlot height={height}
        x={{ min: -60, max: 0, ticks: [-48, -24, 0], format: v => `${v}` }}
        y={{ min: -60, max: 0, ticks: [-48, -24, 0], format: v => `${v}` }}
        series={[
          { fn: x => x, dashed: true, colorToken: '--text-dim' },
          { fn: x => compressorOutputDb(x, effect.threshold, effect.knee, effect.ratio), colorToken: effect.enabled ? '--accent' : '--text-dim' },
        ]}
        handles={[{ x: effect.threshold, label: `Threshold ${formatDb(effect.threshold)}` }]} />
    )
  }
  return null
}
