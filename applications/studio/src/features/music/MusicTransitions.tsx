import { musicPartId, MUSIC_QUANTIZE } from 'cleo'
import type { MusicData, MusicQuantize } from 'cleo'
import { Button, ComboSelect, DocScope, Field, Select, Slider, cn, hintClass } from '@cleo/app-kit/ui'
import { PlusIcon } from '@cleo/app-kit/assets/AssetToolbar'
import { useMusic } from './MusicEditorContext'
import { AT_LABEL, Remove, card } from './MusicProperties'

// The music tab's Transitions dock panel, the tab beside Music: the rules for moving between sections, each a from and
// a to (a section or Any), when the move lands and how long it fades. A panel of its own rather than a card in Music,
// so the rules keep the rail's height while the arrangement's cards are open. Every edit is an undo step; documented
// in music.md.

export default function MusicTransitions() {
  const { music, edit } = useMusic()
  if (!music) return null
  const set = (change: (m: MusicData) => MusicData, label: string, coalesce?: string) => edit(change, { label, ...(coalesce ? { coalesce } : {}) })
  const choices = [{ value: '*', label: 'Any' }, ...music.sections.map(s => ({ value: s.id, label: s.name }))]
  const count = music.transitions.length

  return (
    // The Transitions section of music.md, as its card used to give it: its At and Fade rows are that table's.
    <DocScope page='studio/music' section='transitions'>
      <div className='flex flex-col'>
        <div className='flex h-[30px] shrink-0 items-center gap-2 border-b border-border-subtle bg-surface-sunken px-2'>
          <span className={cn(hintClass, 'min-w-0 flex-1 truncate')}>
            {count ? `${count} rule${count === 1 ? '' : 's'}: a move takes the one that names its sections most closely` : 'Without a rule, a move lands on the next bar, cut.'}
          </span>
          <Button size='sm' className='h-[22px] shrink-0 gap-1' title='Add a rule for moving between sections'
            onClick={() => set(m => ({ ...m, transitions: [...m.transitions, { id: musicPartId('transition'), from: '*', to: '*', at: 'bar', fade: 0 }] }), 'Add transition')}>
            <PlusIcon />Rule
          </Button>
        </div>
        <div className={card}>
          {music.transitions.map(t => (
            <div key={t.id} className='flex flex-col gap-1 rounded border border-border p-1'>
              <div className='flex items-center gap-1'>
                <div className='min-w-0 flex-1'><ComboSelect value={t.from} choices={choices} noun='section' allowCustom={false} allowEmpty={false}
                  onChange={v => set(m => ({ ...m, transitions: m.transitions.map(x => (x.id === t.id ? { ...x, from: v } : x)) }), 'Transition from')} /></div>
                <span className='text-dim'>→</span>
                <div className='min-w-0 flex-1'><ComboSelect value={t.to} choices={choices} noun='section' allowCustom={false} allowEmpty={false}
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
      </div>
    </DocScope>
  )
}
