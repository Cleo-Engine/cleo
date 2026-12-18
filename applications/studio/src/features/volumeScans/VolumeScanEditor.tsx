import { useEffect, useMemo, useState } from 'react'
import { Raycaster, VOLUME_SCAN_PRESETS, VOLUME_TRANSFER_PRESETS, applyPreset, defaultTransfer, type VolumeScanNode, type VolumeScanPreset } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { Button, ColorInput, DocScope, EyeIcon, GradientInput, Hint, PresetMenu, SectionTitle, Select, Toggle, cn, colorToHex, labelClass, ICON_CATEGORY_TEXT } from '@cleo/app-kit/ui'
import { viewRectOf } from '@cleo/app-kit/engine/viewRect'
import { useCleoEngine } from '../EngineContext'
import { useAssetLibrary } from '../AssetLibraryContext'
import { VolumeScanIcon } from '../sceneInspector/nodeIcons'
import DeclaredSections from '../properties/DeclaredSections'
import { formatBytes, formatCount, type ScanAsset } from '../../utils/scanAssets'
import { cropIsDefault, fitCropToScan } from '../../utils/scanNodes'

// The Volume Scan card (docs/studio/volume-scans.md): the scan it shows (or, animated, the scans it shows in turn) and
// how much of it has loaded, its presets, a
// window picker, the transfer function over the scan's histogram, its labels (each shown or hidden, in its colour),
// what the scan holds under the pointer, then the declared rows (look, surface, labels, slices, clip box).

/** Windows radiologists read CTs by (centre, width in Hounsfield units). */
const CT_WINDOWS: { name: string; centre: number; width: number }[] = [
  { name: 'Brain', centre: 40, width: 80 }, { name: 'Subdural', centre: 75, width: 215 }, { name: 'Soft tissue', centre: 40, width: 400 },
  { name: 'Liver', centre: 60, width: 160 }, { name: 'Mediastinum', centre: 50, width: 350 }, { name: 'Lung', centre: -600, width: 1500 },
  { name: 'Bone', centre: 400, width: 1800 }, { name: 'Angio', centre: 300, width: 600 },
]

/** The scan's histogram as a small bar picture, the window shaded over it. */
function Histogram({ histogram, low, high, min, max }: { histogram: number[]; low: number; high: number; min: number; max: number }) {
  const peak = Math.max(1, ...histogram.map(h => Math.log1p(h)))
  const span = Math.max(1e-6, max - min)
  const x = (v: number) => Math.min(100, Math.max(0, ((v - min) / span) * 100))
  return (
    <svg viewBox='0 0 100 24' preserveAspectRatio='none' className='w-full h-6 rounded bg-surface-sunken'>
      <rect x={x(low)} y={0} width={Math.max(0.3, x(high) - x(low))} height={24} className='fill-accent/20' />
      {histogram.map((h, i) => {
        const height = (Math.log1p(h) / peak) * 22
        return <rect key={i} x={(i / histogram.length) * 100} y={24 - height} width={100 / histogram.length} height={height} className='fill-muted' />
      })}
    </svg>
  )
}

export function VolumeScanEditor({ node }: { node: VolumeScanNode }) {
  const { eventEmitter, instance } = useCleoEngine()
  const library = useAssetLibrary() as unknown as { volumeScanAssets: ScanAsset[] }
  const [, bump] = useState(0)
  const [probe, setProbe] = useState<string | null>(null)
  const changed = () => { eventEmitter.emit('SCENE_CHANGED', { kind: 'component', node }); bump(x => x + 1) }
  const assets = library.volumeScanAssets ?? []
  const asset = assets.find(a => a.id === node.volumeId)
  const stream = node.stream
  const header = stream.header
  const loading = stream.status === 'loading' || (stream.status === 'ready' && !stream.complete)
  useEffect(() => {
    if (!loading) return
    const t = setInterval(() => bump(x => x + 1), 400)
    return () => clearInterval(t)
  }, [loading])

  // What the scan holds under the pointer, while this card is open.
  useEffect(() => {
    if (!instance) return
    let frame = 0
    const onMove = (event: PointerEvent) => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        const target = event.target as HTMLElement | null
        const camera = instance.scene?.activeCamera?.camera
        const rect = viewRectOf(instance, null)
        if (target?.tagName !== 'CANVAS' || !camera || !rect) { setProbe(null); return }
        const x = event.clientX - rect.left, y = event.clientY - rect.top
        if (x < 0 || y < 0 || x > rect.width || y > rect.height) { setProbe(null); return }
        const ray = Raycaster.screenToRay(x, y, rect.width, rect.height, camera)
        const sample = node.pickSample(ray.origin, ray.direction, 1e6)?.sample
        if (!sample) { setProbe(null); return }
        const value = Math.abs(sample.value) >= 100 ? sample.value.toFixed(0) : sample.value.toFixed(1)
        setProbe(`${value}${sample.unit ? ` ${sample.unit}` : ''}${sample.labelName ? ` · ${sample.labelName}` : ''}`)
      })
    }
    document.addEventListener('pointermove', onMove)
    return () => { document.removeEventListener('pointermove', onMove); if (frame) cancelAnimationFrame(frame) }
  }, [instance, node])

  const current = node.resolvedWindow()
  const windows = useMemo(() => {
    const own = (header?.windows ?? []).map(w => ({ ...w, name: `${w.name} (the scan's)` }))
    return header?.unit === 'HU' ? [...own, ...CT_WINDOWS] : own
  }, [header])
  const labels = node.labelViews()
  const pickPreset = (preset: VolumeScanPreset) => {
    applyPreset(node, VOLUME_SCAN_PRESETS, preset)
    // The gradient is a fresh copy: the node's edits never reach the preset table's.
    node.transfer = JSON.parse(JSON.stringify(node.transfer))
    changed()
  }
  const setLabel = (value: number, look: { shown?: boolean; colour?: [number, number, number] }) => {
    const key = String(value)
    node.labelLooks = { ...node.labelLooks, [key]: { ...node.labelLooks[key], ...look } }
    changed()
  }
  const setAllLabels = (shown: boolean) => {
    const looks = { ...node.labelLooks }
    for (const l of labels) looks[String(l.value)] = { ...looks[String(l.value)], shown }
    node.labelLooks = looks
    changed()
  }

  return (
    <DocScope page='studio/volume-scans'>
      <Collapsable title='Volume Scan' icon={<VolumeScanIcon />} iconClassName={ICON_CATEGORY_TEXT.geometry} persistKey='node.volumeScan' defaultOpen
        right={<PresetMenu presets={VOLUME_SCAN_PRESETS} onApply={pickPreset} title='Volume presets: a look for the scan (never which scan, its clip box, slices or labels)' />}>
        <div className='w-full p-2'>
          <div className='flex items-center gap-2 mb-2'>
            <span className={cn(labelClass, 'w-[96px] shrink-0')}>Asset</span>
            <Select value={node.volumeId} className='flex-1 min-w-0'
              onChange={e => { node.volumeId = e.target.value; changed() }}>
              <option value=''>None</option>
              {assets.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
            </Select>
          </div>
          <div className='flex items-center gap-2 mb-2'>
            <span className={cn(labelClass, 'w-[96px] shrink-0')}>Animate</span>
            <Toggle checked={node.animate} title='Show a sequence of scans in turn, as the application runs'
              onChange={v => {
                node.animate = v
                // Started from the scan it shows.
                if (v && node.volumeSequence.length === 0 && node.volumeId) node.volumeSequence = [node.volumeId]
                changed()
              }} />
          </div>
          {node.animate && <SequenceList node={node} assets={assets} onChange={changed} />}
          {!node.volumeId && !node.animate && <Hint className='mb-2'>Pick the scan it shows, or drop one from the Assets panel.</Hint>}
          {node.volumeId && !asset && <Hint className='mb-2'>Its asset is not in the project any more.</Hint>}
          {stream.status === 'error' && <Hint className='mb-2'>{stream.message}</Hint>}
          {asset && header && (
            <p className='text-ui-sm text-muted mb-2 tabular-nums'>
              {header.dims.join(' × ')} voxels ({formatCount(asset.summary.count)}), {header.spacing.map(s => s.toFixed(2)).join(' × ')} mm
              {header.modality ? `, ${header.modality}` : ''}{header.labels.length ? `, ${header.labels.length} labels` : ''}, {formatBytes(asset.bytes)}.
              {loading ? ` Loading ${Math.round(stream.progress * 100)} %.` : ''}
            </p>
          )}
          <p className='text-ui-sm mb-2 tabular-nums'>
            <span className='text-muted'>Under the pointer: </span>{probe ?? <span className='text-dim'>nothing</span>}
          </p>

          {header && (
            <div className='mb-2'>
              <div className='flex items-center gap-2 mb-1'>
                <span className={cn(labelClass, 'w-[96px] shrink-0')}>Window</span>
                <Select value='' className='flex-1 min-w-0' onChange={e => {
                  const w = e.target.value === 'scan' ? null : windows[Number(e.target.value)]
                  if (w) { node.windowFromAsset = false; node.windowCentre = w.centre; node.windowWidth = w.width } else node.windowFromAsset = true
                  changed()
                }}>
                  <option value='' disabled>{`${current.centre.toFixed(0)} / ${current.width.toFixed(0)}${header.unit ? ` ${header.unit}` : ''}`}</option>
                  <option value='scan'>The scan's own</option>
                  {windows.map((w, i) => <option key={`${w.name}${i}`} value={i}>{`${w.name}: ${w.centre} / ${w.width}`}</option>)}
                </Select>
              </div>
              <Histogram histogram={header.histogram} low={current.centre - current.width / 2} high={current.centre + current.width / 2}
                min={header.valueMin} max={header.valueMax} />
            </div>
          )}

          {node.mode === 'tissue' && (
            <div className='mb-2'>
              <SectionTitle title='Transfer function' className='mb-1' />
              <GradientInput value={node.transfer} onChange={g => { node.transfer = g; changed() }} presets={VOLUME_TRANSFER_PRESETS}
                title="Colour and opacity (per millimetre) from the window's low end (left) to its high end (right)" />
              <div className='mt-1 flex justify-end'>
                <Button size='sm' variant='ghost' onClick={() => { node.transfer = defaultTransfer(); changed() }}>Default</Button>
              </div>
            </div>
          )}

          {labels.length > 0 && node.labelsShown && (
            <div className='mb-2'>
              <div className='flex items-center justify-between mb-1'>
                <SectionTitle title='Labels' />
                <span className='flex gap-1'>
                  <Button size='sm' variant='ghost' onClick={() => setAllLabels(true)}>Show all</Button>
                  <Button size='sm' variant='ghost' onClick={() => setAllLabels(false)}>Hide all</Button>
                </span>
              </div>
              <div className='max-h-[220px] overflow-y-auto'>
                {labels.map(l => (
                  <div key={l.value} className='flex items-center gap-2 text-ui-sm py-0.5'>
                    <ColorInput color={colorToHex(l.colour)} onChange={colour => setLabel(l.value, { colour })} className='h-5 w-6 shrink-0' />
                    <span className={cn('flex-1 truncate', !l.shown && 'text-dim line-through')} title={l.name}>{l.name}</span>
                    <button type='button' title={l.shown ? `Hide ${l.name}` : `Show ${l.name}`}
                      className={cn('h-6 w-6 flex items-center justify-center rounded', l.shown ? 'text-accent-fg bg-accent/20' : 'text-dim hover:text-fg')}
                      onClick={() => setLabel(l.value, { shown: !l.shown })}>
                      <EyeIcon />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <DeclaredSections node={node} onChange={() => {
            // Clipping switched on for the first time: the box starts round the whole scan, to be dragged in from there.
            if (node.cropEnabled && cropIsDefault(node) && fitCropToScan(node)) changed()
            bump(x => x + 1)
          }} />
          {node.cropEnabled && (
            <div className='mt-1 flex justify-end'>
              <Button size='sm' variant='ghost' title='Set the clip box round the whole scan'
                onClick={() => { if (fitCropToScan(node)) changed() }}>Fit to the scan</Button>
            </div>
          )}
        </div>
      </Collapsable>
    </DocScope>
  )
}

/**
 * The scans an animated Volume Scan shows in turn, in order: each one picked from the project's scans, moved or taken
 * out. Shown for 1 / Scans a second of scene time each, the one showing held until the next is read.
 */
function SequenceList({ node, assets, onChange }: { node: VolumeScanNode; assets: ScanAsset[]; onChange: () => void }) {
  const ids = node.volumeSequence
  const set = (next: string[]) => { node.volumeSequence = next; onChange() }
  const move = (i: number, by: number) => {
    const next = ids.slice()
    const [id] = next.splice(i, 1)
    next.splice(Math.max(0, Math.min(next.length, i + by)), 0, id)
    set(next)
  }
  return (
    <div className='mb-2'>
      <SectionTitle title='Scans, in order' className='mb-1' />
      {ids.map((id, i) => (
        <div key={i} className='flex items-center gap-1 mb-1'>
          <span className='w-5 text-ui-sm text-muted tabular-nums text-right'>{i + 1}</span>
          <Select value={id} className='flex-1 min-w-0' onChange={e => set(ids.map((x, k) => (k === i ? e.target.value : x)))}>
            {!assets.some(a => a.id === id) && <option value={id}>Missing scan</option>}
            {assets.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
          </Select>
          <Button size='sm' variant='ghost' title='Earlier' disabled={i === 0} onClick={() => move(i, -1)}>↑</Button>
          <Button size='sm' variant='ghost' title='Later' disabled={i === ids.length - 1} onClick={() => move(i, 1)}>↓</Button>
          <Button size='sm' variant='ghost' title='Take it out of the sequence' onClick={() => set(ids.filter((_, k) => k !== i))}>×</Button>
        </div>
      ))}
      <div className='flex gap-1'>
        <Button size='sm' variant='ghost' disabled={assets.length === 0}
          onClick={() => set([...ids, assets.find(a => !ids.includes(a.id))?.id ?? assets[0].id])}>Add a scan</Button>
        <Button size='sm' variant='ghost' disabled={assets.length === 0} title='Every scan of the project, by name'
          onClick={() => set(assets.slice().sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })).map(a => a.id))}>All, by name</Button>
      </div>
      {ids.length < 2 && <Hint className='mt-1'>Add the scans it shows in turn: with one, it shows that one.</Hint>}
    </div>
  )
}
