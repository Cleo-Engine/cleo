import { useMemo, useState } from 'react'
import { isConditionGroup } from 'cleo'
import type { ConditionGroup, SpriteClipLoop, SpriteFrameHitbox, SpriteMachineTransition } from 'cleo'
import {
  BoltIcon, Button, Collapsable, DocScope, Field, NumberInput, Select, Slider, StringListInput, TextInput, Toggle, CloseIcon, cn,
} from '@cleo/app-kit/ui'
import ConditionTreeView, { emptyConditionGroup } from '../../components/ConditionTreeView'
import { PivotPicker } from '../sprites/PivotPicker'
import { spriteAnimParams, BODY_PARAMS, type SpriteAnimParam } from '../../utils/spriteAnimAssets'
import {
  moveTransition, patchClip, patchFrames, patchState, patchTransition, removeTransitions, setDefaultClip, setEntryState,
  uniqueName,
} from '../../utils/spriteClipEdits'
import { ANY_STATE, linkKeyOf, spriteTransitionLabel, transitionsOfLink } from '../../utils/spriteMachineGraph'
import { DefaultClipIcon, EarlierIcon, LaterIcon } from './spriteAnimIcons'
import { useSpriteAnim } from './SpriteAnimContext'

// The sprite animation's cards in Properties: the selected clip and frames (Clips view), the selected state or
// transition (States view), and the machine's parameters, which set what the preview's machine reads. Every edit is an
// undo step; documented in sprite-animation.md.

const card = 'w-full p-2 flex flex-col gap-1'

export default function SpriteAnimInspector() {
  const { asset, view } = useSpriteAnim()
  if (!asset) return null
  return (
    <DocScope page='studio/sprite-animation'>
      <div className='flex flex-col'>
        <SetCard />
        {view === 'clips' ? <><ClipCard /><FrameCard /></> : <><StateCard /><TransitionCard /></>}
        <ParametersCard />
      </div>
    </DocScope>
  )
}

function SetCard() {
  const { asset, update } = useSpriteAnim()
  if (!asset) return null
  const m = asset.set.machine
  return (
    <Collapsable title='Sprite Animation' persistKey='spriteAnim.set'>
      <div className={card}>
        <Field label='Default clip'>
          <Select className='w-full' value={asset.set.defaultClip} onChange={e => update(a => setDefaultClip(a, e.target.value), 'Default clip')}>
            {asset.set.clips.map(c => <option key={c.name} value={c.name}>{c.name}</option>)}
          </Select>
        </Field>
        <span className='text-ui-xs text-dim'>
          {asset.set.clips.length} clip{asset.set.clips.length === 1 ? '' : 's'}
          {m ? ` · ${m.states.length} states, ${m.transitions.length} transitions, entry ${m.entry}` : ' · no state machine'}
        </span>
      </div>
    </Collapsable>
  )
}

function ClipCard() {
  const { asset, update, clip: name, renameClipTo } = useSpriteAnim()
  const clip = asset?.set.clips.find(c => c.name === name) ?? null
  if (!asset) return null
  return (
    <Collapsable title='Clip' persistKey='spriteAnim.clip' badge={clip?.name}
      right={clip && asset.set.defaultClip !== clip.name ? (
        <button type='button' className='p-0.5 text-dim hover:text-success' title='Make it the default clip: what plays when nothing picks another'
          onClick={() => update(a => setDefaultClip(a, clip.name), 'Default clip')}><span className='block h-3.5 w-3.5'><DefaultClipIcon /></span></button>
      ) : undefined}>
      <div className={card}>
        {!clip ? <span className='text-ui-sm text-dim'>Pick a clip.</span> : (
          <>
            <Field label='Name'>
              <RenameInput value={clip.name} onCommit={v => renameClipTo(clip.name, v)} />
            </Field>
            <Field label='FPS'>
              <NumberInput value={clip.fps} min={0.1} max={120} step={1}
                onChange={v => update(a => patchClip(a, clip.name, { fps: Math.max(0.1, v) }), 'Clip FPS', `fps:${clip.name}`)} />
            </Field>
            <Field label='Loop'>
              <Select className='w-full' value={clip.loop}
                onChange={e => update(a => patchClip(a, clip.name, { loop: e.target.value as SpriteClipLoop, ...(e.target.value !== 'once' ? { next: undefined } : {}) }), 'Clip loop')}>
                <option value='loop'>Loop</option>
                <option value='once'>Once</option>
                <option value='pingpong'>Back and forth</option>
              </Select>
            </Field>
            {clip.loop === 'once' && (
              <Field label='Then play'>
                <Select className='w-full' value={clip.next ?? ''} onChange={e => update(a => patchClip(a, clip.name, { next: e.target.value || undefined }), 'Clip follow-on')}>
                  <option value=''>Hold the last frame</option>
                  {asset.set.clips.filter(c => c.name !== clip.name).map(c => <option key={c.name} value={c.name}>{c.name}</option>)}
                </Select>
              </Field>
            )}
            <Slider label='Speed' min={0.1} max={4} step={0.05} value={clip.speed ?? 1} readoutClassName='w-[62px]'
              onChange={v => update(a => patchClip(a, clip.name, { speed: v === 1 ? undefined : v }), 'Clip speed', `speed:${clip.name}`)} />
            <Field label='Pivot'>
              <div className='flex items-center gap-2'>
                <PivotPicker value={clip.pivot ?? [0.5, 0.5]} onChange={pivot => update(a => patchClip(a, clip.name, { pivot }), 'Clip pivot')} />
                <span className='text-ui-xs text-dim tabular-nums'>{clip.pivot ? `${clip.pivot[0].toFixed(2)}, ${clip.pivot[1].toFixed(2)}` : 'the sprite’s'}</span>
                {clip.pivot && <IconX title='Use the sprite’s own pivot' onClick={() => update(a => patchClip(a, clip.name, { pivot: undefined }), 'Clip pivot')} />}
              </div>
            </Field>
          </>
        )}
      </div>
    </Collapsable>
  )
}

function FrameCard() {
  const { asset, update, clip: name, frames: selected } = useSpriteAnim()
  const clip = asset?.set.clips.find(c => c.name === name) ?? null
  const frames = clip ? selected.filter(i => i < clip.frames.length) : []
  if (!asset || !clip) return null
  const first = frames.length ? clip.frames[frames[0]] : null
  const rate = 1 / Math.max(0.0001, clip.fps)
  const set = (patch: Parameters<typeof patchFrames>[3], label: string, coalesce?: string) =>
    update(a => patchFrames(a, clip.name, frames, patch), label, coalesce)
  const title = frames.length > 1 ? `${frames.length} frames` : first ? `frame ${frames[0] + 1}` : undefined
  return (
    <Collapsable title='Frame' persistKey='spriteAnim.frame' badge={title}>
      <div className={card}>
        {!first ? <span className='text-ui-sm text-dim'>Select a frame on the strip.</span> : (
          <>
            {frames.length > 1 && <span className='text-ui-xs text-dim'>Showing the first; a change applies to all {frames.length}.</span>}
            <Field label='Duration'>
              <div className='flex items-center gap-1'>
                <NumberInput className='flex-1' value={Math.round((first.duration ?? rate) * 1000)} min={10} step={Math.round(rate * 1000)}
                  onChange={ms => set({ duration: Math.max(0.01, ms / 1000) }, 'Frame duration', `duration:${clip.name}`)} />
                <span className='text-ui-xs text-dim'>ms</span>
                {first.duration !== undefined && <IconX title={`Back to the clip’s rate (${Math.round(rate * 1000)} ms)`} onClick={() => set({ duration: undefined }, 'Frame duration')} />}
              </div>
            </Field>
            <Field label='Events'>
              <StringListInput value={first.events ?? []} newItem='event'
                onChange={events => set({ events }, 'Frame events', `events:${clip.name}`)} />
            </Field>
            <Field label='Hitboxes'>
              <HitboxList value={first.hitboxes ?? []} onChange={hitboxes => set({ hitboxes }, 'Frame hitboxes', `hitboxes:${clip.name}`)} />
            </Field>
            <Field label='Pivot'>
              <div className='flex items-center gap-2'>
                <PivotPicker value={first.pivot ?? clip.pivot ?? [0.5, 0.5]} onChange={pivot => set({ pivot }, 'Frame pivot')} />
                <span className='text-ui-xs text-dim'>{first.pivot ? 'its own' : 'the clip’s'}</span>
                {first.pivot && <IconX title='Use the clip’s pivot' onClick={() => set({ pivot: undefined }, 'Frame pivot')} />}
              </div>
            </Field>
          </>
        )}
      </div>
    </Collapsable>
  )
}

/** A frame's hitboxes: a 2D Trigger by name, and where it sits on this frame (world units from the character). */
function HitboxList({ value, onChange }: { value: SpriteFrameHitbox[]; onChange: (next: SpriteFrameHitbox[]) => void }) {
  const set = (i: number, h: SpriteFrameHitbox) => onChange(value.map((x, k) => (k === i ? h : x)))
  return (
    <div className='flex flex-col gap-1'>
      {value.map((h, i) => (
        <div key={i} className='flex flex-col gap-0.5 rounded border border-border p-1'>
          <div className='flex items-center gap-1'>
            <TextInput className='flex-1' value={h.area} title='The 2D Trigger’s name, in the character the sprite belongs to'
              onChange={area => set(i, { ...h, area })} />
            <IconX title='Remove this hitbox' onClick={() => onChange(value.filter((_, k) => k !== i))} />
          </div>
          <div className='grid grid-cols-4 gap-0.5'>
            {(['x', 'y', 'w', 'h'] as const).map((axis, k) => (
              <NumberInput key={axis} value={h.rect?.[k] ?? (k < 2 ? 0 : 1)} step={0.05} title={`Hitbox ${axis}`}
                onChange={v => {
                  const rect = [...(h.rect ?? [0, 0, 1, 1])] as [number, number, number, number]
                  rect[k] = k < 2 ? v : Math.max(0.01, v)
                  set(i, { ...h, rect })
                }} />
            ))}
          </div>
        </div>
      ))}
      <Button size='sm' variant='ghost' className='self-start' title='Switch a 2D Trigger on for this frame'
        onClick={() => onChange([...value, { area: 'Hitbox', rect: [0.5, 0.5, 0.5, 0.5] }])}>+ Hitbox</Button>
    </div>
  )
}

function StateCard() {
  const { asset, update, graph, selectGraph, renameStateTo } = useSpriteAnim()
  const m = asset?.set.machine
  if (!asset || !m || graph?.kind !== 'state') return null
  if (graph.name === ANY_STATE) {
    const outs = m.transitions.map((t, i) => [t, i] as const).filter(([t]) => t.from === ANY_STATE)
    return (
      <Collapsable title='State' persistKey='spriteAnim.state' badge='Any state'>
        <div className={card}>
          <span className='text-ui-xs text-dim'>Its transitions are tried from every state, after that state’s own, in this order.</span>
          <TransitionOrder outs={outs} />
        </div>
      </Collapsable>
    )
  }
  const s = m.states.find(x => x.name === graph.name)
  if (!s) return null
  const outs = m.transitions.map((t, i) => [t, i] as const).filter(([t]) => t.from === s.name)
  return (
    <Collapsable title='State' persistKey='spriteAnim.state' badge={s.name}>
      <div className={card}>
        <Field label='Name'><RenameInput value={s.name} onCommit={v => renameStateTo(s.name, v)} /></Field>
        <Field label='Clip'>
          <Select className='w-full' value={s.clip} onChange={e => update(a => patchState(a, s.name, { clip: e.target.value }), 'State clip')}>
            {!asset.set.clips.some(c => c.name === s.clip) && <option value={s.clip}>{s.clip} (missing)</option>}
            {asset.set.clips.map(c => <option key={c.name} value={c.name}>{c.name}</option>)}
          </Select>
        </Field>
        <Slider label='Speed' min={0.1} max={4} step={0.05} value={s.speed ?? 1} readoutClassName='w-[62px]'
          onChange={v => update(a => patchState(a, s.name, { speed: v }), 'State speed', `state-speed:${s.name}`)} />
        <Toggle label='Entry' checked={m.entry === s.name} disabled={m.entry === s.name}
          title={m.entry === s.name ? 'The machine starts here' : 'Start the machine here'}
          onChange={() => update(a => setEntryState(a, s.name), 'Set entry state')} />
        <span className='text-ui-sm text-muted mt-1'>Ways out, first to last</span>
        {outs.length === 0 ? <span className='text-ui-xs text-dim'>None: drag from this state to another on the graph.</span>
          : <TransitionOrder outs={outs} onPick={key => selectGraph({ kind: 'link', key })} />}
      </div>
    </Collapsable>
  )
}

/** The transitions leaving one state, in the order they are tried; each can move up or down among them. */
function TransitionOrder({ outs, onPick }: { outs: (readonly [SpriteMachineTransition, number])[]; onPick?: (key: string) => void }) {
  const { update } = useSpriteAnim()
  return (
    <div className='flex flex-col gap-0.5'>
      {outs.map(([t, i], k) => (
        <div key={i} className='flex items-center gap-1 rounded bg-control px-1 py-0.5 text-ui-sm'>
          <button type='button' className='min-w-0 flex-1 truncate text-left hover:text-fg text-muted' title='Select this transition'
            onClick={() => onPick?.(linkKeyOf(t.from, t.to))}>
            → {t.to} <span className='text-dim'>· {spriteTransitionLabel(t)}</span>
          </button>
          <button type='button' className='p-0.5 text-dim hover:text-fg disabled:opacity-30' disabled={k === 0} title='Try it earlier'
            onClick={() => update(a => moveTransition(a, i, -1), 'Transition order')}><span className='block h-3 w-3'><EarlierIcon /></span></button>
          <button type='button' className='p-0.5 text-dim hover:text-fg disabled:opacity-30' disabled={k === outs.length - 1} title='Try it later'
            onClick={() => update(a => moveTransition(a, i, 1), 'Transition order')}><span className='block h-3 w-3'><LaterIcon /></span></button>
        </div>
      ))}
    </div>
  )
}

function TransitionCard() {
  const { asset, update, graph, selectGraph } = useSpriteAnim()
  const params = useMemo(() => (asset ? spriteAnimParams(asset) : []), [asset])
  const m = asset?.set.machine
  if (!asset || !m || graph?.kind !== 'link') return null
  const indices = transitionsOfLink(m, graph.key)
  if (indices.length === 0) return null
  return (
    <Collapsable title='Transition' persistKey='spriteAnim.transition' badge={indices.length > 1 ? indices.length : undefined}>
      <div className={card}>
        {indices.map(i => {
          const t = m.transitions[i]
          const group: ConditionGroup = t.condition ? (isConditionGroup(t.condition) ? t.condition : { op: 'and', children: [t.condition] }) : emptyConditionGroup()
          return (
            <div key={i} className='flex flex-col gap-1 rounded border border-border p-1.5'>
              <div className='flex items-center gap-1 text-ui-sm'>
                <span className='min-w-0 flex-1 truncate font-semibold'>{t.from === ANY_STATE ? 'Any state' : t.from} → {t.to}</span>
                <IconX title='Delete this transition' onClick={() => { update(a => removeTransitions(a, [i]), 'Delete transition'); if (indices.length === 1) selectGraph(null) }} />
              </div>
              <Toggle label='Exit time' checked={typeof t.exitTime === 'number'}
                title='Only once the clip has played this share of itself (a finished once-clip counts as all of it)'
                onChange={on => update(a => patchTransition(a, i, { exitTime: on ? 1 : undefined }), 'Transition exit time')} />
              {typeof t.exitTime === 'number' && (
                <Slider label='At' min={0} max={1} step={0.05} value={t.exitTime} readoutClassName='w-[62px]'
                  readout={v => `${Math.round(v * 100)}%`}
                  onChange={v => update(a => patchTransition(a, i, { exitTime: v }), 'Transition exit time', `exit:${i}`)} />
              )}
              <ConditionTreeView params={params} node={group}
                onChange={next => update(a => patchTransition(a, i, { condition: next.children.length ? next : undefined }), 'Transition condition', `cond:${i}`)} />
              {!t.condition && typeof t.exitTime !== 'number' && <span className='text-ui-xs text-warning'>Taken at once: give it a condition or an exit time.</span>}
            </div>
          )
        })}
      </div>
    </Collapsable>
  )
}

function ParametersCard() {
  const { asset, update, preview } = useSpriteAnim()
  const [adding, setAdding] = useState<SpriteAnimParam['type']>('trigger')
  const params = useMemo(() => (asset ? spriteAnimParams(asset) : []), [asset])
  if (!asset) return null
  const values = preview.player.params.values
  const own = new Set((asset.parameters ?? []).map(p => p.name))
  const body = new Set(BODY_PARAMS.map(p => p.name))
  return (
    <Collapsable title='Parameters' persistKey='spriteAnim.params' badge={params.length}>
      <div className={card}>
        <span className='text-ui-xs text-dim'>What the machine reads. A Character Body 2D sets the first ones every frame; a script sets the rest. Here they drive the preview.</span>
        {params.map(p => (
          <div key={p.name} className='flex items-center gap-1 min-h-[24px]'>
            <span className={cn('w-[96px] shrink-0 truncate text-ui-sm', body.has(p.name) ? 'text-muted' : 'text-fg')}
              title={body.has(p.name) ? `${p.name}: set by the body (${p.type})` : `${p.name}: the application’s own (${p.type})`}>{p.name}</span>
            <div className='min-w-0 flex-1'>
              {p.type === 'float' && (
                <Slider min={-10} max={10} step={0.1} value={Number(values.get(p.name) ?? 0)} readoutClassName='w-[52px]'
                  onChange={v => preview.setParam(p.name, v)} />
              )}
              {p.type === 'bool' && <Toggle checked={!!values.get(p.name)} onChange={on => preview.setParam(p.name, on)} />}
              {p.type === 'trigger' && (
                <button type='button' className='p-1 text-dim hover:text-warning' title='Fire it once: the machine takes the first transition it opens'
                  onClick={() => preview.setParam(p.name, true)}><span className='block h-3.5 w-3.5'><BoltIcon /></span></button>
              )}
            </div>
            {own.has(p.name) && (
              <IconX title='Remove this parameter' onClick={() => update(a => ({ ...a, parameters: (a.parameters ?? []).filter(x => x.name !== p.name) }), 'Remove parameter')} />
            )}
          </div>
        ))}
        <div className='flex items-center gap-1 mt-1'>
          <Select value={adding} onChange={e => setAdding(e.target.value as SpriteAnimParam['type'])} title='The new parameter’s kind'>
            <option value='trigger'>Trigger</option>
            <option value='bool'>Bool</option>
            <option value='float'>Float</option>
          </Select>
          <Button size='sm' variant='ghost' title='Add a parameter a script sets (setParam) or fires (fireTrigger)'
            onClick={() => update(a => ({ ...a, parameters: [...(a.parameters ?? []), { name: uniqueName(adding === 'trigger' ? 'attack' : 'param', params.map(p => p.name)), type: adding }] }), 'Add parameter')}>
            + Parameter
          </Button>
        </div>
        <OwnParamNames />
      </div>
    </Collapsable>
  )
}

/** The application's own parameters' names, editable. */
function OwnParamNames() {
  const { asset, update } = useSpriteAnim()
  const own = asset?.parameters ?? []
  if (!own.length) return null
  return (
    <div className='flex flex-col gap-0.5'>
      {own.map((p, i) => (
        <Field key={i} label={`Name (${p.type})`} hint='The name a script sets or fires'>
          <RenameInput value={p.name} onCommit={name => {
            const n = name.trim()
            if (!n || own.some((x, k) => k !== i && x.name === n) || BODY_PARAMS.some(b => b.name === n)) return
            update(a => ({ ...a, parameters: (a.parameters ?? []).map((x, k) => (k === i ? { ...x, name: n } : x)) }), 'Rename parameter')
          }} />
        </Field>
      ))}
    </div>
  )
}

/** A name field that commits on Enter or leaving it (a rename rewrites every reference, so not per keystroke). */
function RenameInput({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  const [text, setText] = useState(value)
  const [was, setWas] = useState(value)
  if (was !== value) { setWas(value); setText(value) }
  return (
    <input className='w-full rounded border border-border bg-control px-1.5 py-0.5 text-ui-sm' value={text}
      onChange={e => setText(e.target.value)}
      onBlur={() => { if (text.trim() && text !== value) onCommit(text); else setText(value) }}
      onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); else if (e.key === 'Escape') { setText(value); (e.target as HTMLInputElement).blur() } }} />
  )
}

const IconX = ({ title, onClick }: { title: string; onClick: () => void }) => (
  <button type='button' className='p-0.5 text-dim hover:text-danger-fg' title={title} onClick={onClick}>
    <span className='block h-3 w-3'><CloseIcon /></span>
  </button>
)
