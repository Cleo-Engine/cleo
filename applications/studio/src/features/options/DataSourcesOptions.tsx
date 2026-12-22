import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  DATA_AUTH_KINDS, DATA_FIELD_TYPES, DATA_TRANSPORTS, dataHub, parseDataSourceDef,
  type DataAuthKind, type DataFieldDef, type DataFieldType, type DataSourceDef, type DataTransportKind,
} from 'cleo'
import { ACTIVE_TINT, Button, Field, Hint, NumberInput, Section, Select, TextInput, Toggle, cn } from '@cleo/app-kit/ui'
import { OptionsPageBody, OPTION_LABEL } from '@cleo/app-kit/ui/OptionsShell'
import { Glyph } from '@cleo/app-kit/ui/icons'
import { useCleoEngine } from '../EngineContext'
import { DeleteIcon } from '../topbarIcons'
import { activeProjectId } from '../../utils/projectScope'
import { dataSourcesOf, type DataSourceSettings } from './projectSettings'
import MapSourcesSection from './MapSourcesSection'

// Options ▸ Project ▸ Data: the application's live data sources (the Live data feature; docs/studio/data.md). Each says
// where its readings come from and how a message carries them; Connect shows what arrives, Record keeps it to play
// back. A token a source signs in with is kept on this machine only, for Connect and Play: a published application
// never carries it.

const PlusIcon = () => <Glyph><path d='M12 5v14M5 12h14' /></Glyph>

function IconButton({ title, onClick, children }: { title: string; onClick: () => void; children: React.ReactNode }) {
  return <Button size='icon' variant='ghost' className='h-7 w-7 p-1' title={title} onClick={onClick}>{children}</Button>
}

const TRANSPORT_LABELS: Record<DataTransportKind, string> = {
  websocket: 'WebSocket', sse: 'Server-Sent Events', http: 'HTTP (polled)', mqtt: 'MQTT', page: 'Page', recording: 'Recording',
}
const AUTH_LABELS: Record<DataAuthKind, string> = { none: 'None', token: 'Token', cookies: 'Cookies' }
const FIELD_TYPE_LABELS: Record<DataFieldType, string> = { number: 'Number', boolean: 'On/off', string: 'Text', vec3: 'Vector', color: 'Colour' }

/** Messages a recording keeps at most, so a project's settings stay a reasonable size. */
const RECORDING_MAX = 2000

/** Where this machine keeps a source's test token: never in the project. */
const tokenKey = (sourceId: string) => `cleo_data_token:${activeProjectId() ?? 'none'}:${sourceId}`
function storedToken(sourceId: string): string {
  try { return localStorage.getItem(tokenKey(sourceId)) ?? '' } catch { return '' }
}

const newId = () => `ds-${Math.random().toString(36).slice(2, 10)}`

/** A source's settings in the engine's shape, its id and name kept. */
const asDef = (s: DataSourceSettings): DataSourceDef => parseDataSourceDef(s) ?? parseDataSourceDef({ id: s.id, name: s.name || 'Source' })!

export default function DataSourcesOptions() {
  const { projectSettings, setProjectSettings } = useCleoEngine()
  const sources = dataSourcesOf(projectSettings)
  const [selectedId, setSelectedId] = useState<string | null>(sources[0]?.id ?? null)
  const selected = sources.find(s => s.id === selectedId) ?? sources[0] ?? null

  const write = (next: DataSourceSettings[]) => setProjectSettings(prev => ({ ...prev, data: { ...prev.data, sources: next } }))
  const update = (id: string, patch: Partial<DataSourceDef>) =>
    write(dataSourcesOf(projectSettings).map(s => (s.id === id ? { ...s, ...patch } as DataSourceSettings : s)))
  const add = () => {
    const taken = new Set(sources.map(s => s.name))
    let name = 'Sensors', i = 2
    while (taken.has(name)) name = `Sensors ${i++}`
    const def = parseDataSourceDef({ id: newId(), name })!
    write([...sources, def as unknown as DataSourceSettings])
    setSelectedId(def.id)
  }
  const remove = (id: string) => {
    write(sources.filter(s => s.id !== id))
    if (selectedId === id) setSelectedId(null)
  }

  return (
    <OptionsPageBody>
      {/* The explanations live in docs/studio/data.md. */}
      <Section title='Data sources'>
        <div className='flex flex-col gap-1 py-1'>
          {sources.length === 0 && <Hint>No data source yet. A source is where live readings come from: a WebSocket, a stream, an HTTP address, an MQTT broker, or the page that embeds the application.</Hint>}
          {sources.map(s => (
            <div key={s.id} className={cn('flex items-center gap-2 rounded px-1', s.id === selected?.id && ACTIVE_TINT)}>
              <button className='flex-1 truncate py-1 text-left text-xs' onClick={() => setSelectedId(s.id)} title={`Edit ${s.name}`}>{s.name}</button>
              <span className='text-ui-sm text-muted'>{TRANSPORT_LABELS[asDef(s).transport]}</span>
              <IconButton title={`Delete ${s.name}`} onClick={() => remove(s.id)}><DeleteIcon /></IconButton>
            </div>
          ))}
          <div><IconButton title='A new data source' onClick={add}><PlusIcon /></IconButton></div>
        </div>
      </Section>
      {selected && <SourceEditor key={selected.id} source={asDef(selected)} names={sources.filter(s => s.id !== selected.id).map(s => s.name)}
        onChange={patch => update(selected.id, patch)} />}
      <MapSourcesSection />
    </OptionsPageBody>
  )
}

function SourceEditor({ source, names, onChange }: { source: DataSourceDef; names: string[]; onChange: (patch: Partial<DataSourceDef>) => void }) {
  const t = source.transport
  const connects = t !== 'page' && t !== 'recording'
  const [token, setToken] = useState(() => storedToken(source.id))
  const nameTaken = names.includes(source.name)
  return (
    <>
      <Section title='Connection'>
        <div className='flex flex-col gap-1'>
          <Field label='Name' labelClassName={OPTION_LABEL}>
            <TextInput value={source.name} maxLength={80} className={cn(nameTaken && 'border-danger-border')}
              onChange={v => { if (v.trim()) onChange({ name: v }) }} />
          </Field>
          {nameTaken && <Hint>Another source has this name: scripts would not know which one they mean.</Hint>}
          <Field label='Transport' labelClassName={OPTION_LABEL}>
            <Select className='flex-1' value={t} onChange={e => onChange({ transport: e.target.value as DataTransportKind })}>
              {DATA_TRANSPORTS.map(k => <option key={k} value={k}>{TRANSPORT_LABELS[k]}</option>)}
            </Select>
          </Field>
          {connects && (
            <Field label='Address' labelClassName={OPTION_LABEL}>
              <TextInput value={source.url} maxLength={500} onChange={v => onChange({ url: v.trim() })}
                placeholder={t === 'http' || t === 'sse' ? 'https://feed.example.com/live' : 'wss://feed.example.com/live'} />
            </Field>
          )}
          {t === 'mqtt' && (
            <Field label='Topics' labelClassName={OPTION_LABEL}>
              <TextInput value={source.topics.join(', ')} maxLength={1000} placeholder='plant/+/temp, plant/+/state'
                onChange={v => onChange({ topics: v.split(',').map(x => x.trim()).filter(Boolean) })} />
            </Field>
          )}
          {t === 'http' && (
            <Field label='Poll every' labelClassName={OPTION_LABEL}>
              <NumberInput value={source.pollSeconds} min={0.25} max={3600} step={0.25} onChange={v => onChange({ pollSeconds: Math.max(0.25, v) })} />
            </Field>
          )}
          {connects && (
            <Field label='Auth' labelClassName={OPTION_LABEL}>
              <Select className='flex-1' value={source.auth} onChange={e => onChange({ auth: e.target.value as DataAuthKind })}>
                {DATA_AUTH_KINDS.map(k => <option key={k} value={k}>{AUTH_LABELS[k]}</option>)}
              </Select>
            </Field>
          )}
          {connects && source.auth === 'token' && (t === 'websocket' || t === 'sse') && (
            <Field label='Token parameter' labelClassName={OPTION_LABEL}>
              <TextInput value={source.tokenParam} maxLength={60} onChange={v => onChange({ tokenParam: v.trim() || 'access_token' })} />
            </Field>
          )}
          {t === 'mqtt' && (
            <Field label='User name' labelClassName={OPTION_LABEL}>
              <TextInput value={source.username} maxLength={120} onChange={v => onChange({ username: v })} />
            </Field>
          )}
          {connects && source.auth === 'token' && (
            <Field label='Test token' labelClassName={OPTION_LABEL}>
              <input type='password' className='h-7 flex-1 rounded border border-border bg-input px-2 text-xs' value={token}
                placeholder='Kept on this machine only' autoComplete='off'
                onChange={e => {
                  setToken(e.target.value)
                  try { localStorage.setItem(tokenKey(source.id), e.target.value) } catch { /* no storage */ }
                }} />
            </Field>
          )}
        </div>
      </Section>
      <Section title='Messages'>
        <div className='flex flex-col gap-1'>
          <Field label='Format' labelClassName={OPTION_LABEL}>
            <Select className='flex-1' value={source.format} onChange={e => onChange({ format: e.target.value === 'csv' ? 'csv' : 'json' })}>
              <option value='json'>JSON</option>
              <option value='csv'>CSV</option>
            </Select>
          </Field>
          <Field label='Records' labelClassName={OPTION_LABEL}>
            <TextInput value={source.records} maxLength={200} placeholder='The message itself' onChange={v => onChange({ records: v.trim() })} />
          </Field>
          <Field label='Key' labelClassName={OPTION_LABEL}>
            <TextInput value={source.key} maxLength={200} placeholder={t === 'mqtt' ? 'id, or $topic' : 'id'} onChange={v => onChange({ key: v.trim() })} />
          </Field>
          <Field label='Time' labelClassName={OPTION_LABEL}>
            <TextInput value={source.time} maxLength={200} placeholder='When it arrived' onChange={v => onChange({ time: v.trim() })} />
          </Field>
          <Field label='Stale after' labelClassName={OPTION_LABEL}>
            <NumberInput value={source.staleAfter} min={0} max={86400} step={1} onChange={v => onChange({ staleAfter: Math.max(0, v) })} />
          </Field>
        </div>
      </Section>
      <FieldsSection source={source} onChange={onChange} />
      <LiveSection source={source} token={token} onChange={onChange} />
    </>
  )
}

function FieldsSection({ source, onChange }: { source: DataSourceDef; onChange: (patch: Partial<DataSourceDef>) => void }) {
  const setField = (i: number, patch: Partial<DataFieldDef>) => onChange({ fields: source.fields.map((f, k) => (k === i ? { ...f, ...patch } : f)) })
  const detect = () => {
    const last = dataHub().state(source.id)?.last
    if (!last) return
    const have = new Set(source.fields.map(f => f.name))
    const found: DataFieldDef[] = []
    for (const [name, value] of Object.entries(last.values)) {
      if (have.has(name)) continue
      const type: DataFieldType = typeof value === 'boolean' ? 'boolean' : typeof value === 'number' ? 'number'
        : Array.isArray(value) && value.length === 3 ? 'vec3' : 'string'
      found.push({ name, path: '', type })
    }
    if (found.length) onChange({ fields: [...source.fields, ...found] })
  }
  return (
    <Section title='Fields'>
      <div className='flex flex-col gap-1 py-1'>
        {source.fields.length === 0 && <Hint>No field listed: a record keeps every plain value, by its own name. List them to read one from deeper in a record, as a type, with a unit.</Hint>}
        {source.fields.map((f, i) => (
          <div key={i} className='flex items-center gap-1'>
            <TextInput className='w-24' value={f.name} placeholder='Name' maxLength={80} onChange={v => setField(i, { name: v.trim() })} />
            <TextInput className='flex-1' value={f.path} placeholder={f.name || 'Path'} maxLength={200} onChange={v => setField(i, { path: v.trim() })} />
            <Select className='w-24' value={f.type} onChange={e => setField(i, { type: e.target.value as DataFieldType })}>
              {DATA_FIELD_TYPES.map(k => <option key={k} value={k}>{FIELD_TYPE_LABELS[k]}</option>)}
            </Select>
            <TextInput className='w-14' value={f.unit ?? ''} placeholder='Unit' maxLength={12} onChange={v => setField(i, { unit: v || undefined })} />
            <IconButton title={`Remove ${f.name || 'this field'}`} onClick={() => onChange({ fields: source.fields.filter((_, k) => k !== i) })}><DeleteIcon /></IconButton>
          </div>
        ))}
        <div className='flex items-center gap-1'>
          <IconButton title='A new field' onClick={() => onChange({ fields: [...source.fields, { name: `field${source.fields.length + 1}`, path: '', type: 'number' }] })}><PlusIcon /></IconButton>
          <Button size='sm' variant='ghost' title='List the values the latest reading carries (Connect first)' onClick={detect}>From the latest reading</Button>
        </div>
      </div>
    </Section>
  )
}

/** Connect to the source here in Studio, watch what arrives, and record it. */
function LiveSection({ source, token, onChange }: { source: DataSourceDef; token: string; onChange: (patch: Partial<DataSourceDef>) => void }) {
  const [connected, setConnected] = useState(false)
  const [recording, setRecording] = useState<{ t: number; payload: unknown; topic?: string }[] | null>(null)
  const [, setTick] = useState(0)
  const release = useRef<(() => void) | null>(null)
  const recordStart = useRef(0)

  // Let go of the source when the page closes or another source is picked.
  useEffect(() => () => { release.current?.(); release.current = null }, [])
  // While connected, redraw what it holds twice a second.
  useEffect(() => {
    if (!connected) return
    const timer = window.setInterval(() => setTick(x => x + 1), 500)
    return () => window.clearInterval(timer)
  }, [connected])
  // While recording, keep every message as it arrived.
  useEffect(() => {
    if (!recording) return
    recordStart.current = performance.now()
    const stop = dataHub().tap(source.id, (payload, meta) => {
      const text = payload instanceof Uint8Array ? new TextDecoder().decode(payload) : payload instanceof ArrayBuffer ? new TextDecoder().decode(new Uint8Array(payload)) : payload
      setRecording(r => (r && r.length < RECORDING_MAX ? [...r, { t: (performance.now() - recordStart.current) / 1000, payload: text, ...(meta.topic ? { topic: meta.topic } : {}) }] : r))
    })
    return stop
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recording === null, source.id])

  const connect = () => {
    if (connected) { release.current?.(); release.current = null; setConnected(false); return }
    if (source.auth === 'token' && token) dataHub().auth(source.id, token)
    release.current = dataHub().hold(source.id)
    setConnected(true)
  }
  const stopRecording = () => {
    if (recording && recording.length) onChange({ recording, useRecording: source.useRecording ?? false })
    setRecording(null)
  }

  const state = dataHub().state(source.id)
  const rows = useMemo(() => (state ? [...state.latest.values()].slice(-40) : []), [state, state?.version])
  const columns = useMemo(() => {
    const names = new Set<string>()
    for (const r of rows) for (const k of Object.keys(r.values)) names.add(k)
    return [...names].slice(0, 8)
  }, [rows])
  const saved = source.recording ?? []

  return (
    <>
      <Section title='Recording'>
        <div className='flex flex-col gap-1'>
          <Field label='Use recording' labelClassName={OPTION_LABEL}>
            <span className='flex flex-1'><Toggle checked={!!source.useRecording} disabled={saved.length === 0} onChange={v => onChange({ useRecording: v })} /></span>
          </Field>
          <Field label='Loop' labelClassName={OPTION_LABEL}>
            <span className='flex flex-1'><Toggle checked={source.loopRecording !== false} onChange={v => onChange({ loopRecording: v })} /></span>
          </Field>
          <Hint>{saved.length ? `${saved.length} messages over ${Math.round(saved[saved.length - 1].t)} s recorded.` : 'Nothing recorded yet: Connect, then Record.'}</Hint>
          <div className='flex items-center gap-1'>
            {recording
              ? <Button size='sm' onClick={stopRecording}>Stop ({recording.length})</Button>
              : <Button size='sm' variant='ghost' disabled={!connected} title='Keep every message that arrives, to play back with Use recording' onClick={() => setRecording([])}>Record</Button>}
            {saved.length > 0 && !recording && <Button size='sm' variant='ghost' onClick={() => onChange({ recording: undefined, useRecording: false })}>Clear</Button>}
          </div>
        </div>
      </Section>
      <Section title='Live'>
        <div className='flex flex-col gap-1'>
          <div className='flex items-center gap-2'>
            <Button size='sm' active={connected} onClick={connect}>{connected ? 'Disconnect' : 'Connect'}</Button>
            <span className='text-ui-sm text-muted'>
              {state ? `${state.status}${state.detail ? ` — ${state.detail}` : ''} · ${state.received} records${state.unreadable ? `, ${state.unreadable} unreadable messages` : ''}` : 'Not configured'}
            </span>
          </div>
          {rows.length > 0 && (
            <div className='max-h-64 overflow-auto rounded border border-border'>
              <table className='w-full text-ui-sm'>
                <thead><tr className='text-muted'><th className='px-1 text-left'>Key</th>{columns.map(c => <th key={c} className='px-1 text-left'>{c}</th>)}</tr></thead>
                <tbody>
                  {rows.map(r => (
                    <tr key={r.key} className='border-t border-border/50'>
                      <td className='px-1 font-mono'>{r.key || '—'}</td>
                      {columns.map(c => <td key={c} className='px-1 font-mono tabular-nums'>{show(r.values[c])}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Section>
    </>
  )
}

function show(v: unknown): string {
  if (v === undefined) return ''
  if (typeof v === 'number') return String(Number(v.toFixed(3)))
  if (Array.isArray(v)) return v.map(x => (typeof x === 'number' ? Number(x.toFixed(3)) : x)).join(', ')
  return String(v)
}
