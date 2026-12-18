import { useEffect, useState } from 'react'
import { dataHub, defaultDataGradient, isBoundAssetTarget, parseMapping, type DataBindingNode, type DataMapping, type Gradient } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { Button, DocScope, GradientInput, Hint, SectionTitle, TextInput, cn, labelClass, ICON_CATEGORY_TEXT } from '@cleo/app-kit/ui'
import { Glyph } from '@cleo/app-kit/ui/icons'
import { useCleoEngine } from '../EngineContext'
import { DataBindingIcon } from '../sceneInspector/nodeIcons'
import { DeleteIcon } from '../topbarIcons'
import DeclaredSections from '../properties/DeclaredSections'
import { dataSourcesOf } from '../options/projectSettings'

// The Data Binding node's card (docs/studio/data.md): its declared rows (src/properties/data.ts), what a gradient,
// steps or lookup mapping holds, and while Play runs what its source reports and what it wrote.

const PlusIcon = () => <Glyph><path d='M12 5v14M5 12h14' /></Glyph>

/** A value typed in a mapping's table: a number, on/off, a colour (#hex or three numbers), else text. */
function parseTyped(text: string): unknown {
  const t = text.trim()
  if (t === '') return ''
  if (t === 'true' || t === 'false') return t === 'true'
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t)
  if (/^#[0-9a-f]{6}$/i.test(t)) return [0, 2, 4].map(i => parseInt(t.slice(1 + i, 3 + i), 16) / 255)
  const parts = t.split(/[\s,]+/).map(Number)
  if (parts.length >= 2 && parts.length <= 4 && parts.every(Number.isFinite)) return parts
  return t
}
const showTyped = (v: unknown) => (Array.isArray(v) ? v.map(x => Number(Number(x).toFixed(3))).join(', ') : v === undefined || v === null ? '' : String(v))

export function DataBindingEditor({ node }: { node: DataBindingNode }) {
  const { eventEmitter, isPlayMode, projectSettings } = useCleoEngine()
  const [, bump] = useState(0)
  const sources = dataSourcesOf(projectSettings)
  const source = sources.find(s => s.id === node.source || s.name === node.source)
  const changed = () => {
    node.refresh()
    eventEmitter.emit('SCENE_CHANGED', { kind: 'component', node })
    bump(x => x + 1)
  }
  const setMapping = (m: Partial<DataMapping> & Record<string, unknown>) => { node.mapping = parseMapping({ ...node.mapping, ...m }); changed() }
  const m = node.mapping
  const asset = node.mode === 'asset'

  return (
    <DocScope page='studio/data'>
      <Collapsable title='Data Binding' icon={<DataBindingIcon />} iconClassName={ICON_CATEGORY_TEXT.gameplay} persistKey='node.dataBinding' defaultOpen>
        <div className='w-full p-2'>
          {sources.length === 0 && <Hint className='mb-2'>The project has no data source yet: make one in Options ▸ Project ▸ Data.</Hint>}
          {node.source && !source && <Hint className='mb-2'>Its source is not in the project any more.</Hint>}
          {asset && !isBoundAssetTarget(node.parent) && <Hint className='mb-2'>Put it under the node that shows the asset: a Model, Decal, Point Cloud, Gaussian Splats, Volume Scan, Sound or Sprite.</Hint>}
          {asset && !node.textureSlot && <Hint className='mb-2'>Each new record's Field names the asset its parent shows: an address, or a template, asset or texture of the project. A script on it can choose instead (its onRecord).</Hint>}
          {asset && !!node.textureSlot && <Hint className='mb-2'>Each new record's Field names a texture its parent's material shows in that slot: an image or KTX2 file at an address, or a texture of the project. The material itself is not changed.</Hint>}
          {asset && !!node.textureSlot && isBoundAssetTarget(node.parent) && node.parent.boundAssetKind !== 'model' && node.parent.boundAssetKind !== 'decal' && <Hint className='mb-2'>Only a Model or a Decal shows a texture in a slot of its material.</Hint>}
          {!asset && !node.property && <Hint className='mb-2'>Pick the Property it writes: what changes with the reading.</Hint>}
          {!asset && node.target === 'parent' && !node.parent?.parent && <Hint className='mb-2'>Put it under the node it changes.</Hint>}
          <DeclaredSections node={node} onChange={() => bump(x => x + 1)} />

          {!asset && m.kind === 'gradient' && (
            <div className='mt-2'>
              <SectionTitle title='Gradient' className='mb-1' />
              <GradientInput value={m.gradient} title='The colour from From (left) to To (right)'
                onChange={(g: Gradient) => setMapping({ gradient: g })} />
              <div className='mt-1 flex justify-end'>
                <Button size='sm' variant='ghost' onClick={() => setMapping({ gradient: defaultDataGradient() })}>Cool to hot</Button>
              </div>
            </div>
          )}

          {!asset && m.kind === 'steps' && (
            <ValueTable title='Steps' keyLabel='From' keyPlaceholder='0'
              rows={m.steps.map(s => ({ key: String(s.at), value: s.value }))}
              onChange={rows => setMapping({ steps: rows.map(r => ({ at: Number(r.key) || 0, value: r.value })) })} />
          )}

          {!asset && m.kind === 'map' && (
            <>
              <ValueTable title='Lookup' keyLabel='Reading' keyPlaceholder='running'
                rows={m.entries.map(e => ({ key: e.match, value: e.value }))}
                onChange={rows => setMapping({ entries: rows.map(r => ({ match: r.key, value: r.value })) })} />
              <div className='mt-1 flex items-center gap-2'>
                <span className={cn(labelClass, 'w-[92px]')}>Otherwise</span>
                <TextInput className='flex-1' value={showTyped(m.otherwise)} placeholder='Write nothing'
                  onChange={v => setMapping({ otherwise: v.trim() === '' ? undefined : parseTyped(v) })} />
              </div>
            </>
          )}

          {!asset && m.kind === 'linear' && Array.isArray(m.outMin) && (
            <Hint className='mt-2'>Scales onto vectors: Out from {showTyped(m.outMin)} to {showTyped(m.outMax)}.</Hint>
          )}

          {!asset && node.staleMode === 'value' && (
            <div className='mt-2 flex items-center gap-2'>
              <span className={cn(labelClass, 'w-[92px]')}>Stale value</span>
              <TextInput className='flex-1' value={showTyped(node.staleValue)} placeholder='0.5, 0.5, 0.5'
                onChange={v => { node.staleValue = parseTyped(v); changed() }} />
            </div>
          )}

          <SectionTitle title='Live' className='mt-3 mb-1' />
          <LiveReadout node={node} live={isPlayMode} />
        </div>
      </Collapsable>
    </DocScope>
  )
}

/** A two-column table of a mapping's entries: what a reading is matched by, and the value written for it. */
function ValueTable(props: { title: string; keyLabel: string; keyPlaceholder: string; rows: { key: string; value: unknown }[]; onChange: (rows: { key: string; value: unknown }[]) => void }) {
  const set = (i: number, patch: Partial<{ key: string; value: unknown }>) => props.onChange(props.rows.map((r, k) => (k === i ? { ...r, ...patch } : r)))
  return (
    <div className='mt-2'>
      <SectionTitle title={props.title} doc={`studio/data#data-binding::${props.title}`} className='mb-1' />
      <div className='flex flex-col gap-1'>
        <div className='flex gap-1 text-ui-sm text-muted'><span className='w-24'>{props.keyLabel}</span><span className='flex-1'>Writes</span></div>
        {props.rows.map((r, i) => (
          <div key={i} className='flex items-center gap-1'>
            <TextInput className='w-24' value={r.key} placeholder={props.keyPlaceholder} onChange={v => set(i, { key: v })} />
            <TextInput className='flex-1' value={showTyped(r.value)} placeholder='1, 0.2, 0.1 or #ff3311 or text' onChange={v => set(i, { value: parseTyped(v) })} />
            <Button size='icon' variant='ghost' className='h-7 w-7 p-1' title='Remove this row' onClick={() => props.onChange(props.rows.filter((_, k) => k !== i))}><DeleteIcon /></Button>
          </div>
        ))}
        <div><Button size='icon' variant='ghost' className='h-7 w-7 p-1' title='A new row' onClick={() => props.onChange([...props.rows, { key: '', value: '' }])}><PlusIcon /></Button></div>
      </div>
    </div>
  )
}

/** What its source reports and what it wrote, polled while Play runs. */
function LiveReadout({ node, live }: { node: DataBindingNode; live: boolean }) {
  const [, tick] = useState(0)
  useEffect(() => {
    if (!live) return
    const timer = window.setInterval(() => tick(x => x + 1), 250)
    return () => window.clearInterval(timer)
  }, [live])
  if (!live) return <p className='text-ui-sm text-muted'>Press Play to watch its source and what it writes.</p>
  const state = node.source ? dataHub().state(node.source) : null
  const row = (name: string, value: string) => (
    <div className='flex items-center gap-2 text-ui-sm font-mono'>
      <span className={cn(labelClass, 'w-[92px]')}>{name}</span>
      <span className='truncate tabular-nums text-fg' title={value}>{value}</span>
    </div>
  )
  const written = [...node.written.entries()]
  const shown = node.mode === 'asset' && isBoundAssetTarget(node.parent) ? node.parent.boundAssetState : null
  return (
    <div className='flex flex-col gap-0.5'>
      {row('Source', state ? `${state.status}${state.detail ? ` (${state.detail})` : ''}` : 'none')}
      {row('Readings', state ? String(state.received) : '0')}
      {node.mode === 'asset' && row('Shows', shown ? `${shown.asset}: ${shown.phase === 'loading' ? `loading ${Math.round(shown.progress * 100)} %` : shown.phase}${shown.message ? ` (${shown.message})` : ''}` : 'nothing yet')}
      {node.mode !== 'asset' && row('Writes to', `${written.length} node${written.length === 1 ? '' : 's'}`)}
      {node.mode !== 'asset' && written.slice(0, 6).map(([n, v]) => row(n.name, showTyped(v)))}
    </div>
  )
}
