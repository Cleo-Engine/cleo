import React, { useEffect } from 'react'
import { AudioManager } from 'cleo'
import { Button, DocScope, LockIcon, MeterIcon, UnlockIcon, cn } from '@cleo/app-kit/ui'
import { BusStrip } from './BusStrip'
import { SnapshotBar } from './SnapshotBar'
import { DuckingRules } from './DuckingRules'
import { useLiveMixer, useMixerEdit } from './useMixer'
import { editorPrefsStore, useEditorPrefs } from '../options/editorPrefs'

// The Mixer dock tab: the project's buses as channel strips, side by side, Master pinned on the right. Edits are the
// project's (ProjectSettings/audio.json), each one undo step; solo and the meters are the session's. Meters run only
// while this tab is on screen.

const PlusBus = ({ aux }: { aux?: boolean }) => (
  <svg viewBox='0 0 24 24' className='h-3.5 w-3.5' fill='none' stroke='currentColor' strokeWidth='2' strokeLinecap='round' aria-hidden>
    {aux ? <><circle cx='9' cy='12' r='5' /><path d='M9 9.5v5M6.5 12h5' /></> : <><rect x='4' y='4' width='10' height='16' rx='1.5' /><path d='M9 9v6M6 12h6' /></>}
    <path d='M18 8v8M15 12h6' strokeOpacity='0.5' />
  </svg>
)

export default function MixerPanel() {
  const { mixer, edit, editBus, addBus, removeBus } = useMixerEdit()
  const ids = mixer.buses.map(b => b.id)
  const { live, refresh } = useLiveMixer(ids)
  const { mixerMeters, pinMixerInPlay } = useEditorPrefs()

  // Meters cost an analyser per bus: on only while this tab is mounted and asked for.
  useEffect(() => (mixerMeters ? AudioManager.Instance.mixer.requestMetering() : undefined), [mixerMeters])

  const strips = mixer.buses.filter(b => b.id !== 'master')
  const master = mixer.buses.find(b => b.id === 'master')
  const strip = (id: string) => {
    const bus = mixer.buses.find(b => b.id === id)
    if (!bus) return null
    return (
      <BusStrip key={bus.id} bus={bus} config={mixer} live={live[bus.id]} metering={mixerMeters}
        editBus={editBus} removeBus={removeBus} onLiveChange={refresh} />
    )
  }

  return (
    <DocScope page='studio/audio' section='mixer'>
      <div className='flex h-full w-full flex-col overflow-hidden'>
        <div className='flex shrink-0 items-center gap-1 border-b border-border px-2 py-1'>
          <Button size='icon' variant='ghost' title='Add a bus: samples play on it, and it feeds another bus' onClick={() => addBus('bus')}>
            <PlusBus />
          </Button>
          <Button size='icon' variant='ghost' title='Add an aux: a return other buses send to (a shared reverb, say)' onClick={() => addBus('aux')}>
            <PlusBus aux />
          </Button>
          <div className='mx-1 h-4 border-l border-border' />
          <SnapshotBar mixer={mixer} edit={edit} />
          <DuckingRules mixer={mixer} edit={edit} />
          <div className='flex-1' />
          <Button size='icon' variant='ghost' active={mixerMeters} aria-pressed={mixerMeters}
            title={mixerMeters ? 'Meters on: each bus shows its level. Click to stop them.' : 'Show each bus\'s level'}
            onClick={() => editorPrefsStore.set({ mixerMeters: !mixerMeters })}>
            <span className='block h-3.5 w-3.5'><MeterIcon /></span>
          </Button>
          <Button size='icon' variant='ghost' active={pinMixerInPlay} aria-pressed={pinMixerInPlay}
            title={pinMixerInPlay ? 'Shown in Play: the Mixer stays under the viewport while the application plays. Click to unlock.' : 'Keep the Mixer under the viewport in Play'}
            onClick={() => editorPrefsStore.set({ pinMixerInPlay: !pinMixerInPlay })}>
            <span className='block h-3.5 w-3.5'>{pinMixerInPlay ? <LockIcon /> : <UnlockIcon />}</span>
          </Button>
        </div>
        <div className='flex min-h-0 flex-1 gap-1.5 p-1.5'>
          <div className='flex min-w-0 flex-1 items-stretch gap-1.5 overflow-x-auto overflow-y-hidden'>
            {strips.map(b => strip(b.id))}
          </div>
          {master && <div className={cn('flex shrink-0 items-stretch border-l border-border pl-1.5')}>{strip(master.id)}</div>}
        </div>
      </div>
    </DocScope>
  )
}
