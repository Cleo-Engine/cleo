import React, { useEffect, useState } from 'react'
import { AudioManager } from 'cleo'
import type { MixerConfig, SnapshotConfig, SnapshotValue } from 'cleo'
import {
  Button, JOINED_DIVIDER_CLASS, JOINED_GROUP_CLASS, NumberInput, Popover, SnapshotIcon, TextInput, Toggle, cn,
} from '@cleo/app-kit/ui'
import { formatDb } from '@cleo/app-kit/audio'

// The Mixer's snapshots: pick one to hear the mix crossfade to it (an audition, not saved), capture the mix as a new
// one, and edit one's name, fade and values. A snapshot names only what it changes; the rest keeps the live mix.

export interface SnapshotBarProps {
  mixer: MixerConfig
  edit: (label: string, fn: (config: MixerConfig) => MixerConfig, final?: boolean) => void
}

/** "Music fader", "SFX send to Environment", "Music EQ low": a snapshot path in words. */
export function describePath(mixer: MixerConfig, path: string): string {
  const [, bus, field, a, b] = path.split('.')
  const name = (id: string) => mixer.buses.find(x => x.id === id)?.name ?? id
  if (field === 'volume') return `${name(bus)} fader`
  if (field === 'muted') return `${name(bus)} mute`
  if (field === 'send') return `${name(bus)} send to ${name(a)}`
  if (field === 'fx') {
    const effect = mixer.buses.find(x => x.id === bus)?.effects.find(e => e.id === a)
    return `${name(bus)} ${effect?.kind ?? a} ${b}`
  }
  return path
}

const Gear = () => (
  <svg viewBox='0 0 24 24' className='h-3.5 w-3.5' fill='none' stroke='currentColor' strokeWidth='2' strokeLinecap='round' aria-hidden>
    <path d='M4 7h10M18 7h2M4 17h4M12 17h8' /><circle cx='16' cy='7' r='2' /><circle cx='10' cy='17' r='2' />
  </svg>
)

export function SnapshotBar({ mixer, edit }: SnapshotBarProps) {
  const engineMixer = AudioManager.Instance.mixer
  const [active, setActive] = useState<string | null>(engineMixer.activeSnapshot)
  // The running mixer is the truth (a script may have moved it in Play).
  useEffect(() => {
    const timer = setInterval(() => setActive(engineMixer.activeSnapshot), 300)
    return () => clearInterval(timer)
  }, [engineMixer])
  const selected = mixer.snapshots.find(s => s.id === active) ?? null

  const choose = (id: string) => {
    engineMixer.snapshot(id === '' ? null : id)
    setActive(id === '' ? null : id)
  }

  const capture = () => {
    let n = mixer.snapshots.length + 1
    while (mixer.snapshots.some(s => s.id === `snapshot-${n}`)) n++
    const snap: SnapshotConfig = { id: `snapshot-${n}`, name: `Snapshot ${n}`, fade: 1, values: engineMixer.captureValues() }
    edit('Capture snapshot', config => ({ ...config, snapshots: [...config.snapshots, snap] }))
    setTimeout(() => choose(snap.id), 0)
  }

  const editSnap = (id: string, label: string, fn: (s: SnapshotConfig) => void, final = true) =>
    edit(label, config => ({ ...config, snapshots: config.snapshots.map(s => { if (s.id !== id) return s; const c = structuredClone(s); fn(c); return c }) }), final)

  return (
    <div className={JOINED_GROUP_CLASS}>
      <span className='flex items-center px-1.5 text-dim' title='Snapshots: saved mixes an application crossfades between'>
        <span className='block h-3.5 w-3.5'><SnapshotIcon /></span>
      </span>
      <select className={cn(JOINED_DIVIDER_CLASS, 'max-w-[150px] bg-transparent px-1 text-ui-xs outline-none')} value={active ?? ''}
        title='Hear the mix crossfade to a snapshot (not saved: the project starts on the live mix)'
        onChange={e => choose(e.target.value)}>
        <option value=''>Live mix</option>
        {mixer.snapshots.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      <button type='button' className={cn(JOINED_DIVIDER_CLASS, 'px-1.5 text-dim hover:text-fg')}
        title='Capture the mix as it is now into a new snapshot' onClick={capture}>
        <svg viewBox='0 0 24 24' className='h-3.5 w-3.5' fill='none' stroke='currentColor' strokeWidth='2' strokeLinecap='round' aria-hidden>
          <path d='M12 5v14M5 12h14' />
        </svg>
      </button>
      {selected && (
        <Popover title='Edit this snapshot' triggerClassName={cn(JOINED_DIVIDER_CLASS, 'px-1.5 text-dim hover:text-fg')} trigger={<Gear />}>
          {close => (
            <SnapshotEditor mixer={mixer} snap={selected} edit={editSnap}
              onRecapture={() => editSnap(selected.id, 'Update snapshot', s => { s.values = engineMixer.captureValues() })}
              onDelete={() => { choose(''); edit('Delete snapshot', config => ({ ...config, snapshots: config.snapshots.filter(s => s.id !== selected.id) })); close() }} />
          )}
        </Popover>
      )}
    </div>
  )
}

function SnapshotEditor({ mixer, snap, edit, onRecapture, onDelete }: {
  mixer: MixerConfig
  snap: SnapshotConfig
  edit: (id: string, label: string, fn: (s: SnapshotConfig) => void, final?: boolean) => void
  onRecapture: () => void
  onDelete: () => void
}) {
  const setValue = (path: string, value: SnapshotValue, final = true) => edit(snap.id, 'Snapshot value', s => { s.values[path] = value }, final)
  return (
    <div className='flex w-[320px] flex-col gap-1.5 p-1'>
      <div className='flex items-center gap-1.5'>
        <TextInput value={snap.name} onChange={name => edit(snap.id, 'Rename snapshot', s => { s.name = name || s.name }, false)}
          onBlur={() => edit(snap.id, 'Rename snapshot', () => {}, true)} />
        <span className='shrink-0 text-ui-xs text-dim' title='Seconds a crossfade into it takes, unless the script says otherwise'>fade</span>
        <NumberInput className='w-14' min={0} max={30} step={0.1} value={snap.fade}
          onChange={fade => edit(snap.id, 'Snapshot fade', s => { s.fade = Math.max(0, Math.min(30, fade)) })} />
      </div>
      <div className='flex max-h-[260px] flex-col gap-0.5 overflow-y-auto'>
        {Object.entries(snap.values).length === 0 && <div className='text-ui-xs text-dim'>No values: the snapshot changes nothing.</div>}
        {Object.entries(snap.values).map(([path, value]) => (
          <div key={path} className='flex items-center gap-1.5 rounded bg-surface-raised px-1 py-0.5'>
            <span className='min-w-0 flex-1 truncate text-ui-xs' title={path}>{describePath(mixer, path)}</span>
            {typeof value === 'boolean'
              ? <Toggle checked={value} onChange={v => setValue(path, v)} />
              : <NumberInput className='w-20' step={path.endsWith('.volume') || path.includes('.send.') ? 0.5 : 1} value={value}
                  title={path.endsWith('.volume') || path.includes('.send.') ? formatDb(value) : undefined}
                  onChange={v => setValue(path, v)} />}
            <button type='button' className='rounded p-0.5 text-dim hover:text-danger-fg' title='Leave this value to the live mix'
              onClick={() => edit(snap.id, 'Snapshot value', s => { delete s.values[path] })}>
              <svg viewBox='0 0 24 24' className='h-3 w-3' fill='none' stroke='currentColor' strokeWidth='2.2' strokeLinecap='round' aria-hidden><path d='M6 6l12 12M18 6L6 18' /></svg>
            </button>
          </div>
        ))}
      </div>
      <div className='flex items-center justify-between gap-1.5'>
        <Button size='sm' variant='ghost' title='Replace its values with the mix as it is now' onClick={onRecapture}>Update from mix</Button>
        <Button size='sm' variant='ghost' className='text-danger-fg' title='Delete this snapshot' onClick={onDelete}>Delete</Button>
      </div>
    </div>
  )
}
