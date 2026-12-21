import { useMemo, useState } from 'react'
import { checkIds, defaultDataGradient, importReportSummary, MathUtils, parseIds, parseImportReport, type ElementModelNode, type IdsSpecificationResult } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { Button, DocScope, FileButton, Hint, SectionTitle, Select, TextInput, Toggle, cn, labelClass, ICON_CATEGORY_TEXT } from '@cleo/app-kit/ui'
import { useEventBus } from '../EventBusContext'
import { ElementModelIcon } from '../sceneInspector/nodeIcons'
import DeclaredSections from '../properties/DeclaredSections'
import { saveElementFile } from './exportElementFile'
import { otherElementModels } from './otherElementModels'
import { useCleoEngine } from '../EngineContext'
import MaterialPicker, { liveMaterial } from '../terrainMaterials/MaterialPicker'
import { isMaterialInstance } from '../../utils/materialInstances'
import type { MaterialAsset } from '../../utils/materials'
import { toast } from '@cleo/app-kit/feedback/toastStore'

// The Element Model's card (docs/studio/elements.md): what it holds, its storeys and types shown or hidden, a search
// over its elements with the found one's property sets, and a quick colouring by a property. The looks set here are
// for looking at it while you work: they are not saved, and Play starts with every element as imported. Its Look rows
// (shading, ghosts) are the node's own and are saved, as is the material each element type is drawn with while Shaded
// (a slot under each type): an instance of a library material of the node's own, as a model's slot takes.

const MAX_FOUND = 40

const GROUPS = [
  { column: 'systems', title: 'Systems' },
  { column: 'materials', title: 'Materials' },
  { column: 'classifications', title: 'Classifications' },
] as const

export function ElementModelEditor({ node }: { node: ElementModelNode }) {
  const [, bump] = useState(0)
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<number | null>(null)
  const [colourBy, setColourBy] = useState('')
  const [alignWith, setAlignWith] = useState('')
  const [ids, setIds] = useState<{ file: string; title: string; results: IdsSpecificationResult[]; error?: string } | null>(null)
  const eventEmitter = useEventBus()
  const { createMaterialInstance } = useCleoEngine()
  const changed = () => { node.applyLooks(); bump(x => x + 1) }
  // Shaded (with or without edges), each type can be drawn with a material of its own.
  const typeSlots = node.shading === 'shaded' || node.shading === 'edges'
  /** Draw every `type` element with `asset`: an instance of a plain material of this node's own, an instance as it is. */
  const linkTypeMaterial = (type: string, asset: MaterialAsset) => {
    const target = isMaterialInstance(asset) ? asset
      : createMaterialInstance(asset, { owner: { kind: 'node', id: node.id, name: `${node.name} ${type}` } }) ?? asset
    if (!node.setTypeMaterial(type, liveMaterial(target), target.id)) {
      toast.warning(`“${asset.name}” is not a PBR material. An Element Model draws its types with PBR materials.`, { title: 'Material not used' })
      return
    }
    eventEmitter.emit('TEXTURES_CHANGED')
    eventEmitter.emit('SCENE_CHANGED')
    changed()
  }
  const unlinkTypeMaterial = (type: string) => {
    node.setTypeMaterial(type, null)
    eventEmitter.emit('SCENE_CHANGED')
    changed()
  }
  const t = node.elements

  const storeyCounts = useMemo(() => t.storeys.map((_, s) => t.storey.filter(x => x === s).length), [t])
  const typeCounts = useMemo(() => {
    const m = new Map<string, number[]>()
    t.types.forEach((type, i) => { const list = m.get(type || '—') ?? []; list.push(i); m.set(type || '—', list) })
    return [...m.entries()].sort((a, b) => b[1].length - a[1].length)
  }, [t])
  // Systems, materials and classifications: each value with its elements, most common first.
  const groups = useMemo(() => GROUPS.flatMap(({ column, title }) => {
    const values = t[column]
    if (!values) return []
    const m = new Map<string, number[]>()
    values.forEach((list, i) => { for (const v of list) { const at = m.get(v) ?? []; at.push(i); m.set(v, at) } })
    return m.size ? [{ title, entries: [...m.entries()].sort((a, b) => b[1].length - a[1].length) }] : []
  }), [t])

  const found = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return []
    const out: number[] = []
    for (let i = 0; i < t.globalIds.length && out.length < MAX_FOUND; i++)
      if (t.names[i].toLowerCase().includes(q) || t.globalIds[i].toLowerCase() === q || t.types[i].toLowerCase().includes(q) || (t.typeNames?.[i] ?? '').toLowerCase().includes(q)) out.push(i)
    return out
  }, [query, t])

  const allIn = (list: number[]) => list.every(i => node.isElementVisible(i))
  const pick = (i: number) => {
    if (picked !== null) node.highlight(picked, false)
    setPicked(i)
    node.highlight(i, true)
    changed()
  }
  const colourByProperty = () => {
    const values: [number, number][] = []
    for (let i = 0; i < node.elementCount; i++) {
      const v = node.elementProperty(i, colourBy.trim())
      const n = typeof v === 'number' ? v : typeof v === 'boolean' ? Number(v) : Number(v)
      if (v !== undefined && Number.isFinite(n)) values.push([i, n])
    }
    if (!values.length) return
    const lo = Math.min(...values.map(v => v[1])), hi = Math.max(...values.map(v => v[1]))
    const gradient = defaultDataGradient()
    for (const [i, v] of values) node.setColor(i, MathUtils.evaluateGradient(gradient, hi > lo ? (v - lo) / (hi - lo) : 0.5).slice(0, 3))
    changed()
  }
  const others = otherElementModels(node)
  const anchor = others.find(o => o.id === alignWith) ?? others[0] ?? null
  const georef = node.georef
  const align = () => {
    if (!anchor) return
    node.alignTo(anchor)
    eventEmitter.emit('SCENE_CHANGED', { kind: 'transform', node })
    bump(x => x + 1)
  }
  const checkAgainstIds = async (files: File[]) => {
    const file = files[0]
    if (!file) return
    try {
      const doc = parseIds(await file.text())
      setIds({ file: file.name, title: doc.title, results: checkIds(doc, node.elements) })
    } catch (err) {
      setIds({ file: file.name, title: '', results: [], error: err instanceof Error ? err.message : String(err) })
    }
  }
  /** Failing elements red and passing ones green; everything else as it was. */
  const showIdsResult = (r: IdsSpecificationResult) => {
    const failing = new Set(r.failed)
    for (const i of r.applicable) node.setColor(i, failing.has(i) ? [0.9, 0.15, 0.1] : [0.2, 0.75, 0.3])
    changed()
  }
  const report = useMemo(() => parseImportReport(node.elementData?.source?.report), [node.elementData])
  const props = picked !== null ? node.elementProperties(picked) : null
  const info = picked !== null ? node.element(picked) : null

  return (
    <DocScope page='studio/elements'>
      <Collapsable title='Element Model' icon={<ElementModelIcon />} iconClassName={ICON_CATEGORY_TEXT.geometry} persistKey='node.elementModel' defaultOpen>
        <div className='w-full p-2'>
          <p className='text-ui-sm text-muted'>
            {node.elementCount.toLocaleString()} elements, {t.storeys.length} level{t.storeys.length === 1 ? '' : 's'}.
            {' '}Origin in its source: {node.origin.map(v => Number(v.toFixed(3))).join(', ')} m.
            {georef && <> On the map{georef.crs ? ` ${georef.crs}` : ''}: {Math.round(georef.eastings * 1000) / 1000} E, {Math.round(georef.northings * 1000) / 1000} N.</>}
          </p>
          {others.length > 0 && (
            <div className='mt-1 flex items-center gap-1'>
              <span className={cn(labelClass, 'shrink-0')}>Align with</span>
              <Select className='min-w-0 flex-1' value={anchor?.id ?? ''} onChange={e => setAlignWith(e.target.value)}
                title="Another Element Model this one stands with: a building's architecture, structure and services read from separate files">
                {others.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
              </Select>
              <Button size='sm' variant='ghost' disabled={!anchor} onClick={align}
                title={georef && anchor?.georef ? 'Place it where the map both files are on puts it' : 'Place it where the project coordinates both files share put it'}>Align</Button>
            </div>
          )}
          {node.boundAssetState && (
            <p className='text-ui-sm text-muted' title={node.boundAssetState.message ?? undefined}>
              From its Data Binding: {node.boundAssetState.asset}
              {node.boundAssetState.phase === 'loading' ? ` (${Math.round(node.boundAssetState.progress * 100)}%)`
                : node.boundAssetState.phase === 'failed' ? ` — could not be read: ${node.boundAssetState.message}` : ''}
            </p>
          )}
          <div className='mt-1 flex justify-end'>
            <Button size='sm' variant='ghost' disabled={!node.elementCount}
              title='Save this model as an element file (.cleoelements) a server can host for an Element Model bound to it by a Data Binding'
              onClick={() => saveElementFile(node)}>Export element file…</Button>
          </div>

          {report && (
            <>
              <SectionTitle title='Import report' className='mt-3 mb-1' />
              <p className='text-ui-sm text-muted' title={report.reader}>{importReportSummary(report)}.</p>
              {report.issues.map(issue => (
                <details key={issue.code} className='text-ui-sm'>
                  <summary className={cn('cursor-pointer', issue.level === 'error' ? 'text-danger' : issue.level === 'warning' ? 'text-warning' : 'text-muted')}>
                    {issue.message} <span className='tabular-nums'>({issue.count.toLocaleString()})</span>
                  </summary>
                  {issue.examples.length > 0 && (
                    <div className='pl-3 font-mono text-muted'>
                      {issue.examples.map(e => {
                        const i = node.findElement(e)
                        return i >= 0
                          ? <button key={e} className='block truncate hover:underline' onClick={() => pick(i)}>{e}</button>
                          : <div key={e} className='truncate'>{e}</div>
                      })}
                    </div>
                  )}
                </details>
              ))}
            </>
          )}

          <DeclaredSections node={node} onChange={() => bump(x => x + 1)} />

          {t.storeys.length > 0 && (
            <>
              <SectionTitle title='Levels' className='mt-3 mb-1' />
              {t.storeys.map((name, s) => {
                const list = t.storey.flatMap((x, i) => (x === s ? [i] : []))
                return (
                  <div key={s} className='flex items-center gap-2 text-ui-sm'>
                    <Toggle checked={allIn(list)} title={`Show ${name}`} onChange={v => { node.setVisible(list, v); changed() }} />
                    <span className='flex-1 truncate'>{name}</span>
                    <span className='text-muted tabular-nums'>{storeyCounts[s]}</span>
                  </div>
                )
              })}
            </>
          )}

          <SectionTitle title='Types' className='mt-3 mb-1' />
          {typeSlots && <Hint className='mb-1'>Each type’s material, drawn while Shaded: none draws its elements in the file’s colours.</Hint>}
          {typeCounts.map(([type, list]) => (
            <div key={type} className={cn(typeSlots && 'mb-1.5')}>
              <div className='flex items-center gap-2 text-ui-sm'>
                <Toggle checked={allIn(list)} title={`Show every ${type}`} onChange={v => { node.setVisible(list, v); changed() }} />
                <span className='flex-1 truncate'>{type}</span>
                <span className='text-muted tabular-nums'>{list.length}</span>
              </div>
              {typeSlots && (
                <div className='mt-0.5 flex items-start gap-1 pl-7'>
                  <div className='min-w-0 flex-1'>
                    <MaterialPicker value={node.typeMaterialAssetId(type)}
                      placeholder={node.typeMaterial(type) ? '(its own material)' : '(the file’s colours)'} newName={() => `${type} material`}
                      title={`The material every ${type} is drawn with while Shaded — drop one here too`}
                      onPick={a => linkTypeMaterial(type, a)} />
                  </div>
                  {node.typeMaterial(type) && (
                    <Button size='sm' variant='remove' className='px-1' title={`Draw every ${type} in the file’s colours again`}
                      onClick={() => unlinkTypeMaterial(type)}>✕</Button>
                  )}
                </div>
              )}
            </div>
          ))}

          {groups.map(({ title, entries }) => (
            <details key={title} className='mt-3'>
              <summary className='cursor-pointer'><SectionTitle title={`${title} (${entries.length})`} doc={`studio/elements#element-model::${title}`} className='inline' /></summary>
              {entries.slice(0, 30).map(([value, list]) => (
                <div key={value} className='flex items-center gap-2 text-ui-sm'>
                  <Toggle checked={allIn(list)} title={`Show everything in ${value}`} onChange={v => { node.setVisible(list, v); changed() }} />
                  <span className='flex-1 truncate' title={value}>{value}</span>
                  <span className='text-muted tabular-nums'>{list.length}</span>
                </div>
              ))}
            </details>
          ))}

          <SectionTitle title='Find' className='mt-3 mb-1' />
          <TextInput className='w-full' value={query} placeholder='Name, type, type name or GlobalId' onChange={setQuery} />
          <div className='mt-1 flex max-h-48 flex-col overflow-auto'>
            {found.map(i => (
              <button key={i} className={cn('truncate rounded px-1 py-0.5 text-left text-ui-sm hover:bg-control', picked === i && 'bg-control')}
                title={t.globalIds[i]} onClick={() => pick(i)}>
                {t.names[i] || t.globalIds[i]} <span className='text-muted'>{t.types[i]}</span>
              </button>
            ))}
            {query.trim() && !found.length && <Hint>Nothing matches.</Hint>}
          </div>

          {info && (
            <>
              <SectionTitle title='Properties' className='mt-3 mb-1' />
              <div className='flex flex-col gap-0.5 text-ui-sm'>
                <div className='flex gap-2'><span className={cn(labelClass, 'w-[92px]')}>GlobalId</span><span className='truncate font-mono'>{info.globalId}</span></div>
                <div className='flex gap-2'><span className={cn(labelClass, 'w-[92px]')}>Type</span><span>{info.type}</span></div>
                {info.typeName && <div className='flex gap-2'><span className={cn(labelClass, 'w-[92px]')}>Type name</span><span className='truncate' title={info.typeName}>{info.typeName}</span></div>}
                {info.storey && <div className='flex gap-2'><span className={cn(labelClass, 'w-[92px]')}>Level</span><span>{info.storey}</span></div>}
                {(['systems', 'materials', 'classifications'] as const).map(k => {
                  const values = node.elementGroups(picked!)[k]
                  return values.length ? <div key={k} className='flex gap-2'><span className={cn(labelClass, 'w-[92px] capitalize')}>{k}</span><span className='truncate' title={values.join(', ')}>{values.join(', ')}</span></div> : null
                })}
                {props && Object.entries(props).map(([set, values]) => (
                  <div key={set} className='mt-1'>
                    <div className='text-muted'>{set}</div>
                    {Object.entries(values).map(([k, v]) => (
                      <div key={k} className='flex gap-2 pl-2'><span className={cn(labelClass, 'w-[120px] truncate')} title={`${set}.${k}`}>{k}</span><span className='truncate'>{String(v)}{typeof v === 'number' && node.elementPropertyUnit(picked!, `${set}.${k}`) ? ` ${node.elementPropertyUnit(picked!, `${set}.${k}`)}` : ''}</span></div>
                    ))}
                  </div>
                ))}
              </div>
            </>
          )}

          <SectionTitle title='Check against IDS' className='mt-3 mb-1' />
          <div className='flex items-center gap-1'>
            <FileButton accept='.ids,.xml' onFiles={checkAgainstIds} disabled={!node.elementCount}
              title="Check this model against an IDS file (buildingSMART's Information Delivery Specification): what a project requires of its model">Choose an IDS file…</FileButton>
            {ids && <span className='truncate text-ui-sm text-muted' title={ids.file}>{ids.title || ids.file}</span>}
          </div>
          {ids?.error && <Hint>Could not read {ids.file}: {ids.error}</Hint>}
          {ids?.results.map((r, k) => (
            <details key={k} className='text-ui-sm'>
              <summary className='cursor-pointer'>
                <span className={cn('mr-1 font-medium', r.status === 'fail' ? 'text-danger' : r.status === 'pass' ? 'text-success' : 'text-warning')}>
                  {r.status === 'fail' ? 'Fails' : r.status === 'pass' ? 'Passes' : 'Not checked'}
                </span>
                {r.name} <span className='text-muted tabular-nums'>({r.failed.length ? `${r.failed.length} of ` : ''}{r.applicable.length})</span>
              </summary>
              <div className='pl-3'>
                {r.description && <div className='text-muted'>{r.description}</div>}
                {r.reasons.map((why, i) => <div key={i} className='truncate' title={why}>{why}</div>)}
                {r.unchecked.length > 0 && <div className='text-muted'>Not checked: {r.unchecked.join('; ')}</div>}
                {r.applicable.length > 0 && <Button size='sm' variant='ghost' onClick={() => showIdsResult(r)} title='Colour what fails red and what passes green'>Show</Button>}
              </div>
            </details>
          ))}

          <SectionTitle title='Colour by' className='mt-3 mb-1' />
          <div className='flex items-center gap-1'>
            <TextInput className='flex-1' value={colourBy} placeholder='Pset_SpaceCommon.NetFloorArea' onChange={setColourBy} />
            <Button size='sm' variant='ghost' title='Colour every element by this property, low blue to high red' onClick={colourByProperty}>Colour</Button>
          </div>
          <div className='mt-2 flex justify-end'>
            <Button size='sm' variant='ghost' title='Every element as imported again' onClick={() => { node.clearLooks(); setPicked(null); changed() }}>Clear looks</Button>
          </div>
        </div>
      </Collapsable>
    </DocScope>
  )
}
