import { useEffect, useState } from 'react'
import type { SplatNode } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { Button, DocScope, Hint, Select, cn, labelClass, ICON_CATEGORY_TEXT } from '@cleo/app-kit/ui'
import { useCleoEngine } from '../EngineContext'
import { useAssetLibrary } from '../AssetLibraryContext'
import { SplatsIcon } from '../sceneInspector/nodeIcons'
import DeclaredSections from '../properties/DeclaredSections'
import { formatBytes, formatCount, type ScanAsset } from '../../utils/scanAssets'
import { cropIsDefault, fitCropToScan } from '../../utils/scanNodes'
import { ContentRows } from '../remoteContent/ContentRows'

// The Gaussian Splats card (docs/studio/splats.md): the asset its capture comes from (or what a Data Binding shows
// instead while the application runs), how much of it the view draws and how much is read, then its look, detail and crop rows.

export function SplatEditor({ node }: { node: SplatNode }) {
  const { eventEmitter } = useCleoEngine()
  const library = useAssetLibrary() as unknown as { splatAssets: ScanAsset[] }
  const [, bump] = useState(0)
  const changed = () => { eventEmitter.emit('SCENE_CHANGED', { kind: 'component', node }); bump(x => x + 1) }
  const assets = library.splatAssets ?? []
  const asset = assets.find(a => a.id === node.splatsId)
  // Showing its own asset (not what a Data Binding under it asks for while the application runs).
  const byAsset = node.boundAssetState === null
  const stream = node.stream
  const loading = stream.status === 'loading' || stream.pending > 0 || node.pendingNodes > 0
  // The counts move while the view's detail levels arrive.
  useEffect(() => {
    if (!loading) return
    const t = setInterval(() => bump(x => x + 1), 500)
    return () => clearInterval(t)
  }, [loading])

  return (
    <DocScope page='studio/splats'>
      <Collapsable title='Gaussian Splats' icon={<SplatsIcon />} iconClassName={ICON_CATEGORY_TEXT.geometry} persistKey='node.splats' defaultOpen>
        <div className='w-full p-2'>
          <ContentRows node={node}
            progress={{ load: node.contentLoad, status: stream.status, message: stream.message, pending: stream.pending > 0 || node.pendingNodes > 0 }}
            asset={
              <Select value={node.splatsId} className='w-full'
                onChange={e => { node.splatsId = e.target.value; changed() }}>
                <option value=''>None</option>
                {assets.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
              </Select>
            } />
          {byAsset && !node.splatsId && <Hint className='mb-2'>Pick the capture it shows, or drop one from the Assets panel.</Hint>}
          {byAsset && node.splatsId && !asset && <Hint className='mb-2'>Its asset is not in the project any more.</Hint>}
          {byAsset && asset && (
            <p className='text-ui-sm text-muted mb-2 tabular-nums'>
              {formatCount(asset.summary.count)} splats, harmonics to degree {asset.summary.shDegree ?? 0}, {formatBytes(asset.bytes)}.
              {' '}Drawing {formatCount(node.drawnSplats)}, {formatCount(node.loadedSplats)} read
              {node.pendingNodes > 0 ? `, ${node.pendingNodes} levels to read` : ''}.
            </p>
          )}
          {!byAsset && stream.header && (
            <p className='text-ui-sm text-muted mb-2 tabular-nums'>
              {formatCount(stream.header.count)} splats, harmonics to degree {stream.header.shDegree}.
              {' '}Drawing {formatCount(node.drawnSplats)}, {formatCount(node.loadedSplats)} read
              {node.pendingNodes > 0 ? `, ${node.pendingNodes} levels to read` : ''}.
            </p>
          )}
          <DeclaredSections node={node} onChange={() => {
            // Crop switched on for the first time: the box starts round the whole capture, to be dragged in from there.
            if (node.cropEnabled && cropIsDefault(node) && fitCropToScan(node)) changed()
            bump(x => x + 1)
          }} />
          {node.cropEnabled && (
            <div className='mt-1 flex justify-end'>
              <Button size='sm' variant='ghost' title='Set the crop box round every splat of the capture'
                onClick={() => { if (fitCropToScan(node)) changed() }}>Fit to the capture</Button>
            </div>
          )}
        </div>
      </Collapsable>
    </DocScope>
  )
}
