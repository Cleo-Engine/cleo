import React, { useState } from 'react'
import { AudioManager, defaultBusName, isBuiltinBus } from 'cleo'
import type { BusConfig, MixerConfig } from 'cleo'
import {
  JOINED_DIVIDER_CLASS, JOINED_GROUP_CLASS, MuteIcon, SendIcon, SoloIcon, cn, useContextMenu, type MenuEntry,
} from '@cleo/app-kit/ui'
import { Fader, LevelMeter, formatDb } from '@cleo/app-kit/audio'
import { EffectStack } from '../sound/EffectStack'
import type { LiveBus } from './useMixer'

// One channel strip of the Mixer: the bus's name and colour, its inserts, its sends, where it outputs, mute and solo,
// how far it is ducked now, and its fader beside its meter. Its menu (right-click, or the dots) renames, recolours,
// adds a send, marks it to pause with the application, or deletes it.

/** Strip colours a bus may take (stored as `#rrggbb`). */
export const BUS_COLORS = ['#7c6cff', '#4fa3e0', '#4fc3a1', '#9ccc65', '#ffd27a', '#ff9f68', '#ef6f8a', '#c98bdb']

export interface BusStripProps {
  bus: BusConfig
  config: MixerConfig
  live?: LiveBus
  metering: boolean
  editBus: (id: string, label: string, fn: (bus: BusConfig) => void, final?: boolean) => void
  removeBus: (id: string) => void
  /** The live values changed here (solo): read them again now. */
  onLiveChange: () => void
}

/** Where a send taps the bus: before its fader (pre) or after it (post), drawn as a fader with the tap below or above. */
const TapGlyph = ({ pre }: { pre: boolean }) => (
  <svg viewBox='0 0 24 24' className='h-3 w-3' fill='none' stroke='currentColor' strokeWidth='2' strokeLinecap='round' aria-hidden>
    <path d='M8 3v18' /><rect x='5' y='9' width='6' height='5' rx='1' fill='currentColor' />
    <path d={pre ? 'M8 18h10M15 15l3 3-3 3' : 'M8 5h10M15 2l3 3-3 3'} />
  </svg>
)

const Dots = () => (
  <svg viewBox='0 0 24 24' className='h-3.5 w-3.5' fill='currentColor' aria-hidden>
    <circle cx='5' cy='12' r='1.8' /><circle cx='12' cy='12' r='1.8' /><circle cx='19' cy='12' r='1.8' />
  </svg>
)

export function BusStrip({ bus, config, live, metering, editBus, removeBus, onLiveChange }: BusStripProps) {
  const [renaming, setRenaming] = useState(false)
  const menu = useContextMenu('Bus')
  const mixer = AudioManager.Instance.mixer
  const isMaster = bus.id === 'master'
  const auxes = config.buses.filter(b => b.kind === 'aux' && b.id !== bus.id && !bus.sends.some(s => s.to === b.id))
  const outputs = config.buses.filter(b => b.id !== bus.id && b.kind === 'bus')
  const nameOf = (id: string) => config.buses.find(b => b.id === id)?.name ?? defaultBusName(id)
  const color = bus.color || (bus.kind === 'aux' ? '#8a8aa0' : '#7c6cff')
  const liveVolume = live && Math.abs(live.volume - bus.volume) > 0.05 ? live.volume : undefined

  const items = (): MenuEntry[] => [
    { kind: 'item', label: 'Rename', onSelect: () => setRenaming(true) },
    { kind: 'submenu', label: 'Colour', items: BUS_COLORS.map(c => ({
      kind: 'item' as const, label: c, checked: bus.color === c,
      icon: <span className='block h-3 w-3 rounded-sm' style={{ background: c }} />,
      onSelect: () => editBus(bus.id, 'Bus colour', b => { b.color = c }),
    })) },
    ...(auxes.length ? [{ kind: 'submenu' as const, label: 'Add send', items: auxes.map(a => ({
      kind: 'item' as const, label: a.name, onSelect: () => editBus(bus.id, 'Add send', b => { b.sends.push({ to: a.id, level: 0, pre: false }) }),
    })) }] : []),
    { kind: 'item', label: 'Pauses with application', checked: bus.pausesWithGame,
      title: 'Its sounds pause while the application is paused (a pause menu\'s music keeps going on a bus without it).',
      onSelect: () => editBus(bus.id, 'Pauses with application', b => { b.pausesWithGame = !b.pausesWithGame }) },
    ...(!isBuiltinBus(bus.id) ? [
      { kind: 'separator' as const },
      { kind: 'item' as const, label: 'Delete', danger: true, onSelect: () => removeBus(bus.id),
        title: 'What feeds it feeds Master instead; samples routed to it play on SFX until a bus of its id exists.' },
    ] : []),
  ]

  return (
    <div className={cn('flex h-full w-[128px] shrink-0 flex-col gap-1 overflow-hidden rounded border border-border bg-surface p-1.5', isMaster && 'border-highlight/40')}
      onContextMenu={e => menu.open(e, items())}>
      <div className='flex items-center gap-1'>
        <span className='h-4 w-1 shrink-0 rounded-sm' style={{ background: color }} />
        {renaming ? (
          <input autoFocus defaultValue={bus.name} className='min-w-0 flex-1 rounded bg-control px-1 text-ui-xs outline-none'
            onBlur={e => { setRenaming(false); const v = e.target.value.trim(); if (v && v !== bus.name) editBus(bus.id, 'Rename bus', b => { b.name = v }) }}
            onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setRenaming(false) }} />
        ) : (
          <span className='min-w-0 flex-1 truncate text-ui-sm' title={`${bus.name} (${bus.id})${bus.kind === 'aux' ? ', an aux fed by sends' : ''}`}
            onDoubleClick={() => setRenaming(true)}>{bus.name}</span>
        )}
        <button type='button' className='rounded p-0.5 text-dim hover:text-fg' title='Bus menu' onClick={e => menu.open(e, items())}><Dots /></button>
      </div>

      {/* What is routed through the bus scrolls; the fader below takes the rest of the strip's height. */}
      <div className='flex max-h-[40%] min-h-0 shrink-0 flex-col gap-1 overflow-y-auto'>
      <EffectStack dense ids effects={bus.effects}
        onChange={(effects, final) => editBus(bus.id, 'Bus inserts', b => { b.effects = effects }, final)} />

      {bus.sends.length > 0 && (
        <div className='flex flex-col gap-0.5'>
          {bus.sends.map(send => (
            <div key={send.to} className='flex flex-col rounded bg-surface-raised px-1 py-0.5'
              onContextMenu={e => menu.open(e, [{ kind: 'item', label: 'Remove send', danger: true,
                onSelect: () => editBus(bus.id, 'Remove send', b => { b.sends = b.sends.filter(s => s.to !== send.to) }) }])}>
              <div className='flex items-center gap-1 text-ui-2xs'>
                <span className='h-3 w-3 shrink-0 text-dim'><SendIcon /></span>
                <span className='min-w-0 flex-1 truncate'>{nameOf(send.to)}</span>
                <button type='button' className={cn('rounded p-0.5', send.pre ? 'bg-accent/30 text-fg' : 'text-dim hover:text-fg')}
                  title={send.pre ? 'Pre-fader: the send ignores this bus\'s fader. Click for post-fader.' : 'Post-fader: the send follows this bus\'s fader. Click for pre-fader.'}
                  onClick={() => editBus(bus.id, 'Send tap', b => { const s = b.sends.find(x => x.to === send.to); if (s) s.pre = !s.pre })}>
                  <TapGlyph pre={send.pre} />
                </button>
              </div>
              <input type='range' min={-60} max={12} step={0.5} value={Math.max(-60, send.level)} className='w-full'
                title={`Send level ${formatDb(send.level)}`}
                onChange={e => editBus(bus.id, 'Send level', b => { const s = b.sends.find(x => x.to === send.to); if (s) s.level = Number(e.target.value) <= -60 ? -80 : Number(e.target.value) }, false)}
                onPointerUp={() => editBus(bus.id, 'Send level', () => {}, true)}
                onDoubleClick={() => editBus(bus.id, 'Send level', b => { const s = b.sends.find(x => x.to === send.to); if (s) s.level = 0 })} />
            </div>
          ))}
        </div>
      )}

      {!isMaster && (
        <select className='w-full rounded border border-border bg-control px-1 py-0.5 text-ui-xs' value={bus.output}
          title='Where this bus goes'
          onChange={e => editBus(bus.id, 'Bus output', b => { b.output = e.target.value })}>
          {outputs.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
      )}
      </div>

      <div className='flex items-center justify-between'>
        <div className={JOINED_GROUP_CLASS}>
          <button type='button' className={cn('px-1.5 py-0.5', bus.muted ? 'bg-danger/40 text-fg' : 'text-dim hover:text-fg')}
            title={bus.muted ? 'Muted: click to hear it' : 'Mute'} aria-pressed={bus.muted}
            onClick={() => editBus(bus.id, bus.muted ? 'Unmute' : 'Mute', b => { b.muted = !b.muted })}>
            <span className='block h-3.5 w-3.5'><MuteIcon /></span>
          </button>
          {!isMaster && (
            <button type='button' className={cn(JOINED_DIVIDER_CLASS, 'px-1.5 py-0.5', live?.solo ? 'bg-warning/40 text-fg' : 'text-dim hover:text-fg')}
              title={live?.solo ? 'Soloed: click to stop' : 'Solo: hear only this bus (and what it feeds). Never saved.'} aria-pressed={!!live?.solo}
              onClick={() => { mixer.setSolo(bus.id, !live?.solo); onLiveChange() }}>
              <span className='block h-3.5 w-3.5'><SoloIcon /></span>
            </button>
          )}
        </div>
        {live && live.duckDb < -0.5 && (
          <span className='text-ui-2xs tabular-nums text-warning' title='Turned down by a ducking rule right now'>{formatDb(live.duckDb, { decimals: 1, unit: false })}</span>
        )}
        {live?.soloMuted && <span className='block h-3 w-3 text-dim opacity-60' title='Silent while another bus is soloed'><SoloIcon /></span>}
      </div>

      <div className='flex min-h-0 flex-1 items-stretch justify-center gap-1'>
        <Fader value={bus.volume} live={liveVolume}
          onChange={(db, final) => editBus(bus.id, 'Fader', b => { b.volume = db }, final)} />
        <LevelMeter className='mb-6 w-2.5' paused={!metering} read={() => mixer.readMeter(bus.id)} />
      </div>
      {menu.element}
    </div>
  )
}
