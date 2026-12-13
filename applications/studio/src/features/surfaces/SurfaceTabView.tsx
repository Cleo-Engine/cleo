import { useState } from 'react'
import { impactLevel, stepLevel } from 'cleo'
import { DocScope, FunctionPlot, Slider, cn } from '@cleo/app-kit/ui'
import { useCleoEngine } from '../EngineContext'
import { AUDITION_FULL_PACE, AUDITION_QUIET, useSurface } from './SurfaceEditorContext'

// The surface tab's stage, in the viewport's place: the surface's two sounds as pads to hear them, at a speed you pick,
// over the curves that turn that speed into a level (a step's pace, a hit's speed). Its rows are in Properties.

/** A footprint: a step on the surface. */
const StepIcon = () => (
  <svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.6' strokeLinecap='round' strokeLinejoin='round' className='h-8 w-8'>
    <path d='M9 3.5c1.9 0 2.9 2 2.9 4.3S10.9 11.6 9 11.6 6.1 10 6.1 7.8 7.1 3.5 9 3.5z' />
    <path d='M15.5 11.5c1.6 0 2.4 1.7 2.4 3.6s-.8 3.2-2.4 3.2-2.4-1.3-2.4-3.2.8-3.6 2.4-3.6z' />
    <path d='M3 20.5h18' strokeOpacity='0.5' />
  </svg>
)

/** A burst on a surface: something striking it. */
const HitIcon = () => (
  <svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.6' strokeLinecap='round' strokeLinejoin='round' className='h-8 w-8'>
    <rect x='8.5' y='4' width='7' height='7' rx='1' />
    <path d='M12 13.5v3M7.5 15l1.5 2.2M16.5 15l-1.5 2.2M5 18.5l2 .8M19 18.5l-2 .8' />
    <path d='M3 20.5h18' strokeOpacity='0.5' />
  </svg>
)

export default function SurfaceTabView() {
  const { editorMode, soundSamples, audioSettings } = useCleoEngine()
  const { asset, speed, setSpeed, audition } = useSurface()
  // The pad just struck glows for a moment, as bright as the level it played at.
  const [flash, setFlash] = useState<{ which: string; level: number } | null>(null)
  if (editorMode !== 'surface' || !asset) return null

  const sampleName = (id: string | undefined) => (id ? soundSamples.find(s => s.id === id)?.name ?? 'missing sample' : null)
  const strike = (which: 'footsteps' | 'impacts') => {
    const level = audition(which)
    setFlash({ which, level })
    window.setTimeout(() => setFlash(f => (f?.which === which ? null : f)), 220)
  }
  const pad = (which: 'footsteps' | 'impacts', icon: React.ReactNode, title: string) => {
    const name = sampleName(asset[which]?.sampleId)
    const lit = flash?.which === which
    return (
      <button type='button' disabled={!name} title={name ? `${title}: ${name}` : `${title}: no sound yet (pick a sample in Properties)`}
        onClick={() => strike(which)}
        className={cn('flex h-28 w-36 flex-col items-center justify-center gap-2 rounded-lg border transition-colors',
          'border-border bg-surface-raised text-dim hover:text-fg hover:border-highlight disabled:opacity-40 disabled:hover:text-dim',
          lit && 'border-highlight text-highlight')}
        style={lit ? { boxShadow: `0 0 ${8 + 18 * flash!.level}px var(--highlight)` } : undefined}>
        {icon}
        <span className='max-w-[8rem] truncate text-ui-xs'>{name ?? '—'}</span>
      </button>
    )
  }

  const maxSpeed = Math.max(10, asset.impactFullSpeed * 1.25)
  return (
    <DocScope page='studio/surfaces'>
      <div className='absolute inset-0 flex items-start justify-center overflow-auto bg-surface-sunken p-6 text-fg'>
        <div className='flex w-full max-w-[560px] flex-col gap-4'>
          <div className='flex items-center gap-3'>
            <span className='h-5 w-5 shrink-0 rounded' style={{ background: asset.color ?? '#c8a46a' }} />
            <span className='truncate text-ui-lg'>{asset.name}</span>
            {audioSettings.defaultSurface === asset.id &&
              <span className='rounded bg-highlight/15 px-1.5 text-ui-xs text-highlight' title='The project plays this surface wherever nothing else says what the ground is made of'>default</span>}
          </div>
          <div className='flex justify-center gap-4'>
            {pad('footsteps', <StepIcon />, 'Hear a step at this pace')}
            {pad('impacts', <HitIcon />, 'Hear a hit at this speed')}
          </div>
          <Slider label='Speed' min={0} max={maxSpeed} step={0.1} value={speed} readoutClassName='w-[62px]'
            readout={v => `${v.toFixed(1)} m/s`} onChange={setSpeed} />
          {/* A step's level against the walker's pace (as a Footsteps node sets it by default), and a hit's against its speed. */}
          <FunctionPlot height={120}
            x={{ min: 0, max: maxSpeed, ticks: [0, AUDITION_FULL_PACE, asset.impactMinSpeed, asset.impactFullSpeed].filter((v, i, a) => a.indexOf(v) === i), format: v => `${+v.toFixed(1)}` }}
            y={{ min: 0, max: 1, ticks: [0, 0.5, 1], format: v => `${Math.round(v * 100)}%` }}
            series={[
              { fn: s => stepLevel(s, AUDITION_QUIET, AUDITION_FULL_PACE), colorToken: '--accent', dashed: true },
              { fn: s => impactLevel(s, asset.impactMinSpeed, asset.impactFullSpeed), colorToken: '--highlight', fill: true },
            ]}
            handles={[{ x: speed, y: 0, label: 'Speed', min: 0, max: maxSpeed, onChange: x => setSpeed(Math.round(x * 10) / 10) }]} />
        </div>
      </div>
    </DocScope>
  )
}
