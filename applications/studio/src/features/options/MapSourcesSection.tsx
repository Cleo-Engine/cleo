import React, { useState } from 'react'
import { MAX_MAP_LATITUDE, parseMapSourceDef, type MapSourceDef } from 'cleo'
import { ACTIVE_TINT, Button, Field, Hint, NumberInput, Section, Select, TextInput, cn } from '@cleo/app-kit/ui'
import { OPTION_LABEL } from '@cleo/app-kit/ui/OptionsShell'
import { Glyph } from '@cleo/app-kit/ui/icons'
import { useCleoEngine } from '../EngineContext'
import { DeleteIcon } from '../topbarIcons'
import { dataSourcesOf, mapSourcesOf, type MapSourceSettings } from './projectSettings'

// Options ▸ Project ▸ Data ▸ Map sources: where Map Tiles nodes read tiles from, besides the open sources every project
// has (docs/studio/map-tiles.md#map-sources). A server's address, a path beside the application, or a folder of tiles on
// this computer.

const PlusIcon = () => <Glyph><path d='M12 5v14M5 12h14' /></Glyph>
const newId = () => `map-${Math.random().toString(36).slice(2, 10)}`
const asDef = (s: MapSourceSettings): MapSourceDef => parseMapSourceDef(s)!

/** What is wrong with a source's address; null for a good one. */
export function mapAddressProblem(url: string): string | null {
  if (!url) return 'Its address is missing.'
  if (!/\{z\}/.test(url) || !/\{x\}/.test(url) || !/\{-?y\}/.test(url)) return 'An address has {z}, {x} and {y} where a tile\'s zoom, column and row go.'
  if (/^(file:|[a-z]:[\\/])/i.test(url)) return 'A folder on this computer: a desktop application reads it, a web page cannot.'
  return null
}

export default function MapSourcesSection() {
  const { projectSettings, setProjectSettings } = useCleoEngine()
  const maps = mapSourcesOf(projectSettings)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const selected = maps.find(s => s.id === selectedId) ?? null

  const write = (change: (maps: MapSourceSettings[]) => MapSourceSettings[]) =>
    setProjectSettings(prev => {
      const next = change(mapSourcesOf(prev))
      const { maps: _, ...rest } = prev.data ?? { sources: dataSourcesOf(prev) }
      return { ...prev, data: { ...rest, ...(next.length ? { maps: next } : {}) } }
    })
  const add = () => {
    const taken = new Set(maps.map(s => s.name))
    let name = 'Map', i = 2
    while (taken.has(name)) name = `Map ${i++}`
    const def = parseMapSourceDef({ id: newId(), name })!
    write(list => [...list, def as unknown as MapSourceSettings])
    setSelectedId(def.id)
  }

  return (
    <>
      <Section title='Map sources'>
        <div className='flex flex-col gap-1 py-1'>
          {maps.length === 0 && <Hint>None of its own yet. Map Tiles nodes have the open sources already; add one for a survey, a server or a folder of tiles.</Hint>}
          {maps.map(s => (
            <div key={s.id} className={cn('flex items-center gap-2 rounded px-1', s.id === selected?.id && ACTIVE_TINT)}>
              <button className='flex-1 truncate py-1 text-left text-xs' onClick={() => setSelectedId(s.id)} title={`Edit ${s.name}`}>{s.name}</button>
              <span className='text-ui-sm text-muted'>{asDef(s).holds === 'terrain' ? 'Heights' : 'Pictures'}</span>
              <Button size='icon' variant='ghost' className='h-7 w-7 p-1' title={`Delete ${s.name}`}
                onClick={() => write(list => list.filter(m => m.id !== s.id))}><DeleteIcon /></Button>
            </div>
          ))}
          <div><Button size='icon' variant='ghost' className='h-7 w-7 p-1' title='A new map source' onClick={add}><PlusIcon /></Button></div>
        </div>
      </Section>
      {selected && <MapSourceEditor key={selected.id} source={asDef(selected)}
        onChange={patch => write(list => list.map(m => (m.id === selected.id ? { ...m, ...patch } as MapSourceSettings : m)))} />}
    </>
  )
}

const COVERS: { label: string; min: number; max: number }[] = [
  { label: 'West', min: -180, max: 180 }, { label: 'South', min: -MAX_MAP_LATITUDE, max: MAX_MAP_LATITUDE },
  { label: 'East', min: -180, max: 180 }, { label: 'North', min: -MAX_MAP_LATITUDE, max: MAX_MAP_LATITUDE },
]

function MapSourceEditor({ source, onChange }: { source: MapSourceDef; onChange: (patch: Partial<MapSourceDef>) => void }) {
  const problem = mapAddressProblem(source.url)
  const covers = source.bounds ?? [-180, -85, 180, 85]
  const row = (label: string, control: React.ReactNode) => <Field label={label} labelClassName={OPTION_LABEL}>{control}</Field>
  return (
    <Section title='Map source'>
      <div className='flex flex-col gap-1'>
        {row('Map name', <TextInput value={source.name} maxLength={80} onChange={v => { if (v.trim()) onChange({ name: v }) }} />)}
        {row('Tile address', <TextInput value={source.url} maxLength={1000} placeholder='https://tiles.example.com/{z}/{x}/{y}.png' onChange={v => onChange({ url: v.trim() })} />)}
        {problem && <Hint>{problem}</Hint>}
        {row('Holds', (
          <Select className='flex-1' value={source.holds} onChange={e => onChange({ holds: e.target.value as MapSourceDef['holds'] })}>
            <option value='imagery'>Pictures</option>
            <option value='terrain'>Heights</option>
          </Select>
        ))}
        {source.holds === 'terrain' && row('Heights as', (
          <Select className='flex-1' value={source.heights} onChange={e => onChange({ heights: e.target.value as MapSourceDef['heights'] })}>
            <option value='terrarium'>Terrarium</option>
            <option value='mapbox'>Terrain-RGB</option>
          </Select>
        ))}
        {row('Tile size', (
          <Select className='flex-1' value={String(source.tileSize)} onChange={e => onChange({ tileSize: e.target.value === '512' ? 512 : 256 })}>
            <option value='256'>256 px</option>
            <option value='512'>512 px</option>
          </Select>
        ))}
        {row('First zoom', <NumberInput value={source.minZoom} min={0} max={source.maxZoom} step={1} onChange={v => onChange({ minZoom: Math.round(v) })} />)}
        {row('Last zoom', <NumberInput value={source.maxZoom} min={source.minZoom} max={22} step={1} onChange={v => onChange({ maxZoom: Math.round(v) })} />)}
        {row('Rows from', (
          <Select className='flex-1' value={source.rows} onChange={e => onChange({ rows: e.target.value as MapSourceDef['rows'] })}>
            <option value='xyz'>North (XYZ)</option>
            <option value='tms'>South (TMS)</option>
          </Select>
        ))}
        {row('Covers', (
          <Select className='flex-1' value={source.bounds ? 'part' : 'world'} onChange={e => onChange({ bounds: e.target.value === 'part' ? [-180, -85, 180, 85] : null })}>
            <option value='world'>The world</option>
            <option value='part'>A part of it</option>
          </Select>
        ))}
        {source.bounds && COVERS.map((c, i) => (
          <React.Fragment key={c.label}>
            {row(c.label, <NumberInput value={covers[i]} min={c.min} max={c.max} step={0.01}
              onChange={v => onChange({ bounds: covers.map((b, k) => (k === i ? v : b)) as MapSourceDef['bounds'] })} />)}
          </React.Fragment>
        ))}
        {row('Credit', <TextInput value={source.attribution} maxLength={300} placeholder='Who the tiles are by' onChange={v => onChange({ attribution: v })} />)}
        {row('Credit link', <TextInput value={source.attributionUrl} maxLength={500} placeholder='https://' onChange={v => onChange({ attributionUrl: v.trim() })} />)}
      </div>
    </Section>
  )
}
