import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  CheckCircleIcon, CloseIcon, DownloadIcon, ExternalLinkIcon, ImageIcon, JOINED_DIVIDER_CLASS, JOINED_GROUP_CLASS, PlaceIcon,
  PropertyRow, PropertyTable, RestartIcon, SearchIcon, SectionTitle, SegmentedControl, Select, TextInput, cn,
} from '@cleo/app-kit/ui'
import { useCleoEngine } from '../EngineContext'
import { ModelIcon, SkyboxIcon } from '../sceneInspector/nodeIcons'
import { MaterialIcon } from '../nodeInspector/sectionIcons'
import ExperimentalTag from '../projectFeatures/ExperimentalTag'
import { PLACE_SOURCE_ASSET, encodeSourceDrag, type SourceDragPayload } from './dragPayload'
import { provenanceIndex, provenanceKey } from './provenance'
import { useSourceIngest } from './useSourceIngest'
import type { AssetSource, SourceAssetKind, SourceCategory, SourceItem, SourceItemDetails, SourceSort } from './types'

// The browser of one asset source, in its addon's dock tab: what Unreal's Bridge and Fab are to Megascans and Fab.
// A kind switch (models, materials, skies), a search, a category and a sort over a grid of cards, and the detail
// pane of the card picked, with its license, authors, facts and the download to make. A card is dragged onto the
// viewport or the Assets explorer (dragPayload.ts) or brought in from the detail pane; both download it, import it
// and place it (useSourceIngest, EngineViewport). The source's credit stays in sight at the foot of the panel.

/** Cards fetched per page: the grid asks for the next page as its end scrolls into view. */
const PAGE = 120

/** How long typing pauses before the search runs. */
const SEARCH_DEBOUNCE_MS = 200

const KIND_ICON: Record<SourceAssetKind, () => JSX.Element> = { model: ModelIcon, material: MaterialIcon, hdri: SkyboxIcon }
const KIND_TITLE: Record<SourceAssetKind, string> = { model: 'Models', material: 'Materials', hdri: 'HDRI skies' }
const PLACE_TITLE: Record<SourceAssetKind, string> = {
  model: 'Place in the scene, in front of the camera',
  material: 'Apply to the selected model',
  hdri: "Use as the scene's sky",
}
const SORT_LABEL: Record<SourceSort, string> = { relevance: 'Best match', popular: 'Most downloaded', newest: 'Newest', name: 'Name' }

export const formatSize = (bytes?: number): string => {
  if (!bytes) return ''
  if (bytes >= 1073741824) return `${(bytes / 1073741824).toFixed(1)} GB`
  if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(bytes >= 104857600 ? 0 : 1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

/** What the browser shows of each source between remounts (it is `renderer: 'always'`, but a layout reset remounts). */
const memory = new Map<string, { kind: SourceAssetKind; text: string; category: string; sort: SourceSort | '' }>()

export default function AssetSourceBrowser({ source, active = true, experimental = false }: {
  source: AssetSource
  /** Whether its tab is the one showing: a hidden browser fetches nothing. */
  active?: boolean
  experimental?: boolean
}) {
  const { models, materials, textures, eventEmitter } = useCleoEngine()
  const ensureSourceAsset = useSourceIngest()
  const remembered = memory.get(source.id)
  const [kind, setKind] = useState<SourceAssetKind>(remembered?.kind ?? source.kinds[0] ?? 'model')
  const [text, setText] = useState(remembered?.text ?? '')
  const [query, setQuery] = useState(remembered?.text ?? '')
  const [category, setCategory] = useState(remembered?.category ?? '')
  const [sort, setSort] = useState<SourceSort | ''>(remembered?.sort ?? '')
  const [categories, setCategories] = useState<readonly SourceCategory[]>([])
  const [items, setItems] = useState<readonly SourceItem[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [retry, setRetry] = useState(0)
  const [selected, setSelected] = useState<SourceItem | null>(null)
  // The resolution picked in the detail pane, for a drag of that same card. A ref: picking it re-renders nothing.
  const chosenVariant = useRef<string | undefined>(undefined)

  useEffect(() => { memory.set(source.id, { kind, text, category, sort }) }, [source.id, kind, text, category, sort])

  // Search as typing pauses.
  useEffect(() => {
    const t = setTimeout(() => setQuery(text), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(t)
  }, [text])

  const effectiveSort: SourceSort = sort || (query.trim() ? 'relevance' : 'popular')

  useEffect(() => {
    if (!active) return
    const abort = new AbortController()
    source.categories(kind, abort.signal).then(setCategories, () => setCategories([]))
    return () => abort.abort()
  }, [source, kind, active, retry])

  // The first page of the query; more pages join it from the sentinel below.
  useEffect(() => {
    if (!active) return
    const abort = new AbortController()
    setLoading(true)
    setError(null)
    source.search({ kind, text: query, category: category || undefined, sort: effectiveSort, offset: 0, limit: PAGE }, abort.signal)
      .then(page => { setItems(page.items); setTotal(page.total) })
      .catch(e => { if ((e as Error)?.name !== 'AbortError') { setError((e as Error)?.message ?? String(e)); setItems([]); setTotal(0) } })
      .finally(() => { if (!abort.signal.aborted) setLoading(false) })
    return () => abort.abort()
  }, [source, kind, query, category, effectiveSort, active, retry])

  const loadingMoreRef = useRef(false)
  const loadMore = useCallback(() => {
    if (loadingMoreRef.current || items.length >= total) return
    loadingMoreRef.current = true
    source.search({ kind, text: query, category: category || undefined, sort: effectiveSort, offset: items.length, limit: PAGE })
      .then(page => setItems(prev => [...prev, ...page.items.filter(i => !prev.some(p => p.id === i.id))]))
      .catch(() => { /* the sentinel asks again when it next scrolls into view */ })
      .finally(() => { loadingMoreRef.current = false })
  }, [source, kind, query, category, effectiveSort, items.length, total])

  const sentinelRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = sentinelRef.current
    if (!el || !active) return
    const io = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) loadMore() }, { rootMargin: '200px' })
    io.observe(el)
    return () => io.disconnect()
  }, [loadMore, active, items.length])

  const inProject = useMemo(() => provenanceIndex({ models, materials, textures }), [models, materials, textures])
  const has = (item: SourceItem) => inProject.has(provenanceKey({ sourceId: item.sourceId, kind: item.kind, assetId: item.id }))

  const switchKind = (next: SourceAssetKind) => {
    if (next === kind) return
    setKind(next)
    setCategory('')
    setSelected(null)
  }

  const payloadFor = (item: SourceItem, variant?: string): SourceDragPayload => ({
    sourceId: source.id, kind: item.kind, itemId: item.id, name: item.name,
    variant: variant ?? source.preferredVariant?.(item.kind) ?? '1k',
  })

  return (
    <div className='flex flex-col w-full h-full min-h-0 text-ui'>
      <div className='h-[30px] shrink-0 flex items-center gap-2 px-2 border-b border-border-subtle bg-surface-sunken'>
        <SegmentedControl<SourceAssetKind> joined size='sm' value={kind} onChange={switchKind}
          options={source.kinds.map(k => {
            const Icon = KIND_ICON[k]
            return { value: k, label: <span className='inline-flex w-[15px] h-[15px]'><Icon /></span>, title: `${source.name} ${KIND_TITLE[k].toLowerCase()}` }
          })} />
        <div className='relative flex-1 min-w-[120px] max-w-[360px]'>
          <span className='absolute left-1.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-dim pointer-events-none'><SearchIcon /></span>
          <TextInput value={text} onChange={setText} placeholder={`Search ${source.name}`} className='w-full pl-6'
            aria-label={`Search ${source.name}`} onKeyDown={e => { if (e.key === 'Escape') setText('') }} />
        </div>
        <Select value={category} onChange={e => setCategory(e.target.value)} className='max-w-[180px]' title='Show one category'>
          <option value=''>All categories</option>
          {categories.map(c => <option key={c.id} value={c.id}>{c.label}{c.count ? ` (${c.count})` : ''}</option>)}
        </Select>
        <Select value={sort} onChange={e => setSort(e.target.value as SourceSort | '')} title='Order'>
          <option value=''>{query.trim() ? SORT_LABEL.relevance : SORT_LABEL.popular}</option>
          {(['popular', 'newest', 'name'] as SourceSort[]).map(s => <option key={s} value={s}>{SORT_LABEL[s]}</option>)}
        </Select>
        <span className='ml-auto text-ui-xs text-dim shrink-0'>{loading ? 'Loading…' : `${total.toLocaleString('en-US')} ${total === 1 ? 'asset' : 'assets'}`}</span>
        {experimental && <ExperimentalTag variant='icon' />}
      </div>

      <div className='flex flex-1 min-h-0'>
        <div className='flex-1 min-w-0 overflow-y-auto p-2'>
          {error ? (
            <div className='h-full flex flex-col items-center justify-center gap-2 text-ui-sm text-muted'>
              <span>{error}</span>
              <button type='button' className='inline-flex items-center gap-1 px-2 py-0.5 rounded border border-border hover:bg-control text-fg'
                title='Try again' aria-label='Try again' onClick={() => setRetry(n => n + 1)}>
                <span className='w-3.5 h-3.5'><RestartIcon /></span>
              </button>
            </div>
          ) : !loading && items.length === 0 ? (
            <div className='h-full flex items-center justify-center text-ui-sm text-dim'>Nothing matches.</div>
          ) : (
            <div className='grid gap-2' style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(92px, 1fr))' }}>
              {items.map(item => (
                <SourceCard key={item.id} item={item} selected={selected?.id === item.id} inProject={has(item)}
                  onSelect={() => setSelected(s => (s?.id === item.id ? null : item))}
                  onDragStart={(e, img) => {
                    encodeSourceDrag(e.dataTransfer, payloadFor(item, selected?.id === item.id ? chosenVariant.current : undefined))
                    if (img) e.dataTransfer.setDragImage(img, img.width / 2, img.height / 2)
                  }} />
              ))}
            </div>
          )}
          <div ref={sentinelRef} className='h-1' />
        </div>
        {selected && (
          <SourceDetails key={`${selected.kind}:${selected.id}`} source={source} item={selected} inProject={has(selected)}
            onVariant={v => { chosenVariant.current = v }}
            onClose={() => setSelected(null)}
            onTag={tag => setText(tag)}
            onAdd={variant => { void ensureSourceAsset(payloadFor(selected, variant)) }}
            onPlace={variant => eventEmitter.emit(PLACE_SOURCE_ASSET, payloadFor(selected, variant))} />
        )}
      </div>

      <div className='h-[22px] shrink-0 flex items-center px-2 border-t border-border-subtle bg-surface-sunken text-ui-xs text-dim'>
        <a href={source.homepage} target='_blank' rel='noreferrer noopener' className='hover:text-fg hover:underline'
          title={`Open ${source.homepage}`}>{source.credit}</a>
        <span className='ml-auto'>Drag onto the viewport or the Assets explorer</span>
      </div>
    </div>
  )
}

function SourceCard({ item, selected, inProject, onSelect, onDragStart }: {
  item: SourceItem
  selected: boolean
  inProject: boolean
  onSelect: () => void
  onDragStart: (e: React.DragEvent, img: HTMLImageElement | null) => void
}) {
  const imgRef = useRef<HTMLImageElement>(null)
  const [failed, setFailed] = useState(false)
  return (
    <div role='button' tabIndex={0} draggable title={item.name}
      onClick={onSelect} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect() } }}
      onDragStart={e => onDragStart(e, failed ? null : imgRef.current)}
      className={cn('relative flex flex-col rounded border overflow-hidden cursor-grab select-none bg-surface',
        selected ? 'border-primary' : 'border-border-subtle hover:border-border')}>
      {/* Square whatever the image: some previews come back taller than wide, and would stretch the card. */}
      <div className='relative aspect-square overflow-hidden bg-surface-sunken flex items-center justify-center'>
        {failed ? <span className='w-6 h-6 text-dim'><ImageIcon /></span> : (
          <img ref={imgRef} src={item.thumbnailUrl} alt='' loading='lazy' decoding='async' draggable={false}
            className='absolute inset-0 w-full h-full object-cover' onError={() => setFailed(true)} />
        )}
      </div>
      <div className='px-1 py-0.5 text-ui-xs text-muted truncate'>{item.name}</div>
      {inProject && (
        <span className='absolute top-1 right-1 w-4 h-4 rounded-full bg-surface/80 text-success' title='In this project'>
          <CheckCircleIcon />
        </span>
      )}
    </div>
  )
}

function SourceDetails({ source, item, inProject, onVariant, onClose, onTag, onAdd, onPlace }: {
  source: AssetSource
  item: SourceItem
  inProject: boolean
  onVariant: (variant: string) => void
  onClose: () => void
  onTag: (tag: string) => void
  onAdd: (variant: string) => void
  onPlace: (variant: string) => void
}) {
  const [details, setDetails] = useState<SourceItemDetails | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [variant, setVariant] = useState<string>('')

  useEffect(() => {
    const abort = new AbortController()
    setDetails(null)
    setError(null)
    source.details(item.kind, item.id, abort.signal).then(d => {
      setDetails(d)
      setVariant(d.defaultVariant)
      onVariant(d.defaultVariant)
    }, e => { if ((e as Error)?.name !== 'AbortError') setError((e as Error)?.message ?? String(e)) })
    return () => abort.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, item.kind, item.id])

  const pick = (v: string) => {
    setVariant(v)
    onVariant(v)
    source.rememberVariant?.(item.kind, v)
  }

  const button = 'flex items-center justify-center w-8 h-[26px] text-muted hover:text-fg hover:bg-control disabled:opacity-40 disabled:pointer-events-none'
  return (
    // The bottom strip is short: the preview sits beside the name and the actions, not above them.
    <div className='w-[320px] shrink-0 border-l border-border-subtle overflow-y-auto bg-surface'>
      <div className='flex items-start gap-2 p-2'>
        <img src={details?.previewUrl ?? item.thumbnailUrl} alt='' draggable={false}
          className='w-[88px] h-[88px] shrink-0 object-cover rounded bg-surface-sunken' />
        <div className='flex-1 min-w-0 flex flex-col gap-1.5'>
          <div className='text-ui font-semibold text-fg truncate' title={item.name}>{item.name}</div>
          {details && details.authors.length > 0 && (
            <div className='text-ui-xs text-muted truncate'>by {details.authors.map(a => a.name).join(', ')}</div>
          )}
          {details && (
            <div className='flex items-center gap-2'>
              <div className={JOINED_GROUP_CLASS}>
                <button type='button' className={button} title={inProject ? `Add to the project again at ${variant.toUpperCase()}` : 'Add to the project'}
                  aria-label='Add to the project' disabled={!variant} onClick={() => onAdd(variant)}>
                  <span className='w-4 h-4'><DownloadIcon /></span>
                </button>
                <button type='button' className={cn(button, JOINED_DIVIDER_CLASS)} title={PLACE_TITLE[item.kind]} aria-label={PLACE_TITLE[item.kind]}
                  disabled={!variant} onClick={() => onPlace(variant)}>
                  <span className='w-4 h-4'><PlaceIcon /></span>
                </button>
                <button type='button' className={cn(button, JOINED_DIVIDER_CLASS)} title={`Open its page on ${source.name}`} aria-label={`Open its page on ${source.name}`}
                  onClick={() => window.open(details.pageUrl, '_blank', 'noopener,noreferrer')}>
                  <span className='w-4 h-4'><ExternalLinkIcon /></span>
                </button>
              </div>
              {inProject && <span className='inline-flex w-4 h-4 text-success' title='In this project'><CheckCircleIcon /></span>}
            </div>
          )}
        </div>
        <button type='button' className='w-5 h-5 shrink-0 text-dim hover:text-fg' title='Close the details' aria-label='Close the details' onClick={onClose}>
          <CloseIcon />
        </button>
      </div>
      {error && <div className='p-2 text-ui-sm text-danger-fg'>{error}</div>}
      {details && (
        <div className='px-2 pb-2 flex flex-col gap-3'>
          <Block title='Resolution' doc='studio/asset-sources#resolution'>
            <Select value={variant} onChange={e => pick(e.target.value)} className='w-full'>
              {details.variants.map(v => <option key={v.id} value={v.id}>{v.label}{v.bytes ? ` · ${formatSize(v.bytes)}` : ''}</option>)}
            </Select>
          </Block>

          <Block title='License' doc='studio/asset-sources#license'>
            <div className='text-ui-sm text-muted'>
              <a href={details.license.url} target='_blank' rel='noreferrer noopener' className='text-highlight hover:underline'>{details.license.name}</a>
              <div className='text-ui-xs text-dim'>
                {details.license.attributionRequired ? 'Credit the authors where you use it.' : 'No credit required.'}
                {' '}{details.license.commercialUse ? 'Commercial use allowed.' : 'Not for commercial use.'}
              </div>
            </div>
          </Block>

          {details.facts.length > 0 && (
            <PropertyTable columns={['40%', '60%']}>
              {details.facts.map(f => <PropertyRow key={f.label} label={f.label}><span className='text-ui-sm text-muted'>{f.value}</span></PropertyRow>)}
            </PropertyTable>
          )}

          {details.description && <div className='text-ui-xs text-muted'>{details.description}</div>}

          {details.tags.length > 0 && (
            <div className='flex flex-wrap gap-1'>
              {details.tags.map(tag => (
                <button key={tag} type='button' className='px-1.5 rounded bg-surface-sunken text-ui-xs text-muted hover:text-fg hover:bg-control'
                  title={`Search for "${tag}"`} onClick={() => onTag(tag)}>{tag}</button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function Block({ title, doc, children }: { title: string; doc: string; children: ReactNode }) {
  return (
    <div className='flex flex-col gap-1'>
      <SectionTitle title={title} doc={doc} />
      {children}
    </div>
  )
}
