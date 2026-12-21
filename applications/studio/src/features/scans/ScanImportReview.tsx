import React, { useEffect, useState } from 'react'
import { className, partLayout } from 'cleo'
import {
  Button, DocScope, Modal, ModalFooter, ModalHeader, NumberInput, SectionTitle, SegmentedControl, Select, TextInput, Toggle,
  cn, hintClass,
} from '@cleo/app-kit/ui'
import { scanChecks } from '../../utils/scans/checks'
import type { ScanUnits, ScanUp } from '../../utils/scans/types'
import { formatBytes, formatCount } from '../../utils/scanAssets'
import { usePendingScanImport, viewOf, defaultScanChoice, type ScanImportChoice, type ScanView } from './scanImport'

// The import modal's review of a scan (a point cloud, a Gaussian splat capture): shown in the same window a model's
// review is (models/ModelImportModal.tsx), one file at a time. It checks the file before anything is built -- what it
// holds, a picture of it from above, the front and the side so a wrong up axis shows at once, its units, how much of
// it to keep -- and lists what the probe found worth a word.

const VIEWS: { value: ScanView; label: string }[] = [
  { value: 'top', label: 'Top' }, { value: 'front', label: 'Front' }, { value: 'side', label: 'Side' },
]
const UPS: { value: ScanUp; label: string }[] = [
  { value: 'z', label: 'Z up' }, { value: 'y', label: 'Y up' }, { value: '-y', label: 'Y down' },
]
const UNITS: { value: ScanUnits; label: string; metres: number }[] = [
  { value: 'm', label: 'Metres', metres: 1 }, { value: 'cm', label: 'Centimetres', metres: 0.01 },
  { value: 'mm', label: 'Millimetres', metres: 0.001 }, { value: 'ft', label: 'Feet', metres: 0.3048 },
  { value: 'usft', label: 'US survey feet', metres: 1200 / 3937 },
]
const FORMAT_LABEL: Record<string, string> = { ply: 'PLY', las: 'LAS', laz: 'LAZ', splat: 'SPLAT', spz: 'SPZ' }

/** The bytes a point (12) or a splat (its part layout's share) takes in the stored asset. */
function bytesPer(choice: ScanImportChoice, shDegree: number): number {
  return choice.kind === 'pointCloud' ? 12 : partLayout(1, shDegree).total
}

export default function ScanImportReview() {
  const pending = usePendingScanImport()
  const [index, setIndex] = useState(0)
  const [choices, setChoices] = useState<ScanImportChoice[]>([])
  const [choice, setChoice] = useState<ScanImportChoice | null>(null)
  const [keepForRest, setKeepForRest] = useState(false)
  const [view, setView] = useState<ScanView>('front')

  // A new request starts over at its first file.
  useEffect(() => {
    setIndex(0); setChoices([]); setKeepForRest(false); setView('front')
    setChoice(pending ? defaultScanChoice(pending.items[0]) : null)
  }, [pending])

  const item = pending?.items[index]
  if (!pending || !item || !choice) return null
  const probe = item.probe
  const rest = pending.items.length - index - 1
  const patch = (p: Partial<ScanImportChoice>) => setChoice(c => (c ? { ...c, ...p } : c))
  const cancel = () => pending.resolve(null)
  const accept = () => {
    const done = [...choices, choice]
    if (keepForRest && rest > 0) {
      // The rest the same way, each named after its own file, and as what it can be.
      for (const next of pending.items.slice(index + 1)) {
        const own = defaultScanChoice(next)
        const kind = choice.kind === 'splats' && next.probe.kind !== 'splats' && !next.probe.canBeSplats ? 'pointCloud' : choice.kind
        done.push({ ...choice, name: own.name, kind })
      }
      pending.resolve(done)
      return
    }
    if (rest > 0) {
      setChoices(done)
      setIndex(index + 1)
      setChoice(defaultScanChoice(pending.items[index + 1]))
      return
    }
    pending.resolve(done)
  }

  const splats = choice.kind === 'splats'
  const noun = splats ? 'splats' : 'points'
  const shown = viewOf(choice.up, view)
  const preview = item.previews[shown.raster]
  const unit = UNITS.find(u => u.value === choice.units) ?? UNITS[0]
  const extent = [0, 1, 2].map(a => (probe.bounds.max[a] - probe.bounds.min[a]) * unit.metres)
  const kept = !splats && choice.maxPoints ? Math.min(probe.count, choice.maxPoints) : probe.count
  const stored = kept * bytesPer(choice, probe.shDegree)
  const checks = scanChecks(probe, choice)
  const classes = Object.entries(probe.classes ?? {}).sort(([a], [b]) => Number(a) - Number(b))
  const title = splats ? 'Import Gaussian splats' : 'Import point cloud'
  const page = splats ? 'studio/splats' : 'studio/point-clouds'

  // Mounted at the Studio root, outside every panel's docs scope: it declares its own.
  return (
    <DocScope page={page} section='the-review-modal'>
      <Modal onClose={cancel} className='w-[460px]'>
        <ModalHeader title={title} doc={`${page}#the-review-modal`}
          aside={<span title={item.file.name}>{item.file.name}{pending.items.length > 1 ? ` (${index + 1} of ${pending.items.length})` : ''}</span>} />

        <div className='px-4 py-3 space-y-4 text-ui'>
          {/* What the file is, at a glance. */}
          <div className='flex flex-wrap gap-x-3 gap-y-1 text-muted tabular-nums'>
            <span>{FORMAT_LABEL[probe.format] ?? probe.format}</span>
            <span>{formatCount(probe.count)} {splats || probe.kind === 'splats' ? 'splats' : 'points'}</span>
            <span>{formatBytes(probe.fileBytes)}</span>
            {probe.kind === 'splats' && <span>Harmonics to degree {probe.shDegree}</span>}
            {probe.crs && <span className='truncate max-w-full' title={probe.crs}>{probe.crs.length > 40 ? `${probe.crs.slice(0, 40)}…` : probe.crs}</span>}
          </div>

          {/* The file from three sides: a wrong up axis shows as a sideways or upside-down front. */}
          <div>
            <div className='flex items-center justify-between mb-1'>
              <SectionTitle title='Preview' />
              <SegmentedControl<ScanView> size='sm' joined options={VIEWS} value={view} onChange={setView} />
            </div>
            <div className='h-[200px] rounded border border-control bg-surface-sunken flex items-center justify-center overflow-hidden'>
              {preview
                ? <img src={preview} alt='' className='max-h-full max-w-full [image-rendering:pixelated]' style={{ transform: shown.transform }} />
                : <span className='text-dim'>No preview</span>}
            </div>
          </div>

          {/* A PLY can be read either way: the splats, or their centres as a point cloud. */}
          {probe.canBeSplats && probe.canBePoints && (
            <div>
              <SectionTitle title='Import as' className='mb-1' />
              <SegmentedControl<ScanImportChoice['kind']> size='sm' grow className='flex w-full' itemClassName='whitespace-nowrap' value={choice.kind}
                options={[{ value: 'pointCloud', label: 'Point cloud' }, { value: 'splats', label: 'Gaussian splats' }]}
                onChange={kind => patch({ kind, minOpacity: kind === 'splats' ? 0.004 : 0 })} />
            </div>
          )}

          {!splats && (
            <div>
              <SectionTitle title='Contents' className='mb-1' />
              <div className='flex flex-wrap gap-1'>
                {(['color', 'intensity', 'classification'] as const).map(a => (
                  <span key={a} className={cn('px-1.5 py-0.5 rounded text-ui-sm border',
                    probe.attributes[a] ? 'border-control text-fg' : 'border-control/40 text-dim line-through')}>
                    {a === 'color' ? 'Colour' : a === 'intensity' ? 'Intensity' : 'Classification'}
                  </span>
                ))}
              </div>
              {probe.attributes.classification && classes.length > 0 && (
                <p className={cn(hintClass, 'mt-1')}>
                  {classes.slice(0, 8).map(([code, n]) => `${className(Number(code))} ${formatCount(n)}`).join(' · ')}
                  {classes.length > 8 ? ` · ${classes.length - 8} more` : ''}
                </p>
              )}
            </div>
          )}

          <div>
            <SectionTitle title='Orientation' className='mb-1' />
            <SegmentedControl<ScanUp> size='sm' grow className='flex w-full' itemClassName='whitespace-nowrap' options={UPS} value={choice.up} onChange={up => patch({ up })} />
          </div>

          <div>
            <SectionTitle title='Units' className='mb-1' />
            <div className='flex items-center gap-2'>
              <Select value={choice.units} onChange={e => patch({ units: e.target.value as ScanUnits })} className='w-[160px]'>
                {UNITS.map(u => <option key={u.value} value={u.value}>{u.label}</option>)}
              </Select>
              <span className='text-muted tabular-nums'>{extent.map(e => e.toFixed(e < 10 ? 2 : 0)).join(' × ')} m</span>
            </div>
          </div>

          <div>
            <SectionTitle title='Position' className='mb-1' />
            <Toggle label='Centre on the origin' checked={choice.centre} onChange={centre => patch({ centre })} />
            <p className={cn(hintClass, 'mt-1')}>
              {choice.centre
                ? 'Moves the middle of it to the origin. Where it was is kept on the asset, for placing it on a map later.'
                : 'Keeps the file\'s coordinates. Far from the origin, points lose precision.'}
            </p>
          </div>

          <div>
            {splats ? <SectionTitle title='Splats kept' className='mb-1' /> : <SectionTitle title='Points kept' className='mb-1' />}
            {splats ? (
              <div className='flex items-center gap-2'>
                <span className='text-muted'>Least opacity</span>
                <NumberInput min={0} max={1} step={0.01} value={choice.minOpacity} onChange={minOpacity => patch({ minOpacity })} className='w-[70px]' />
              </div>
            ) : (
              <div className='flex items-center gap-2'>
                <Toggle label='Every point' checked={choice.maxPoints === null}
                  onChange={all => patch({ maxPoints: all ? null : Math.min(probe.count, 20_000_000) })} />
                {choice.maxPoints !== null && (
                  <>
                    <NumberInput min={0.1} step={1} value={choice.maxPoints / 1e6}
                      onChange={m => patch({ maxPoints: Math.max(100_000, Math.round(m * 1e6)) })} className='w-[70px]' />
                    <span className='text-muted'>million</span>
                  </>
                )}
              </div>
            )}
            <p className={cn(hintClass, 'mt-1')}>
              About {formatBytes(stored)} stored{splats
                ? `, and a quarter more for its detail levels; a node draws up to ${formatCount(2_000_000)} splats at a time, the finest where the camera is closer.`
                : `; a node draws up to ${formatCount(2_000_000)} ${noun} at a time, more of them where the camera is closer.`}
            </p>
          </div>

          <div>
            <SectionTitle title='Name' className='mb-1' />
            <TextInput value={choice.name} onChange={name => patch({ name })} className='w-full' />
          </div>

          {checks.length > 0 && (
            <div>
              <SectionTitle title='Checks' className='mb-1' />
              <ul className='space-y-1'>
                {checks.map(c => <li key={c} className='text-ui-sm text-warning'>{c}</li>)}
              </ul>
            </div>
          )}

          {rest > 0 && (
            <Toggle label={`The same for the other ${rest} file${rest === 1 ? '' : 's'}`} checked={keepForRest} onChange={setKeepForRest}
              title='The rest are imported the same way, each named after its file' />
          )}
        </div>

        <ModalFooter>
          <Button onClick={cancel}>Cancel</Button>
          <Button variant='success' className='font-semibold' onClick={accept} disabled={!choice.name.trim()}>
            {rest > 0 && !keepForRest ? 'Accept, next' : 'Accept & Import'}
          </Button>
        </ModalFooter>
      </Modal>
    </DocScope>
  )
}
