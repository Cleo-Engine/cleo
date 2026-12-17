import React, { useEffect, useState } from 'react'
import type { BoundAssetState, UrlLoadState } from 'cleo'
import { Hint, PropertyRow, PropertyTable } from '@cleo/app-kit/ui'
import { formatBytes } from '../../utils/scanAssets'

// A scan node's content (docs/studio/splats.md › The Gaussian Splats card, point-clouds.md): its asset in the project,
// and, while the application runs, what a Data Binding under it shows instead (docs/studio/data.md) and how that load
// is going. Content read from an address is a binding's: the node has no URL of its own.

/** A node that shows its asset, or what a binding asks for. */
export interface ContentNode {
  contentReveal: { revealed: boolean }
  boundAssetState: BoundAssetState | null
}

/** What the card knows of the load: the address's download (null for an asset) and its stream. */
export interface ContentProgress {
  load: Pick<UrlLoadState, 'phase' | 'done' | 'total' | 'message'> | null
  /** The stream's own state ('loading', 'ready', 'error', ...) and why it failed. */
  status: string
  message: string | null
  /** Whether it is still reading what its view needs. */
  pending: boolean
}

/** The load in words: opening, downloading so much of so much, building, or nothing to say. */
export function describeLoad(node: ContentNode, p: ContentProgress): string | null {
  const load = p.load
  if (p.status === 'error' || p.status === 'missing' || load?.phase === 'failed') return null
  let text: string | null = null
  if (load?.phase === 'opening') text = 'Opening the file'
  else if (load?.phase === 'downloading') text = load.total > 0 ? `Downloading: ${formatBytes(load.done)} of ${formatBytes(load.total)}` : `Downloading: ${formatBytes(load.done)}`
  else if (load?.phase === 'building') text = `Building its detail levels: ${Math.round(load.done * 100)} %`
  if (!node.contentReveal.revealed && (p.pending || text)) return `${text ? text + '. ' : ''}Shown once its content is complete.`
  return text
}

/** The Asset row (`asset` is its picker), and what a binding shows in its place while the application runs. */
export function ContentRows({ node, asset, progress }: { node: ContentNode; asset: React.ReactNode; progress: ContentProgress }) {
  const [, tick] = useState(0)
  const bound = node.boundAssetState
  const loading = progress.status === 'loading' || progress.pending || bound?.phase === 'loading'
  // The status line moves while the file opens, downloads or builds.
  useEffect(() => {
    if (!loading) return
    const t = setInterval(() => tick(x => x + 1), 400)
    return () => clearInterval(t)
  }, [loading])
  const failure = bound?.phase === 'failed' ? bound.message
    : progress.load?.phase === 'failed' ? progress.load.message
    : (progress.status === 'error' || progress.status === 'missing') ? progress.message : null
  const status = describeLoad(node, progress)

  return (
    <>
      <PropertyTable>
        <PropertyRow label='Asset'>{asset}</PropertyRow>
      </PropertyTable>
      {bound && <p className='text-ui-sm text-muted mt-1 mb-2 break-all'>Its Data Binding shows {bound.asset}.</p>}
      {failure && <Hint className='mt-1 mb-2'>{failure}</Hint>}
      {status && <p className='text-ui-sm text-muted mt-1 mb-2 tabular-nums'>{status}</p>}
    </>
  )
}
