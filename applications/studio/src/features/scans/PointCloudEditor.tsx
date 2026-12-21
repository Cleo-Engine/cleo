import { useEffect, useState } from 'react'
import { className, defaultClassColor, defaultElevationGradient, defaultIntensityGradient, type Gradient, type PointCloudNode } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { Button, DocScope, GradientInput, Hint, SectionTitle, Select, cn, labelClass, ICON_CATEGORY_TEXT, EyeIcon } from '@cleo/app-kit/ui'
import { useCleoEngine } from '../EngineContext'
import { useAssetLibrary } from '../AssetLibraryContext'
import { PointCloudIcon } from '../sceneInspector/nodeIcons'
import DeclaredSections from '../properties/DeclaredSections'
import { formatBytes, formatCount, type ScanAsset } from '../../utils/scanAssets'
import { cropIsDefault, fitCropToScan } from '../../utils/scanNodes'
import { ContentRows } from '../remoteContent/ContentRows'

// The Point Cloud's card (docs/studio/point-clouds.md): the asset its points come from (or what a Data Binding shows
// instead while the application runs), what the asset holds, its look and detail
// rows, the colour mode's gradient, and the classes its points carry, each with its colour and an eye to hide it.

/** Redraws a few times a second while the cloud is still reading nodes, so the counts move. */
function useTicker(active: boolean): void {
  const [, tick] = useState(0)
  useEffect(() => {
    if (!active) return
    const t = setInterval(() => tick(x => x + 1), 500)
    return () => clearInterval(t)
  }, [active])
}

export function PointCloudEditor({ node }: { node: PointCloudNode }) {
  const { eventEmitter } = useCleoEngine()
  const library = useAssetLibrary() as unknown as { pointClouds: ScanAsset[] }
  const [, bump] = useState(0)
  const changed = () => { eventEmitter.emit('SCENE_CHANGED', { kind: 'component', node }); bump(x => x + 1) }
  const assets = library.pointClouds ?? []
  const asset = assets.find(a => a.id === node.pointCloudId)
  // Showing its own asset (not what a Data Binding under it asks for while the application runs).
  const byAsset = node.boundAssetState === null
  const stream = node.stream
  useTicker(stream.status === 'loading' || node.pendingNodes > 0)

  const classes = Object.entries(asset?.summary.classes ?? stream.header?.classes ?? {})
    .map(([code, n]) => [Number(code), n] as const).sort((a, b) => a[0] - b[0])
  const hidden = new Set(node.hiddenClasses)
  const gradientOf = node.colorMode === 'elevation' ? node.elevationGradient : node.intensityGradient
  const setGradient = (g: Gradient) => {
    if (node.colorMode === 'elevation') node.elevationGradient = g; else node.intensityGradient = g
    changed()
  }

  return (
    <DocScope page='studio/point-clouds'>
      <Collapsable title='Point Cloud' icon={<PointCloudIcon />} iconClassName={ICON_CATEGORY_TEXT.geometry} persistKey='node.pointCloud' defaultOpen>
        <div className='w-full p-2'>
          <ContentRows node={node}
            progress={{ load: node.contentLoad, status: stream.status, message: stream.message, pending: stream.pending > 0 || node.pendingNodes > 0 }}
            asset={
              <Select value={node.pointCloudId} className='w-full'
                onChange={e => { node.pointCloudId = e.target.value; changed() }}>
                <option value=''>None</option>
                {assets.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
              </Select>
            } />
          {byAsset && !node.pointCloudId && <Hint className='mb-2'>Pick the point cloud it shows, or drop one from the Assets panel.</Hint>}
          {byAsset && node.pointCloudId && !asset && <Hint className='mb-2'>Its asset is not in the project any more.</Hint>}
          {byAsset && asset && (
            <p className='text-ui-sm text-muted mb-2 tabular-nums'>
              {formatCount(asset.summary.count)} points in {formatCount(asset.summary.parts)} nodes, {formatBytes(asset.bytes)}.
              {' '}Drawing {formatCount(node.drawnPoints)}, {formatCount(node.loadedPoints)} read
              {node.pendingNodes > 0 ? `, ${node.pendingNodes} nodes to read` : ''}.
            </p>
          )}
          {!byAsset && stream.header && (
            <p className='text-ui-sm text-muted mb-2 tabular-nums'>
              {formatCount(stream.header.count)} points in {formatCount(stream.tree.length)} nodes.
              {' '}Drawing {formatCount(node.drawnPoints)}, {formatCount(node.loadedPoints)} read
              {node.pendingNodes > 0 ? `, ${node.pendingNodes} nodes to read` : ''}.
            </p>
          )}

          <DeclaredSections node={node} onChange={() => {
            // Crop switched on for the first time: the box starts round the whole cloud, to be dragged in from there.
            if (node.cropEnabled && cropIsDefault(node) && fitCropToScan(node)) changed()
            bump(x => x + 1)
          }} />
          {node.cropEnabled && (
            <div className='mt-1 flex justify-end'>
              <Button size='sm' variant='ghost' title='Set the crop box round every point of the cloud'
                onClick={() => { if (fitCropToScan(node)) changed() }}>Fit to the cloud</Button>
            </div>
          )}

          {(node.colorMode === 'elevation' || node.colorMode === 'intensity') && (
            <div className='mt-2'>
              <SectionTitle title='Gradient' className='mb-1' />
              <GradientInput value={gradientOf} onChange={setGradient}
                title={node.colorMode === 'elevation' ? 'The colour from low (left) to high (right)' : 'The colour from faint (left) to strong (right)'} />
              <div className='mt-1 flex justify-end'>
                <Button size='sm' variant='ghost' onClick={() => setGradient(node.colorMode === 'elevation' ? defaultElevationGradient() : defaultIntensityGradient())}>
                  Default
                </Button>
              </div>
            </div>
          )}

          {classes.length > 0 && (
            <div className='mt-2'>
              <SectionTitle title='Classes' className='mb-1' />
              {classes.map(([code, n]) => {
                const slot = Math.min(code, 31)
                const shown = !hidden.has(code)
                return (
                  <div key={code} className='flex items-center gap-2 text-ui-sm py-0.5'>
                    <input type='color' className='h-5 w-6 p-0 border border-border rounded bg-control cursor-pointer shrink-0'
                      value={node.classColors[slot] ?? defaultClassColor(slot)} title='Its colour, when coloured by class'
                      onChange={e => { const next = node.classColors.slice(); next[slot] = e.target.value; node.classColors = next; changed() }} />
                    <span className={cn('flex-1 truncate', !shown && 'text-dim line-through')}>{className(code)}</span>
                    <span className='text-muted tabular-nums'>{formatCount(n)}</span>
                    <button type='button' title={shown ? `Hide ${className(code)}` : `Show ${className(code)}`}
                      className={cn('h-6 w-6 flex items-center justify-center rounded', shown ? 'text-accent-fg bg-accent/20' : 'text-dim hover:text-fg')}
                      onClick={() => {
                        node.hiddenClasses = shown ? [...node.hiddenClasses, code] : node.hiddenClasses.filter(c => c !== code)
                        changed()
                      }}>
                      <EyeIcon />
                    </button>
                  </div>
                )
              })}
            </div>
          )}

          {asset?.summary.origin && (
            <p className={cn('text-ui-xs text-dim mt-2 tabular-nums')} title='What was subtracted from every point at import, once its up axis was Y and its units metres'>
              Origin in its source: {asset.summary.origin.map(v => Number(v.toFixed(3))).join(', ')} m{asset.summary.crs ? ` · ${asset.summary.crs.slice(0, 48)}` : ''}
            </p>
          )}
        </div>
      </Collapsable>
    </DocScope>
  )
}
