import { useMemo } from 'react'
import { musicPartId, MUSIC_QUANTIZE } from 'cleo'
import type { MusicData, MusicQuantize } from 'cleo'
import {
  Collapsable, ComboSelect, DocScope, Field, NumberInput, Select, Slider, TextInput, Toggle, CloseIcon, PlayIcon, cn,
} from '@cleo/app-kit/ui'
import { useCleoEngine } from '../EngineContext'
import { useMusic } from './MusicEditorContext'
import TempoFields from './TempoFields'
import { EventCard, EventTracksCard } from './EventCards'
import { loopBarsOf, setSectionLoopBars } from './sectionEdit'

// The music inspector, hosted in Properties: the music's clock (with its tempo and meter changes), its event tracks and
// the events selected, its stems, the selected section, the moves between sections and its stingers.
// Every edit is an undo step; documented in music.md.

const card = 'w-full p-2 flex flex-col gap-1'
const AT_LABEL: Record<MusicQuantize, string> = { now: 'At once', beat: 'Next beat', bar: 'Next bar', end: 'Section end' }

/** A small ✕ that removes a row. */
const Remove = (props: { title: string; onClick: () => void }) => (
  <button type='button' className='shrink-0 p-0.5 text-dim hover:text-danger-fg' title={props.title} onClick={props.onClick}>
    <span className='block h-3 w-3'><CloseIcon /></span>
  </button>
)

/** A + that adds a row, in a card's header. */
const Add = (props: { title: string; onClick: () => void }) => (
  <button type='button' className='px-1 text-ui-sm text-dim hover:text-fg' title={props.title}
    onClick={e => { e.stopPropagation(); props.onClick() }}>+</button>
)

export default function MusicProperties() {
  const { music, edit, selection, select, preview } = useMusic()
  const { soundSamples } = useCleoEngine()
  const samples = useMemo(() => soundSamples.map(s => ({ value: s.id, label: s.name })), [soundSamples])
  if (!music) return null
  const set = (change: (m: MusicData) => MusicData, label: string, coalesce?: string) => edit(change, { label, ...(coalesce ? { coalesce } : {}) })
  const sectionChoices = music.sections.map(s => ({ value: s.id, label: s.name }))
  const anyChoices = [{ value: '*', label: 'Any' }, ...sectionChoices]
  const section = selection?.kind === 'section' ? music.sections.find(s => s.id === selection.id) ?? null : null

  return (
    <DocScope page='studio/music'>
      <div className='flex flex-col'>
        <Collapsable title='Clock' persistKey='music.clock'>
          <div className={card}>
            <Field label='Tempo'><NumberInput value={music.tempo} min={20} max={400} step={1} onChange={v => set(m => ({ ...m, tempo: v }), 'Tempo', 'tempo')} /></Field>
            <Field label='Beats per bar'><NumberInput value={music.beatsPerBar} min={1} max={16} step={1} onChange={v => set(m => ({ ...m, beatsPerBar: Math.round(v) }), 'Beats per bar', 'bpb')} /></Field>
            <Field label='Offset'><NumberInput value={music.offset} min={0} max={600} step={0.001} onChange={v => set(m => ({ ...m, offset: v }), 'Offset', 'offset')} /></Field>
            <Field label='Start'>
              <Select className='w-full' value={music.start ?? ''} onChange={e => set(m => ({ ...m, start: e.target.value || null }), 'Start section')}>
                {music.sections.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </Field>
            <TempoFields />
          </div>
        </Collapsable>

        <EventTracksCard />
        <EventCard />

        <Collapsable title='Stems' persistKey='music.stems' badge={music.stems.length || undefined}
          right={<Add title='Add a stem' onClick={() => {
            const id = musicPartId('stem')
            set(m => ({ ...m, stems: [...m.stems, { id, name: `Stem ${m.stems.length + 1}`, sampleId: soundSamples[0]?.id ?? '', volume: 0 }] }), 'Add stem')
            select({ kind: 'stem', id })
          }} />}>
          <div className={card}>
            {music.stems.map(stem => {
              const open = selection?.kind === 'stem' && selection.id === stem.id
              return (
                <div key={stem.id} className={cn('rounded border border-border p-1', open && 'border-highlight')}>
                  <div className='flex items-center gap-1'>
                    <button type='button' className='min-w-0 flex-1 truncate text-left text-ui-sm' onClick={() => select({ kind: 'stem', id: stem.id })}>{stem.name}</button>
                    <Remove title='Remove this stem' onClick={() => set(m => ({ ...m, stems: m.stems.filter(s => s.id !== stem.id) }), 'Remove stem')} />
                  </div>
                  {open && (
                    <div className='mt-1 flex flex-col gap-1'>
                      <Field label='Name'><TextInput value={stem.name} onChange={v => set(m => ({ ...m, stems: m.stems.map(s => (s.id === stem.id ? { ...s, name: v } : s)) }), 'Rename stem', `stem-name:${stem.id}`)} /></Field>
                      <Field label='Sample'>
                        <ComboSelect value={stem.sampleId} choices={samples} noun='sound sample' allowCustom={false} allowEmpty={false}
                          onChange={id => set(m => ({ ...m, stems: m.stems.map(s => (s.id === stem.id ? { ...s, sampleId: id } : s)) }), 'Stem sample')} />
                      </Field>
                      <Slider label='Volume' min={-60} max={12} step={0.5} unit='db' value={stem.volume} readoutClassName='w-[62px]'
                        onChange={v => set(m => ({ ...m, stems: m.stems.map(s => (s.id === stem.id ? { ...s, volume: v } : s)) }), 'Stem volume', `stem-vol:${stem.id}`)} />
                      <Field label='Intensity'>
                        <Toggle checked={!!stem.intensity} onChange={on => set(m => ({ ...m, stems: m.stems.map(s => (s.id === stem.id ? { ...s, intensity: on ? [0.5, 1] as [number, number] : undefined } : s)) }), 'Stem intensity')} />
                      </Field>
                      {stem.intensity && (
                        <>
                          <Slider label='From' min={0} max={1} step={0.01} unit='%' value={stem.intensity[0]} readoutClassName='w-[62px]'
                            onChange={v => set(m => ({ ...m, stems: m.stems.map(s => (s.id === stem.id ? { ...s, intensity: [v, Math.max(v, s.intensity![1])] as [number, number] } : s)) }), 'Stem intensity', `stem-lo:${stem.id}`)} />
                          <Slider label='To' min={0} max={1} step={0.01} unit='%' value={stem.intensity[1]} readoutClassName='w-[62px]'
                            onChange={v => set(m => ({ ...m, stems: m.stems.map(s => (s.id === stem.id ? { ...s, intensity: [Math.min(v, s.intensity![0]), v] as [number, number] } : s)) }), 'Stem intensity', `stem-hi:${stem.id}`)} />
                        </>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </Collapsable>

        <Collapsable title='Section' persistKey='music.section'>
          <div className={card}>
            {!section && <span className='text-ui-sm text-dim'>Select a section in the arrangement.</span>}
            {section && (
              <>
                <Field label='Name'><TextInput value={section.name} onChange={v => set(m => ({ ...m, sections: m.sections.map(s => (s.id === section.id ? { ...s, name: v } : s)) }), 'Rename section', `sec-name:${section.id}`)} /></Field>
                <Field label='Start bar'><NumberInput value={section.startBar} min={1} step={1} onChange={v => set(m => ({ ...m, sections: m.sections.map(s => (s.id === section.id ? { ...s, startBar: Math.max(1, Math.round(v)) } : s)) }), 'Section start', `sec-start:${section.id}`)} /></Field>
                <Field label='Bars'><NumberInput value={section.bars} min={1} step={1} onChange={v => set(m => ({ ...m, sections: m.sections.map(s => (s.id === section.id ? { ...s, bars: Math.max(1, Math.round(v)) } : s)) }), 'Section length', `sec-bars:${section.id}`)} /></Field>
                <Field label='Loop'><Toggle checked={section.loop} onChange={on => set(m => ({ ...m, sections: m.sections.map(s => (s.id === section.id ? { ...s, loop: on } : s)) }), 'Section loop')} /></Field>
                {section.loop && (() => {
                  const { from, to } = loopBarsOf(section)
                  const whole = from === 1 && to === section.bars
                  return (
                    <Field label='Loop bars'>
                      <div className='flex w-full items-center gap-1'>
                        <NumberInput className='w-14' value={from} min={1} max={section.bars} step={1}
                          title='The first bar that goes round (1: the section’s first). The bars before it play once, on the way in'
                          onChange={v => set(m => setSectionLoopBars(m, section.id, Math.min(Math.round(v), to), to), 'Loop bars', `sec-loop:${section.id}`)} />
                        <span className='text-ui-xs text-dim'>to</span>
                        <NumberInput className='w-14' value={to} min={1} max={section.bars} step={1}
                          title='The last bar that goes round. The bars after it are not played while it loops'
                          onChange={v => set(m => setSectionLoopBars(m, section.id, from, Math.max(Math.round(v), from)), 'Loop bars', `sec-loop:${section.id}`)} />
                        <span className='text-ui-xs text-dim'>of {section.bars}</span>
                        {!whole && (
                          <button type='button' className='ml-auto rounded border border-border px-1.5 py-0.5 text-ui-xs text-dim hover:text-fg'
                            title='Loop the whole section again' onClick={() => set(m => setSectionLoopBars(m, section.id, 1, section.bars), 'Loop the whole section')}>All</button>
                        )}
                      </div>
                    </Field>
                  )
                })()}
                {!section.loop && (
                  <Field label='Then'>
                    <Select className='w-full' value={section.next ?? ''} onChange={e => set(m => ({ ...m, sections: m.sections.map(s => (s.id === section.id ? { ...s, next: e.target.value || null } : s)) }), 'Next section')}>
                      <option value=''>The music ends</option>
                      {music.sections.filter(s => s.id !== section.id).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </Select>
                  </Field>
                )}
                <div className='flex gap-1'>
                  <button type='button' className='flex items-center gap-1 rounded border border-border px-2 py-0.5 text-ui-xs text-dim hover:text-fg' title='Play from this section' onClick={() => preview.play(section.id)}>
                    <span className='block h-3 w-3'><PlayIcon /></span>
                  </button>
                  <button type='button' className='ml-auto rounded border border-border px-2 py-0.5 text-ui-xs text-dim hover:text-danger-fg' title='Remove this section'
                    onClick={() => { set(m => ({ ...m, sections: m.sections.filter(s => s.id !== section.id) }), 'Remove section'); select(null) }}>
                    <span className='block h-3 w-3'><CloseIcon /></span>
                  </button>
                </div>
              </>
            )}
          </div>
        </Collapsable>

        <Collapsable title='Transitions' persistKey='music.transitions' badge={music.transitions.length || undefined}
          right={<Add title='Add a rule for moving between sections' onClick={() => set(m => ({ ...m, transitions: [...m.transitions, { id: musicPartId('transition'), from: '*', to: '*', at: 'bar', fade: 0 }] }), 'Add transition')} />}>
          <div className={card}>
            {music.transitions.length === 0 && <span className='text-ui-sm text-dim'>Without a rule, a move lands on the next bar, cut.</span>}
            {music.transitions.map(t => (
              <div key={t.id} className='flex flex-col gap-1 rounded border border-border p-1'>
                <div className='flex items-center gap-1'>
                  <div className='min-w-0 flex-1'><ComboSelect value={t.from} choices={anyChoices} noun='section' allowCustom={false} allowEmpty={false}
                    onChange={v => set(m => ({ ...m, transitions: m.transitions.map(x => (x.id === t.id ? { ...x, from: v } : x)) }), 'Transition from')} /></div>
                  <span className='text-dim'>→</span>
                  <div className='min-w-0 flex-1'><ComboSelect value={t.to} choices={anyChoices} noun='section' allowCustom={false} allowEmpty={false}
                    onChange={v => set(m => ({ ...m, transitions: m.transitions.map(x => (x.id === t.id ? { ...x, to: v } : x)) }), 'Transition to')} /></div>
                  <Remove title='Remove this rule' onClick={() => set(m => ({ ...m, transitions: m.transitions.filter(x => x.id !== t.id) }), 'Remove transition')} />
                </div>
                <Field label='At'>
                  <Select className='w-full' value={t.at} onChange={e => set(m => ({ ...m, transitions: m.transitions.map(x => (x.id === t.id ? { ...x, at: e.target.value as MusicQuantize } : x)) }), 'Transition timing')}>
                    {MUSIC_QUANTIZE.map(q => <option key={q} value={q}>{AT_LABEL[q]}</option>)}
                  </Select>
                </Field>
                <Slider label='Fade' min={0} max={8} step={0.05} unit='s' value={t.fade} readoutClassName='w-[62px]'
                  onChange={v => set(m => ({ ...m, transitions: m.transitions.map(x => (x.id === t.id ? { ...x, fade: v } : x)) }), 'Transition fade', `tr-fade:${t.id}`)} />
              </div>
            ))}
          </div>
        </Collapsable>

        <Collapsable title='Stingers' persistKey='music.stingers' badge={music.stingers.length || undefined}
          right={<Add title='Add a stinger' onClick={() => set(m => ({ ...m, stingers: [...m.stingers, { id: musicPartId('stinger'), name: `Stinger ${m.stingers.length + 1}`, sampleId: soundSamples[0]?.id ?? '', slice: '', at: 'beat', volume: 0 }] }), 'Add stinger')} />}>
          <div className={card}>
            {music.stingers.map(s => {
              const slices = soundSamples.find(x => x.id === s.sampleId)?.settings.slices ?? []
              return (
                <div key={s.id} className='flex flex-col gap-1 rounded border border-border p-1'>
                  <div className='flex items-center gap-1'>
                    <div className='min-w-0 flex-1'><TextInput value={s.name} onChange={v => set(m => ({ ...m, stingers: m.stingers.map(x => (x.id === s.id ? { ...x, name: v } : x)) }), 'Rename stinger', `st-name:${s.id}`)} /></div>
                    <button type='button' className='p-0.5 text-dim hover:text-fg' title='Lay it over the preview now' onClick={() => preview.stinger(s.id)}><span className='block h-3 w-3'><PlayIcon /></span></button>
                    <Remove title='Remove this stinger' onClick={() => set(m => ({ ...m, stingers: m.stingers.filter(x => x.id !== s.id) }), 'Remove stinger')} />
                  </div>
                  <Field label='Sample'>
                    <ComboSelect value={s.sampleId} choices={samples} noun='sound sample' allowCustom={false} allowEmpty={false}
                      onChange={id => set(m => ({ ...m, stingers: m.stingers.map(x => (x.id === s.id ? { ...x, sampleId: id, slice: '' } : x)) }), 'Stinger sample')} />
                  </Field>
                  {slices.length > 0 && (
                    <Field label='Slice'>
                      <ComboSelect value={s.slice} choices={slices.map(c => ({ value: c.name }))} noun='slice' allowCustom={false}
                        onChange={v => set(m => ({ ...m, stingers: m.stingers.map(x => (x.id === s.id ? { ...x, slice: v } : x)) }), 'Stinger slice')} />
                    </Field>
                  )}
                  <Field label='At'>
                    <Select className='w-full' value={s.at} onChange={e => set(m => ({ ...m, stingers: m.stingers.map(x => (x.id === s.id ? { ...x, at: e.target.value as 'now' | 'beat' | 'bar' } : x)) }), 'Stinger timing')}>
                      {(['now', 'beat', 'bar'] as const).map(q => <option key={q} value={q}>{AT_LABEL[q]}</option>)}
                    </Select>
                  </Field>
                  <Slider label='Volume' min={-60} max={12} step={0.5} unit='db' value={s.volume} readoutClassName='w-[62px]'
                    onChange={v => set(m => ({ ...m, stingers: m.stingers.map(x => (x.id === s.id ? { ...x, volume: v } : x)) }), 'Stinger volume', `st-vol:${s.id}`)} />
                </div>
              )
            })}
          </div>
        </Collapsable>

      </div>
    </DocScope>
  )
}
