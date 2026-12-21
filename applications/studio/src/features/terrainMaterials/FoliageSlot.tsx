import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { TextureManager, isDerivedTextureId, isVideoTextureId } from 'cleo'
import type { TerrainFoliageRule } from 'cleo'
import { Button, TextInput, cn, ICON_CATEGORY_TEXT } from '@cleo/app-kit/ui'
import { placeAnchored } from '@cleo/app-kit/ui/anchoredPosition'
import { useCleoEngine } from '../EngineContext'
import { useEventBus } from '../EventBusContext'
import { ImportIcon } from '../topbarIcons'
import { ShapeIcon, SpriteIcon } from '../nodeInspector/sectionIcons'
import { AssetDropLockContext } from '../../utils/useAssetDrop'
import { awaitTextureImage, textureImage } from '../../utils/textureReady'
import { importAtlasImage } from '../tileset/importAtlas'
import { renderModelAssetThumbnail } from '../../utils/modelThumbnails'
import type { ModelAsset } from '../../utils/models'

// A foliage plant's slot in the landscape material editor: what the plant is drawn with — a model or a grass card's
// texture — shown as a thumbnail, picked from a searchable list of both, or dropped on from the Assets explorer or
// the OS. With no rule it is the "add a plant" slot after the cards. It reports what was chosen; TerrainFoliageRules
// decides whether that adds a plant or swaps one's source (utils/foliageRules.ts).

/** What a slot was given. A file is a model to import (.glb, .gltf with its files, .obj); an image arrives as a texture. */
export type FoliagePick =
  | { kind: 'model'; id: string }
  | { kind: 'texture'; id: string }
  | { kind: 'file'; files: File[] }

const MODEL_FILE = /\.(glb|gltf|obj)$/i

/**
 * Textures a grass card can be: not the engine's placeholder, an editor or debug internal, a derived channel pack, a
 * baked impostor (an atlas of views, not a picture of a plant), or a playing video's picture.
 */
const cardTextureIds = (): string[] =>
  Array.from(TextureManager.Instance.textures.keys()).filter(id => !(id === 'Null' || id.includes('__editor__')
    || id.includes('__debug__') || id.includes('__impostor') || isDerivedTextureId(id) || isVideoTextureId(id)))

/** The DataTransfer types a slot takes: a model or texture from Assets, or files. */
const accepts = (e: React.DragEvent): boolean => {
  const types = Array.from(e.dataTransfer.types || [])
  return types.includes('Files') || types.includes('text/cleo-model') || types.includes('text/cleo-asset')
}

/** A texture's thumbnail, following it while it decodes and when the library changes. */
function useTextureThumb(id: string | undefined): string | undefined {
  const eventEmitter = useEventBus()
  const [src, setSrc] = useState<string | undefined>(() => (id ? textureImage(id)?.src : undefined))
  useEffect(() => {
    let cancelled = false
    const resolve = () => {
      if (!id) { setSrc(undefined); return }
      setSrc(textureImage(id)?.src)
      if (TextureManager.Instance.getTexture(id)) void awaitTextureImage(id).then(img => { if (!cancelled && img) setSrc(img.src) })
    }
    resolve()
    eventEmitter.on('TEXTURES_CHANGED', resolve)
    return () => { cancelled = true; eventEmitter.off('TEXTURES_CHANGED', resolve) }
  }, [eventEmitter, id])
  return src
}

// A model asset's thumbnail is rendered the first time the model is opened, so most plants' models have none yet. A
// card renders one for this session only — never written to the asset, so opening a landscape material saves nothing
// — one at a time (each is a full GL frame), and keyed by the asset object, which an edit replaces.
const sessionThumbs = new WeakMap<ModelAsset, Promise<string>>()
let renderQueue: Promise<unknown> = Promise.resolve()

function sessionThumbOf(engine: Parameters<typeof renderModelAssetThumbnail>[0], asset: ModelAsset): Promise<string> {
  let thumb = sessionThumbs.get(asset)
  if (!thumb) {
    thumb = renderQueue.then(() => renderModelAssetThumbnail(engine, asset)).catch(() => '')
    renderQueue = thumb
    sessionThumbs.set(asset, thumb)
  }
  return thumb
}

/** A model asset's picture: its own thumbnail, or one rendered for this session. */
export function useModelThumb(asset: ModelAsset | undefined): string | undefined {
  const { instance } = useCleoEngine()
  const [src, setSrc] = useState<string | undefined>(asset?.thumbnail || undefined)
  useEffect(() => {
    if (!asset) { setSrc(undefined); return }
    if (asset.thumbnail) { setSrc(asset.thumbnail); return }
    setSrc(undefined)
    if (!instance) return
    let live = true
    void sessionThumbOf(instance, asset).then(s => { if (live && s) setSrc(s) })
    return () => { live = false }
  }, [asset, instance])
  return src
}

/** What a rule is drawn with, as a picture: its model asset's thumbnail or its card's texture. */
export function FoliageThumb({ rule, className }: { rule: TerrainFoliageRule; className?: string }) {
  const { models } = useCleoEngine()
  const modelId = rule.kind === 'mesh' ? (rule.modelId ?? rule.meshId) : undefined
  const modelThumb = useModelThumb(modelId ? models.find(m => m.id === modelId) : undefined)
  const textureThumb = useTextureThumb(rule.kind === 'billboard' ? (rule.textureId ?? undefined) : undefined)
  const src = modelThumb || textureThumb
  return (
    <span className={cn('rounded bg-surface-raised overflow-hidden grid place-items-center shrink-0', className)}>
      {src
        ? <img src={src} alt='' className={cn('w-full h-full object-contain pointer-events-none', rule.kind === 'billboard' && 'cleo-texture-checker')} />
        : <span className={cn('inline-flex w-1/2 h-1/2 [&>svg]:w-full [&>svg]:h-full', ICON_CATEGORY_TEXT.geometry)}>{rule.kind === 'billboard' ? <SpriteIcon /> : <ShapeIcon />}</span>}
    </span>
  )
}

export interface FoliageSlotProps {
  /** The plant this slot shows; absent for the slot that adds one. */
  rule?: TerrainFoliageRule
  /** A model, texture or file was picked or dropped. */
  onPick: (pick: FoliagePick) => void
  /** Shown while an import is in flight. */
  busy?: boolean
}

export default function FoliageSlot({ rule, onPick, busy = false }: FoliageSlotProps) {
  const { models, textures } = useCleoEngine()
  const eventEmitter = useEventBus()
  const locked = useContext(AssetDropLockContext)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [dragOver, setDragOver] = useState(false)
  const [importing, setImporting] = useState(false)
  const [textureIds, setTextureIds] = useState<string[]>(cardTextureIds)
  const tileRef = useRef<HTMLDivElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const working = busy || importing

  useEffect(() => {
    const refresh = () => setTextureIds(cardTextureIds())
    eventEmitter.on('TEXTURES_CHANGED', refresh)
    return () => { eventEmitter.off('TEXTURES_CHANGED', refresh) }
  }, [eventEmitter])

  // Models a plant can be: everything but a generated LOD level, which has no chain or cull distance of its own
  // (the model it came from reaches the same geometry through its LODs).
  const modelChoices = useMemo(() => models.filter(m => !m.lodSource)
    .map(m => ({ id: m.id, name: m.name, thumb: m.thumbnail }))
    .sort((a, b) => a.name.localeCompare(b.name)), [models])
  // Textures by NAME (an id is often a file name with a suffix); one with no library record shows its id.
  const textureChoices = useMemo(() => {
    const names = new Map(textures.map(t => [t.id, t.name]))
    return textureIds.map(id => ({ id, name: names.get(id) || id })).sort((a, b) => a.name.localeCompare(b.name))
  }, [textures, textureIds])

  const q = query.trim().toLowerCase()
  const shownModels = modelChoices.filter(m => m.name.toLowerCase().includes(q))
  const shownTextures = textureChoices.filter(t => t.name.toLowerCase().includes(q))
  const currentModel = rule?.kind === 'mesh' ? (rule.modelId ?? rule.meshId) : undefined
  const currentTexture = rule?.kind === 'billboard' ? rule.textureId : undefined

  // Portalled to <body> and placed against the tile: inside the inspector a panel is clipped by the card's
  // Collapsable and the scroller, whatever its z-index.
  const place = useCallback(() => {
    const tile = tileRef.current, panel = panelRef.current
    if (!tile || !panel) return
    setPos(placeAnchored(tile.getBoundingClientRect(), panel.getBoundingClientRect()))
  }, [])
  useLayoutEffect(() => {
    if (!open) { setPos(null); return }
    place()
  }, [open, place])
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (tileRef.current?.contains(target) || panelRef.current?.contains(target)) return
      setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [open, place])

  const pick = (p: FoliagePick) => {
    setOpen(false)
    if (p.kind === 'model' && p.id === currentModel) return
    if (p.kind === 'texture' && p.id === currentTexture) return
    onPick(p)
  }

  /** Model files become a model to import; otherwise the first image becomes a texture (registered, kept on reload). */
  const takeFiles = async (files: File[]) => {
    if (files.length === 0) return
    if (files.some(f => MODEL_FILE.test(f.name))) { pick({ kind: 'file', files }); return }
    const image = files.find(f => f.type.startsWith('image/') || !f.type)
    if (!image) return
    setImporting(true)
    try {
      const imported = await importAtlasImage(image, event => eventEmitter.emit(event as any), { pixelArt: false })
      if (imported) pick({ kind: 'texture', id: imported.textureId })
    } finally {
      setImporting(false)
    }
  }

  const onDragOver = (e: React.DragEvent) => {
    if (locked || !accepts(e)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    setDragOver(true)
  }
  const onDrop = (e: React.DragEvent) => {
    if (locked || !accepts(e)) return
    e.preventDefault()
    e.stopPropagation()
    setDragOver(false)
    const files = Array.from(e.dataTransfer.files ?? [])
    if (files.length) { void takeFiles(files); return }
    const model = e.dataTransfer.getData('text/cleo-model')
    if (model) { if (models.some(m => m.id === model)) pick({ kind: 'model', id: model }); return }
    let texture: string | null = null
    try {
      const parsed = JSON.parse(e.dataTransfer.getData('text/cleo-asset') || 'null')
      if (parsed?.type === 'texture' && typeof parsed.id === 'string') texture = parsed.id
    } catch { /* fall through to the plain-text id */ }
    texture ??= e.dataTransfer.getData('text/plain') || null
    if (texture && TextureManager.Instance.getTexture(texture)) pick({ kind: 'texture', id: texture })
  }

  const only = shownModels.length + shownTextures.length === 1
    ? (shownModels[0] ? { kind: 'model' as const, id: shownModels[0].id } : { kind: 'texture' as const, id: shownTextures[0].id })
    : null

  const row = (key: string, name: string, thumb: React.ReactNode, current: boolean, onClick: () => void) => (
    <button key={key} className={cn('w-full flex items-center gap-2 px-2 py-1 hover:bg-control text-left text-ui', current && 'bg-control')}
      onClick={onClick} title={name}>
      <span className='w-7 h-7 rounded bg-surface-raised overflow-hidden grid place-items-center shrink-0'>{thumb}</span>
      <span className='truncate flex-1'>{name}</span>
      {current && <span className='text-primary'>✓</span>}
    </button>
  )
  const fallbackIcon = (icon: React.ReactNode) => <span className={cn('inline-flex w-4 h-4 [&>svg]:w-full [&>svg]:h-full', ICON_CATEGORY_TEXT.geometry)}>{icon}</span>

  const dropHandlers = { onDragOver, onDragLeave: () => setDragOver(false), onDrop }
  const toggle = () => { setQuery(''); setOpen(v => !v) }

  return (
    <>
      {rule
        ? (
          <div ref={tileRef} {...dropHandlers}
            className={cn('relative group h-16 w-16 shrink-0 rounded cursor-pointer', dragOver && 'ring-2 ring-primary')}
            onClick={toggle} role='button' tabIndex={0} aria-haspopup='listbox' aria-expanded={open}
            onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle() } }}
            title='Change what this plant is drawn with: pick a model or texture, or drop one here'>
            <FoliageThumb rule={rule} className='h-full w-full border border-border' />
            <span className={cn('absolute inset-x-0 bottom-0 rounded-b bg-scrim/70 text-ui-xs text-center py-0.5 transition-opacity',
              open || dragOver || working ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100')}>
              {working ? 'Importing…' : dragOver ? 'Release' : 'Change'}
            </span>
          </div>
        )
        : (
          <div ref={tileRef} {...dropHandlers}
            className={cn('w-full h-14 rounded border border-dashed grid place-items-center text-ui text-muted text-center px-2 cursor-pointer',
              'hover:text-fg hover:border-fg/40 transition-colors', dragOver ? 'border-primary text-fg' : 'border-border')}
            onClick={toggle} role='button' tabIndex={0} aria-haspopup='listbox' aria-expanded={open}
            onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle() } }}>
            {working ? 'Importing…' : dragOver ? 'Release to add this plant' : '+ Add a plant: drop a model or texture, or click to pick'}
          </div>
        )}

      <input ref={fileRef} className='hidden' type='file' multiple accept='.glb,.gltf,.bin,.obj,image/*'
        onChange={e => {
          const files = Array.from(e.target.files ?? [])
          // Reset first: picking the same file again fires no change event otherwise.
          e.target.value = ''
          setOpen(false)
          void takeFiles(files)
        }} />

      {open && createPortal(
        <div ref={panelRef}
          style={{ position: 'fixed', top: pos?.top ?? 0, left: pos?.left ?? 0, visibility: pos ? 'visible' : 'hidden' }}
          className='z-[1000] w-72 rounded-md border border-border bg-surface-raised shadow-lg p-2 flex flex-col gap-2'>
          <TextInput placeholder='Search models and textures...' value={query} onChange={setQuery} autoFocus
            onKeyDown={e => { if (e.key === 'Enter' && only) pick(only) }} />
          <div className='max-h-72 overflow-auto rounded border border-border bg-surface'>
            <div className='px-2 pt-1.5 pb-0.5 text-ui-xs uppercase tracking-wide text-dim'>Models</div>
            {shownModels.map(m => row(`m:${m.id}`, m.name,
              m.thumb ? <img src={m.thumb} alt='' className='w-full h-full object-contain' /> : fallbackIcon(<ShapeIcon />),
              m.id === currentModel, () => pick({ kind: 'model', id: m.id })))}
            {shownModels.length === 0 && <div className='px-2 py-1 text-ui-sm text-muted'>{modelChoices.length ? 'No matches' : 'No models yet'}</div>}
            <div className='px-2 pt-2 pb-0.5 text-ui-xs uppercase tracking-wide text-dim'>Textures (grass cards)</div>
            {shownTextures.map(t => {
              const thumb = textureImage(t.id)?.src
              return row(`t:${t.id}`, t.name,
                thumb ? <img src={thumb} alt='' className='w-full h-full object-contain cleo-texture-checker' /> : fallbackIcon(<SpriteIcon />),
                t.id === currentTexture, () => pick({ kind: 'texture', id: t.id }))
            })}
            {shownTextures.length === 0 && <div className='px-2 py-1 text-ui-sm text-muted'>{textureChoices.length ? 'No matches' : 'No textures yet'}</div>}
          </div>
          <Button className='w-full inline-flex items-center justify-center gap-1.5' disabled={working}
            title='Import a model (.glb, .gltf with its files, .obj) or an image file' onClick={() => fileRef.current?.click()}>
            <span className='inline-flex w-4 h-4'><ImportIcon /></span> Import file…
          </Button>
        </div>,
        document.body,
      )}
    </>
  )
}
