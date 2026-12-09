import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react'
import {
  CheckCircleIcon, CloseIcon, DownloadIcon, ExternalLinkIcon, ImageIcon, JOINED_DIVIDER_CLASS, JOINED_GROUP_CLASS, PlaceIcon,
  PropertyRow, PropertyTable, RestartIcon, SearchIcon, SectionTitle, SegmentedControl, Select, TextInput, WarningIcon, cn,
} from '@cleo/app-kit/ui'
import { useCleoEngine } from '../EngineContext'
import { ModelIcon, SkyboxIcon } from '../sceneInspector/nodeIcons'
import { MaterialIcon } from '../nodeInspector/sectionIcons'
import ExperimentalTag from '../projectFeatures/ExperimentalTag'
import { LogoBox } from '../addons/AddonLogo'
import { PLACE_SOURCE_ASSET, encodeSourceDrag, type SourceDragPayload } from './dragPayload'
import { licenseLimits, licenseRestrictionSummary, licenseRestricts } from './licenseText'
import { countLabel, hasMore } from './paging'
import { provenanceIndex, provenanceKey } from './provenance'
import SourceAccountButton from './SourceAccountButton'
import { useSourceIngest } from './useSourceIngest'
import { variantLabel } from './variants'
import type { AssetSource, SourceAssetKind, SourceCategory, SourceItem, SourceItemDetails, SourceOption, SourceSort } from './types'

// The browser of one asset source, in its addon's dock tab: what Unreal's Bridge and Fab are to Megascans and Fab.
// A kind switch (models, materials, skies), a search, a category, the source's own filters (a license, a size) and a
// sort over a grid of cards, and the detail pane of the card picked, with its license, authors, facts and the
// download to make. A card is dragged onto the viewport or the Assets explorer (dragPayload.ts) or brought in from
// the detail pane; both download it, import it and place it (useSourceIngest, EngineViewport). The source's credit
// stays in sight at the foot of the panel, and a source whose downloads need an account shows who is signed in.

/** Cards fetched per page when the source does not say: the grid asks for the next page as its end scrolls into view. */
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
/** The orders a source that names none of its own offers (sources.sorts), the first being the default. */
const DEFAULT_SORTS: readonly SourceOption<SourceSort>[] = [
  { id: 'popular', label: 'Most downloaded' },
  { id: 'newest', label: 'Newest' },
  { id: 'name', label: 'Name' },
  { id: 'relevance', label: 'Best match' },
]

export const formatSize = (bytes?: number): string => {
  if (!bytes) return ''
  if (bytes >= 1073741824) return `${(bytes / 1073741824).toFixed(1)} GB`
  if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(bytes >= 104857600 ? 0 : 1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

/** What the browser shows of each source between remounts (it is `renderer: 'always'`, but a layout reset remounts). */
const memory = new Map<string, { kind: SourceAssetKind; text: string; category: string; sort: SourceSort | ''; filters: Record<string, string> }>()

const NO_FILTERS: Record<string, string> = {}

export default function AssetSourceBrowser({ source, active = true, experimental = false, logo }: {
  source: AssetSource
  /** Whether its tab is the one showing: a hidden browser fetches nothing. */
  active?: boolean
  experimental?: boolean
  /** The source's mark, beside its credit at the foot (its addon's logo). */
  logo?: ComponentType<{ className?: string }>
}) {
  const { models, materials, textures, eventEmitter } = useCleoEngine()
  const ensureSourceAsset = useSourceIngest()
  const remembered = memory.get(source.id)
  const [kind, setKind] = useState<SourceAssetKind>(remembered?.kind ?? source.kinds[0] ?? 'model')
  const [text, setText] = useState(remembered?.text ?? '')
  const [query, setQuery] = useState(remembered?.text ?? '')
  const [category, setCategory] = useState(remembered?.category ?? '')
  const [sort, setSort] = useState<SourceSort | ''>(remembered?.sort ?? '')
  const [filters, setFilters] = useState<Record<string, string>>(remembered?.filters ?? NO_FILTERS)
  const [categories, setCategories] = useState<readonly SourceCategory[]>([])
  const [items, setItems] = useState<readonly SourceItem[]>([])
  // How many match, when the source knows; otherwise whether more follow what is shown.
  const [total, setTotal] = useState<number | undefined>(0)
  const [more, setMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [retry, setRetry] = useState(0)
  const [selected, setSelected] = useState<SourceItem | null>(null)
  // The resolution picked in the detail pane, for a drag of that same card. A ref: picking it re-renders nothing.
  const chosenVariant = useRef<string | undefined>(undefined)
  const pageSize = source.pageSize ?? PAGE

  useEffect(() => { memory.set(source.id, { kind, text, category, sort, filters }) }, [source.id, kind, text, category, sort, filters])

  // Search as typing pauses.
  useEffect(() => {
    const t = setTimeout(() => setQuery(text), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(t)
  }, [text])

  const sorts = source.sorts?.(kind) ?? DEFAULT_SORTS
  const listedSorts = sorts.filter(s => s.id !== 'relevance')
  const relevance = sorts.find(s => s.id === 'relevance')
  // With words to match, the source's best match first (when it ranks one); without, its first order.
  const defaultSort: SourceOption<SourceSort> = (query.trim() && relevance) || listedSorts[0] || DEFAULT_SORTS[0]
  const effectiveSort: SourceSort = sort && sorts.some(s => s.id === sort) ? sort : defaultSort.id

  const sourceFilters = useMemo(() => source.filters?.(kind) ?? [], [source, kind])
  // Only the filters this kind has, at an option they still offer: what the query carries.
  const activeFilters = useMemo(() => {
    const out: Record<string, string> = {}
    for (const f of sourceFilters) if (filters[f.id] && f.options.some(o => o.id === filters[f.id])) out[f.id] = filters[f.id]
    return out
  }, [sourceFilters, filters])
  const filterKey = JSON.stringify(activeFilters)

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
    source.search({ kind, text: query, category: category || undefined, sort: effectiveSort, filters: activeFilters, offset: 0, limit: pageSize }, abort.signal)
      .then(page => { setItems(page.items); setTotal(page.total); setMore(hasMore(page.items.length, page)) })
      .catch(e => { if ((e as Error)?.name !== 'AbortError') { setError((e as Error)?.message ?? String(e)); setItems([]); setTotal(0); setMore(false) } })
      .finally(() => { if (!abort.signal.aborted) setLoading(false) })
    return () => abort.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- activeFilters is keyed by filterKey
  }, [source, kind, query, category, effectiveSort, filterKey, pageSize, active, retry])

  const loadingMoreRef = useRef(false)
  const loadMore = useCallback(() => {
    if (loadingMoreRef.current || !more) return
    loadingMoreRef.current = true
    const offset = items.length
    source.search({ kind, text: query, category: category || undefined, sort: effectiveSort, filters: activeFilters, offset, limit: pageSize })
      .then(page => {
        setItems(prev => [...prev, ...page.items.filter(i => !prev.some(p => p.id === i.id))])
        if (page.total !== undefined) setTotal(page.total)
        setMore(hasMore(offset + page.items.length, page))
      })
      .catch(() => { /* the sentinel asks again when it next scrolls into view */ })
      .finally(() => { loadingMoreRef.current = false })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- activeFilters is keyed by filterKey
  }, [source, kind, query, category, effectiveSort, filterKey, pageSize, items.length, more])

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
      {/* Wraps onto a second row when the source's filters do not fit beside the search (a narrow dock). */}
      <div className='min-h-[30px] shrink-0 flex flex-wrap items-center gap-x-2 gap-y-1 px-2 py-1 border-b border-border-subtle bg-surface-sunken'>
        {/* A source of one kind has nothing to switch between. */}
        {source.kinds.length > 1 && (
          <SegmentedControl<SourceAssetKind> joined size='sm' value={kind} onChange={switchKind}
            options={source.kinds.map(k => {
              const Icon = KIND_ICON[k]
              return { value: k, label: <span className='inline-flex w-[15px] h-[15px]'><Icon /></span>, title: `${source.name} ${KIND_TITLE[k].toLowerCase()}` }
            })} />
        )}
        <div className='relative flex-1 min-w-[160px] max-w-[360px]'>
          <span className='absolute left-1.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-dim pointer-events-none'><SearchIcon /></span>
          <TextInput value={text} onChange={setText} placeholder={`Search ${source.name}`} className='w-full pl-6'
            aria-label={`Search ${source.name}`} onKeyDown={e => { if (e.key === 'Escape') setText('') }} />
        </div>
        <Select value={category} onChange={e => setCategory(e.target.value)} className='max-w-[180px]' title='Show one category'>
          <option value=''>All categories</option>
          {categories.map(c => <option key={c.id} value={c.id}>{c.label}{c.count ? ` (${c.count})` : ''}</option>)}
        </Select>
        {sourceFilters.map(f => (
          <Select key={f.id} value={activeFilters[f.id] ?? ''} className='max-w-[150px]' title={f.title}
            onChange={e => { const v = e.target.value; setFilters(prev => ({ ...prev, [f.id]: v })) }}>
            <option value=''>{f.anyLabel}</option>
            {f.options.map(o => <option key={o.id} value={o.id} title={o.title}>{o.label}</option>)}
          </Select>
        ))}
        <Select value={sort && sort !== defaultSort.id ? sort : ''} onChange={e => setSort(e.target.value as SourceSort | '')} title='Order'>
          <option value=''>{defaultSort.label}</option>
          {listedSorts.filter(s => s.id !== defaultSort.id).map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
        </Select>
        <span className='ml-auto flex items-center gap-2 shrink-0'>
          <span className='text-ui-xs text-dim'>{loading ? 'Loading…' : countLabel(items.length, total, more)}</span>
          {source.account && <SourceAccountButton source={source} />}
          {experimental && <ExperimentalTag variant='icon' />}
        </span>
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
        {/* The source's own mark beside its credit, as its integration guidelines ask (its addon's logo). */}
        <a href={source.homepage} target='_blank' rel='noreferrer noopener' className='inline-flex items-center gap-1.5 hover:text-fg hover:underline'
          title={`Open ${source.homepage}`}><LogoBox logo={logo} className='w-3 h-3' />{source.credit}</a>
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
  const restricted = item.license && licenseRestricts(item.license) ? licenseRestrictionSummary(item.license) : ''
  const title = [item.name, item.author && `by ${item.author}`, item.license?.name].filter(Boolean).join(' · ')
  return (
    <div role='button' tabIndex={0} draggable title={title}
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
      {restricted && (
        <span className='absolute top-1 left-1 w-4 h-4 p-px rounded bg-surface/80 text-warning' title={`${item.license!.name}: ${restricted}`}>
          <WarningIcon />
        </span>
      )}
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
            <div className='text-ui-xs text-muted truncate'>
              by {details.authors.map((a, i) => (
                <span key={`${a.name}:${i}`}>
                  {i > 0 && ', '}
                  {a.url
                    ? <a href={a.url} target='_blank' rel='noreferrer noopener' className='hover:text-fg hover:underline' title={`Open ${a.name}'s page on ${source.name}`}>{a.name}</a>
                    : a.name}
                </span>
              ))}
            </div>
          )}
          {details && (
            <div className='flex items-center gap-2'>
              <div className={JOINED_GROUP_CLASS}>
                <button type='button' className={button} title={inProject ? `Add to the project again at ${variantLabel(variant)}` : 'Add to the project'}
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
              <div className={cn('text-ui-xs', licenseRestricts(details.license) ? 'text-warning' : 'text-dim')}>
                {licenseLimits(details.license).join(' ')}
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
