import { useMemo, useState } from 'react'
import { Logger, dialoguePartId, nextSpeakerColor } from 'cleo'
import type { DialogueData, DialogueLine } from 'cleo'
import {
  Button, Collapsable, ColorInput, ComboSelect, DocScope, Field, NumberInput, Select, Slider, TextInput, CloseIcon, colorToHex,
} from '@cleo/app-kit/ui'
import { useCleoEngine } from '../EngineContext'
import { useDialogue } from './DialogueEditorContext'
import { bakeLineMouth, linesToBake, mouthStateOf } from './lipSync'

// The dialogue inspector, hosted in Properties: how the lines play, who speaks, and the selected line. Every edit is an
// undo step; documented in dialogue.md.

const card = 'w-full p-2 flex flex-col gap-1'

export default function DialogueProperties() {
  const { dialogue, edit, lineId } = useDialogue()
  const { soundSamples } = useCleoEngine()
  const samples = useMemo(() => soundSamples.map(s => ({ value: s.id, label: s.name })), [soundSamples])
  // Lip sync: the lines being baked now (a bake takes a moment; the first loads the speech models).
  const [baking, setBaking] = useState<ReadonlySet<string>>(new Set())
  if (!dialogue) return null
  const set = (change: (d: DialogueData) => DialogueData, label: string, coalesce?: string) => edit(change, { label, ...(coalesce ? { coalesce } : {}) })
  const line = dialogue.lines.find(l => l.id === lineId) ?? null
  const setLine = (patch: Partial<DialogueLine>, label: string, coalesce?: string) =>
    line && set(d => ({ ...d, lines: d.lines.map(l => (l.id === line.id ? { ...l, ...patch } : l)) }), label, coalesce)
  const slices = line ? soundSamples.find(s => s.id === line.sampleId)?.settings.slices ?? [] : []
  const bake = async (targets: readonly DialogueLine[]) => {
    setBaking(prev => new Set([...prev, ...targets.map(l => l.id)]))
    for (const l of targets) {
      try {
        const sliceList = soundSamples.find(s => s.id === l.sampleId)?.settings.slices ?? []
        const mouth = await bakeLineMouth(l, sliceList)
        edit(d => ({ ...d, lines: d.lines.map(x => (x.id === l.id ? { ...x, mouth } : x)) }), { label: 'Bake lip sync' })
      } catch (e) {
        Logger.error(`Lip sync for "${l.text || l.id}": ${e instanceof Error ? e.message : e}`, 'Studio')
      } finally {
        setBaking(prev => { const next = new Set(prev); next.delete(l.id); return next })
      }
    }
  }
  const toBake = linesToBake(dialogue.lines)

  return (
    <DocScope page='studio/dialogue'>
      <div className='flex flex-col'>
        <Collapsable title='Dialogue' persistKey='dialogue.main'>
          <div className={card}>
            <Field label='Mode'>
              <Select className='w-full' value={dialogue.mode} onChange={e => set(d => ({ ...d, mode: e.target.value as 'sequence' | 'random' }), 'Mode')}>
                <option value='sequence'>In order</option>
                <option value='random'>A random line (barks)</option>
              </Select>
            </Field>
            <Slider label='Gap' min={0} max={3} step={0.05} unit='s' value={dialogue.gap} readoutClassName='w-[62px]'
              onChange={v => set(d => ({ ...d, gap: v }), 'Gap', 'gap')} />
            <Field label='Lip sync' doc='studio/dialogue#lip-sync::Lip sync' as='div'>
              <div className='flex items-center gap-1 min-w-0'>
                <span className='flex-1 min-w-0 truncate text-ui-sm text-dim'>
                  {baking.size ? `Baking ${baking.size}…` : toBake.length ? `${toBake.length} line${toBake.length === 1 ? '' : 's'} to bake` : 'Every voiced line baked'}
                </span>
                <Button size='sm' variant='subtle' disabled={!toBake.length || baking.size > 0}
                        title='Bake the mouth shapes of every voiced line not baked yet, or baked from another voice or other words'
                        onClick={() => void bake(toBake)}>Bake all</Button>
              </div>
            </Field>
          </div>
        </Collapsable>

        <Collapsable title='Speakers' persistKey='dialogue.speakers' badge={dialogue.speakers.length || undefined}
          right={<button type='button' className='px-1 text-ui-sm text-dim hover:text-fg' title='Add a speaker'
            onClick={e => { e.stopPropagation(); set(d => ({ ...d, speakers: [...d.speakers, { id: dialoguePartId('speaker'), name: `Speaker ${d.speakers.length + 1}`, color: nextSpeakerColor(d), node: '' }] }), 'Add speaker') }}>+</button>}>
          <div className={card}>
            {dialogue.speakers.map(sp => (
              <div key={sp.id} className='flex flex-col gap-1 rounded border border-border p-1'>
                <div className='flex items-center gap-1'>
                  <ColorInput color={sp.color} onChange={rgb => set(d => ({ ...d, speakers: d.speakers.map(s => (s.id === sp.id ? { ...s, color: colorToHex(rgb) } : s)) }), 'Speaker colour', `sp-col:${sp.id}`)} />
                  <div className='min-w-0 flex-1'><TextInput value={sp.name} onChange={v => set(d => ({ ...d, speakers: d.speakers.map(s => (s.id === sp.id ? { ...s, name: v } : s)) }), 'Rename speaker', `sp-name:${sp.id}`)} /></div>
                  <button type='button' className='p-0.5 text-dim hover:text-danger-fg' title='Remove this speaker'
                    onClick={() => set(d => ({ ...d, speakers: d.speakers.filter(s => s.id !== sp.id), lines: d.lines.map(l => (l.speaker === sp.id ? { ...l, speaker: '' } : l)) }), 'Remove speaker')}>
                    <span className='block h-3 w-3'><CloseIcon /></span>
                  </button>
                </div>
                <Field label='At node'>
                  <TextInput value={sp.node} onChange={v => set(d => ({ ...d, speakers: d.speakers.map(s => (s.id === sp.id ? { ...s, node: v } : s)) }), 'Speaker node', `sp-node:${sp.id}`)} />
                </Field>
              </div>
            ))}
          </div>
        </Collapsable>

        <Collapsable title='Line' persistKey='dialogue.line'>
          <div className={card}>
            {!line && <span className='text-ui-sm text-dim'>Select a line.</span>}
            {line && (
              <>
                <Field label='Voice'>
                  <ComboSelect value={line.sampleId} choices={samples} noun='sound sample' allowCustom={false}
                    onChange={id => setLine({ sampleId: id, slice: '' }, 'Line voice')} />
                </Field>
                {slices.length > 0 && (
                  <Field label='Slice'>
                    <ComboSelect value={line.slice} choices={slices.map(s => ({ value: s.name }))} noun='slice' allowCustom={false}
                      onChange={v => setLine({ slice: v }, 'Line slice')} />
                  </Field>
                )}
                <Field label='Caption'>
                  <textarea className='min-h-[3rem] w-full resize-y rounded border border-border bg-control px-1.5 py-1 text-ui-sm'
                    value={line.text} onChange={e => setLine({ text: e.target.value }, 'Line text', `text:${line.id}`)} />
                </Field>
                <Field label='Event'>
                  <TextInput value={line.event} onChange={v => setLine({ event: v.trim() }, 'Line event', `event:${line.id}`)} />
                </Field>
                <Field label='Mouth' doc='studio/dialogue#lip-sync::Mouth' as='div'>
                  <div className='flex items-center gap-1 min-w-0'>
                    <span className='flex-1 min-w-0 truncate text-ui-sm text-dim'>
                      {baking.has(line.id) ? 'Baking…' : ({
                        silent: 'No voice to bake from', none: 'Not baked: the jaw follows the voice',
                        baked: `${line.mouth?.shapes.length ?? 0} mouth shapes`, stale: 'Baked from another voice or other words',
                      } as const)[mouthStateOf(line)]}
                    </span>
                    <Button size='sm' variant='subtle' disabled={!line.sampleId || baking.has(line.id)}
                            title="Bake the mouth shapes this line's voice says, read with its caption's words" onClick={() => void bake([line])}>Bake</Button>
                    {line.mouth && (
                      <Button size='icon' variant='ghost' title='Clear the baked mouth (the jaw then follows the voice)'
                              onClick={() => setLine({ mouth: undefined }, 'Clear lip sync')}>
                        <span className='block h-3 w-3'><CloseIcon /></span>
                      </Button>
                    )}
                  </div>
                </Field>
                <Field label='Hold'>
                  <NumberInput value={line.hold} min={0} max={60} step={0.1} onChange={v => setLine({ hold: Math.max(0, v) }, 'Line hold', `hold:${line.id}`)} />
                </Field>
              </>
            )}
          </div>
        </Collapsable>
      </div>
    </DocScope>
  )
}
