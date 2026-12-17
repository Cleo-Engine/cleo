import React, { useEffect, useState } from 'react'
import type { ContentAuth, ContentSourceFields, ContentSourceKind, UrlLoadState, UrlUp } from 'cleo'
import { Hint, PropertyRow, PropertyTable, Select, Toggle, controlClass, cn } from '@cleo/app-kit/ui'
import { formatBytes } from '../../utils/scanAssets'

// Where a node's content comes from (docs/studio/splats.md › The Gaussian Splats card, point-clouds.md, the models
// page): its asset in the project, or a file at a URL read while the application runs; how that request signs in;
// whether the content shows while it streams in or only once it is complete; and how the load is going.

/** A node whose content can come from an address. */
export interface ContentNode extends ContentSourceFields {
  contentReveal: { revealed: boolean }
}

/** What the card knows of the load: the address's download (null for an asset) and its stream. */
export interface ContentProgress {
  load: Pick<UrlLoadState, 'phase' | 'done' | 'total' | 'message'> | null
  /** What the building phase is called (a scan builds its detail levels; a model is read). */
  building?: string
  /** The stream's own state ('loading', 'ready', 'error', ...) and why it failed. */
  status: string
  message: string | null
  /** Whether it is still reading what its view needs. */
  pending: boolean
}

/** A URL field: typing edits a draft, committed on Enter or on leaving the field (not a load per keystroke). */
function UrlField({ value, onCommit }: { value: string; onCommit: (url: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft !== null && draft.trim() !== value) onCommit(draft.trim())
    setDraft(null)
  }
  return (
    <input type='url' spellCheck={false} placeholder='https://…' className={cn(controlClass, 'w-full')}
      value={draft ?? value}
      onChange={e => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={e => {
        if (e.key === 'Enter') { e.preventDefault(); commit() }
        else if (e.key === 'Escape') { e.preventDefault(); setDraft(null) }
        e.stopPropagation()
      }} />
  )
}

/** The load in words: opening, downloading so much of so much, building, or why it failed. */
export function describeLoad(node: ContentNode, p: ContentProgress): string | null {
  const building = p.building ?? 'Building its detail levels'
  const load = p.load
  if (node.contentSource === 'url' && !node.contentUrl.trim()) return null
  if (p.status === 'error' || p.status === 'missing' || load?.phase === 'failed') return null
  let text: string | null = null
  if (load?.phase === 'opening') text = 'Opening the file'
  else if (load?.phase === 'downloading') text = load.total > 0 ? `Downloading: ${formatBytes(load.done)} of ${formatBytes(load.total)}` : `Downloading: ${formatBytes(load.done)}`
  else if (load?.phase === 'building') text = `${building}: ${Math.round(load.done * 100)} %`
  if (!node.contentReveal.revealed && !node.showWhileStreaming && (p.pending || text)) {
    return `${text ? text + '. ' : ''}Shown once its content is complete.`
  }
  return text
}

/**
 * The Source, URL, Sign-in and Show while streaming rows; `asset` is the asset picker shown when the source is an asset.
 * `captures`: the node also reads capture files (a scan), so it offers how they are built.
 */
export function ContentSourceRows({ node, asset, progress, onChange, captures = false }: {
  node: ContentNode
  asset: React.ReactNode
  progress: ContentProgress
  onChange: () => void
  captures?: boolean
}) {
  const [, tick] = useState(0)
  const loading = progress.status === 'loading' || progress.pending || (progress.load !== null && progress.load.phase !== 'ready' && progress.load.phase !== 'failed')
  // The status line moves while the file opens, downloads or builds.
  useEffect(() => {
    if (!loading) return
    const t = setInterval(() => tick(x => x + 1), 400)
    return () => clearInterval(t)
  }, [loading])
  const set = (patch: Partial<ContentSourceFields>) => { Object.assign(node, patch); onChange() }
  const failure = progress.load?.phase === 'failed' ? progress.load.message
    : (progress.status === 'error' || progress.status === 'missing') ? progress.message : null
  const status = describeLoad(node, progress)

  return (
    <>
      <PropertyTable>
        <PropertyRow label='Source'>
          <Select value={node.contentSource} className='w-full'
            onChange={e => set({ contentSource: e.target.value as ContentSourceKind })}>
            <option value='asset'>Asset</option>
            <option value='url'>URL</option>
          </Select>
        </PropertyRow>
        {node.contentSource === 'asset' && <PropertyRow label='Asset'>{asset}</PropertyRow>}
        {node.contentSource === 'url' && (
          <>
            <PropertyRow label='URL'>
              <UrlField value={node.contentUrl} onCommit={url => set({ contentUrl: url })} />
            </PropertyRow>
            <PropertyRow label='Sign-in'>
              <Select value={node.contentAuth} className='w-full'
                onChange={e => set({ contentAuth: e.target.value as ContentAuth })}>
                <option value='none'>None</option>
                <option value='cookies'>The page's cookies</option>
              </Select>
            </PropertyRow>
            {captures && (
              <>
                <PropertyRow label='Up axis'>
                  <Select value={node.contentUp ?? 'auto'} className='w-full'
                    onChange={e => set({ contentUp: e.target.value as UrlUp })}>
                    <option value='auto'>The file's own</option>
                    <option value='y'>Y up</option>
                    <option value='z'>Z up</option>
                    <option value='-y'>Y down</option>
                  </Select>
                </PropertyRow>
                <PropertyRow label='Centre on the origin'>
                  <Toggle checked={node.contentCentre !== false} onChange={v => set({ contentCentre: v })} />
                </PropertyRow>
              </>
            )}
          </>
        )}
        <PropertyRow label='Show while streaming'>
          <Toggle checked={node.showWhileStreaming} onChange={v => set({ showWhileStreaming: v })} />
        </PropertyRow>
      </PropertyTable>
      {node.contentSource === 'url' && !node.contentUrl.trim() && (
        <Hint className='mt-1 mb-2'>{captures
          ? 'Type the address of a Cleo-built file (Export scan file in the Assets panel writes one), or of a capture file.'
          : 'Type the address of the file.'}</Hint>
      )}
      {failure && <Hint className='mt-1 mb-2'>{failure}</Hint>}
      {status && <p className='text-ui-sm text-muted mt-1 mb-2 tabular-nums'>{status}</p>}
    </>
  )
}
