import { Collapsable, Field, NumberInput, TextInput, CloseIcon, CopyIcon, cn } from '@cleo/app-kit/ui'
import { MAX_CHART_LANES } from 'cleo'
import type { MusicData } from 'cleo'
import { useMusic } from './MusicEditorContext'
import { addChart, addLane, duplicateChart, moveNotes, noteKey, removeChart, removeLane, removeNotes, renameChart, renameLane, setNoteLength, setNoteTag, snapBeat } from './chartEdit'

// The music inspector's rhythm cards, beside the song's own: the song's charts (one per difficulty) with the lanes of
// the one being edited, and the notes selected in the arrangement. Every edit is an undo step; documented in music.md.

const card = 'w-full p-2 flex flex-col gap-1'

const IconButton = (props: { title: string; onClick: () => void; danger?: boolean; children: React.ReactNode }) => (
  <button type='button' className={cn('shrink-0 p-0.5 text-dim', props.danger ? 'hover:text-danger-fg' : 'hover:text-fg')} title={props.title}
    onClick={e => { e.stopPropagation(); props.onClick() }}>
    <span className='block h-3 w-3'>{props.children}</span>
  </button>
)

/** The Charts card: the song's charts, and the lanes of the one being edited. */
export function ChartsCard() {
  const { music, edit, chart, chartId, setChartId, select } = useMusic()
  if (!music) return null
  const charts = music.charts ?? []
  const set = (change: (m: MusicData) => MusicData, label: string, coalesce?: string) => edit(change, { label, ...(coalesce ? { coalesce } : {}) })
  const add = () => {
    let made = ''
    set(m => { const r = addChart(m); made = r.id; return r.music }, 'Add chart')
    if (made) setChartId(made)
  }
  return (
    <Collapsable title='Charts' persistKey='music.charts' badge={charts.length || undefined}
      right={<button type='button' className='px-1 text-ui-sm text-dim hover:text-fg' title='Add a chart'
        onClick={e => { e.stopPropagation(); add() }}>+</button>}>
      <div className={card}>
        {charts.map(c => (
          <div key={c.id} className={cn('flex items-center gap-1 rounded', c.id === chartId && 'bg-primary/10')}>
            <button type='button' className='shrink-0 px-1 py-1' title='Edit this chart in the arrangement'
              onClick={() => { setChartId(c.id); select(null) }}>
              <span className={cn('block h-2.5 w-2.5 rounded-full border', c.id === chartId ? 'border-highlight bg-highlight' : 'border-dim')} />
            </button>
            <div className='min-w-0 flex-1'>
              <TextInput value={c.name} onChange={v => set(m => renameChart(m, c.id, v), 'Rename chart', `chart-name:${c.id}`)} />
            </div>
            <span className='shrink-0 text-ui-2xs tabular-nums text-dim' title='Its notes'>{c.notes.length}</span>
            <IconButton title='Copy this chart (a harder one, from this)' onClick={() => {
              let made = ''
              set(m => { const r = duplicateChart(m, c.id); made = r.id; return r.music }, 'Copy chart')
              if (made) setChartId(made)
            }}><CopyIcon /></IconButton>
            <IconButton title='Remove this chart' danger onClick={() => { set(m => removeChart(m, c.id), 'Remove chart'); if (c.id === chartId) setChartId(null) }}><CloseIcon /></IconButton>
          </div>
        ))}
        {chart && (
          <div className='mt-1 flex flex-col gap-1 border-t border-border pt-1'>
            <div className='flex items-center text-ui-xs text-dim'>
              <span className='flex-1'>Lanes</span>
              {chart.lanes.length < MAX_CHART_LANES && (
                <button type='button' className='px-1 text-ui-sm hover:text-fg' title='Add a lane' onClick={() => set(m => addLane(m, chart.id), 'Add lane')}>+</button>
              )}
            </div>
            {chart.lanes.map((lane, i) => (
              <div key={lane.id} className='flex items-center gap-1'>
                <span className='w-4 shrink-0 text-right text-ui-2xs tabular-nums text-dim' title={i < 9 ? `Key ${i + 1} records into it` : undefined}>{i + 1}</span>
                <div className='min-w-0 flex-1'>
                  <TextInput value={lane.name} onChange={v => set(m => renameLane(m, chart.id, i, v), 'Rename lane', `lane-name:${lane.id}`)} />
                </div>
                {chart.lanes.length > 1 && (
                  <IconButton title='Remove this lane and its notes' danger onClick={() => { set(m => removeLane(m, chart.id, i), 'Remove lane'); select(null) }}><CloseIcon /></IconButton>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </Collapsable>
  )
}

/** The Note card: the notes selected in the arrangement (one to set, or how many to move or remove). */
export function NoteCard() {
  const { music, edit, chart, selection, select, snap } = useMusic()
  if (!music || !chart || selection?.kind !== 'note' || selection.keys.length === 0) return null
  const keys = selection.keys
  const notes = chart.notes.filter(n => keys.includes(noteKey(n)))
  const one = notes.length === 1 ? notes[0] : null
  const step = 1 / snap
  const move = (beats: number, lanes: number, label: string) => {
    let moved: string[] = []
    edit(m => { const r = moveNotes(m, chart.id, keys, beats, lanes); moved = r.keys; return r.music }, { label })
    select({ kind: 'note', keys: moved })
  }
  return (
    <Collapsable title='Note' persistKey='music.note' badge={notes.length > 1 ? notes.length : undefined}>
      <div className={card}>
        {one && (
          <>
            <Field label='Beat'>
              <NumberInput value={one.beat} min={0} step={step} onChange={v => move(snapBeat(Math.max(0, v), snap) - one.beat, 0, 'Note beat')} />
            </Field>
            <Field label='Lane'>
              <NumberInput value={one.lane + 1} min={1} max={chart.lanes.length} step={1} onChange={v => move(0, Math.round(v) - 1 - one.lane, 'Note lane')} />
            </Field>
            <Field label='Length'>
              <NumberInput value={one.length ?? 0} min={0} step={step} onChange={v => edit(m => setNoteLength(m, chart.id, noteKey(one), snapBeat(Math.max(0, v), snap)), { label: 'Note length' })} />
            </Field>
            <Field label='Tag'>
              <TextInput value={one.tag ?? ''} onChange={v => edit(m => setNoteTag(m, chart.id, noteKey(one), v), { label: 'Note tag', coalesce: `note-tag:${noteKey(one)}` })} />
            </Field>
          </>
        )}
        {!one && <span className='text-ui-sm text-dim'>{notes.length} notes selected.</span>}
        <div className='flex justify-end'>
          <button type='button' className='rounded border border-border px-2 py-0.5 text-ui-xs text-dim hover:text-danger-fg'
            title='Remove the selected notes (Delete)' onClick={() => { edit(m => removeNotes(m, chart.id, keys), { label: 'Delete notes' }); select(null) }}>
            <span className='block h-3 w-3'><CloseIcon /></span>
          </button>
        </div>
      </div>
    </Collapsable>
  )
}
