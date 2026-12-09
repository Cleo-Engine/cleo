import { Collapsable, Field, NumberInput, Select, TextInput, CloseIcon, ChevronLeftIcon, ChevronRightIcon, cn } from '@cleo/app-kit/ui'
import { MAX_EVENT_TRACKS } from 'cleo'
import type { MusicData } from 'cleo'
import { useMusic } from './MusicEditorContext'
import { snapBeat } from './chartEdit'
import {
  addTrack, eventAt, eventKey, moveEvents, moveTrack, removeEvents, removeTrack, renameEvent, renameTrack, setEventLength,
  setEventTrack, setEventValue, setTrackChannel,
} from './eventEdit'

// The music inspector's event-track cards: the song's event tracks (each a lane of events fired on one channel), and
// the events selected in the arrangement. Every edit is an undo step; documented in music.md.

const card = 'w-full p-2 flex flex-col gap-1'

const IconButton = (props: { title: string; onClick: () => void; danger?: boolean; className?: string; children: React.ReactNode }) => (
  <button type='button' className={cn('shrink-0 p-0.5 text-dim', props.danger ? 'hover:text-danger-fg' : 'hover:text-fg', props.className)} title={props.title}
    onClick={e => { e.stopPropagation(); props.onClick() }}>
    <span className='block h-3 w-3'>{props.children}</span>
  </button>
)

/** The Event tracks card: each track's name and channel, its place in the list, and removing it. */
export function EventTracksCard() {
  const { music, edit, select, selection } = useMusic()
  if (!music) return null
  const tracks = music.eventTracks ?? []
  const set = (change: (m: MusicData) => MusicData, label: string, coalesce?: string) => edit(change, { label, ...(coalesce ? { coalesce } : {}) })
  const selectedTrack = selection?.kind === 'event' && selection.keys.length ? selection.keys[0].split('\u0000')[0] : null
  return (
    <Collapsable title='Event tracks' persistKey='music.eventTracks' badge={tracks.length || undefined}
      right={tracks.length < MAX_EVENT_TRACKS ? (
        <button type='button' className='px-1 text-ui-sm text-dim hover:text-fg' title='Add an event track'
          onClick={e => { e.stopPropagation(); set(m => addTrack(m).music, 'Add event track') }}>+</button>
      ) : undefined}>
      <div className={card}>
        {tracks.map((t, i) => (
          <div key={t.id} className={cn('flex items-center gap-1 rounded', t.id === selectedTrack && 'bg-primary/10')}>
            <div className='min-w-0 flex-1' title='The track’s name'>
              <TextInput value={t.name} onChange={v => set(m => renameTrack(m, t.id, v), 'Rename event track', `track-name:${t.id}`)} />
            </div>
            <div className='w-24 shrink-0' title='The channel its events fire on: empty for the Music node’s'>
              <TextInput value={t.channel} placeholder='music' onChange={v => set(m => setTrackChannel(m, t.id, v), 'Event track channel', `track-channel:${t.id}`)} />
            </div>
            <IconButton title='Up: fires before the tracks below it when two events fall together' className={cn(i === 0 && 'invisible')}
              onClick={() => set(m => moveTrack(m, t.id, -1), 'Move event track')}><span className='block rotate-90'><ChevronLeftIcon /></span></IconButton>
            <IconButton title='Down' className={cn(i === tracks.length - 1 && 'invisible')}
              onClick={() => set(m => moveTrack(m, t.id, 1), 'Move event track')}><span className='block rotate-90'><ChevronRightIcon /></span></IconButton>
            <IconButton title='Remove this track and its events' danger onClick={() => { set(m => removeTrack(m, t.id), 'Remove event track'); select(null) }}><CloseIcon /></IconButton>
          </div>
        ))}
      </div>
    </Collapsable>
  )
}

/** The Event card: the events selected in the arrangement (one to set, or how many to remove). */
export function EventCard() {
  const { music, edit, selection, select, snap } = useMusic()
  if (!music || selection?.kind !== 'event' || selection.keys.length === 0) return null
  const keys = selection.keys
  const tracks = music.eventTracks ?? []
  const found = keys.map(k => eventAt(music, k)).filter(x => !!x)
  if (!found.length) return null
  const one = found.length === 1 ? found[0] : null
  const step = 1 / snap
  const rekey = (fn: (m: MusicData) => { music: MusicData; key: string }, label: string, coalesce?: string) => {
    let key = ''
    edit(m => { const r = fn(m); key = r.key; return r.music }, { label, ...(coalesce ? { coalesce } : {}) })
    if (key) select({ kind: 'event', keys: [key] })
  }
  return (
    <Collapsable title='Event' persistKey='music.event' badge={found.length > 1 ? found.length : undefined}>
      <div className={card}>
        {one && (() => {
          const key = eventKey(one.track.id, one.event)
          return (
            <>
              <Field label='Name'>
                <TextInput value={one.event.name} onChange={v => rekey(m => renameEvent(m, key, v), 'Rename event', `event-name:${one.track.id}`)} />
              </Field>
              <Field label='Beat'>
                <NumberInput value={one.event.beat} min={0} step={step}
                  onChange={v => rekey(m => { const r = moveEvents(m, [key], snapBeat(Math.max(0, v), snap) - one.event.beat, 0); return { music: r.music, key: r.keys[0] ?? key } }, 'Event beat')} />
              </Field>
              <Field label='Track'>
                <Select className='w-full' value={one.track.id} onChange={e => rekey(m => setEventTrack(m, key, e.target.value), 'Event track')}>
                  {tracks.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                </Select>
              </Field>
              <Field label='Length'>
                <NumberInput value={one.event.length ?? 0} min={0} step={step}
                  onChange={v => edit(m => setEventLength(m, key, snapBeat(Math.max(0, v), snap)), { label: 'Event length' })} />
              </Field>
              <Field label='Value'>
                <TextInput value={one.event.value === undefined ? '' : String(one.event.value)}
                  onChange={v => edit(m => setEventValue(m, key, v), { label: 'Event value', coalesce: `event-value:${key}` })} />
              </Field>
            </>
          )
        })()}
        {!one && <span className='text-ui-sm text-dim'>{found.length} events selected.</span>}
        <div className='flex justify-end'>
          <button type='button' className='rounded border border-border px-2 py-0.5 text-ui-xs text-dim hover:text-danger-fg'
            title='Remove the selected events (Delete)' onClick={() => { edit(m => removeEvents(m, keys), { label: 'Delete events' }); select(null) }}>
            <span className='block h-3 w-3'><CloseIcon /></span>
          </button>
        </div>
      </div>
    </Collapsable>
  )
}
