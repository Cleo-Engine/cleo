import React, { useEffect, useState } from 'react'
import { Button, DocScope, Modal, ModalFooter, ModalHeader, SectionTitle, SegmentedControl, Select, TextInput, Toggle, cn, hintClass } from '@cleo/app-kit/ui'
import { formatBytes, formatCount } from '../../utils/scanAssets'
import type { VolumeChoice } from '../../utils/scans/volume/volumeTypes'
import { autoShrink, defaultVolumeChoice, gpuBytes, usePendingVolumeImport } from './volumeImportRequest'

// The import modal's review of a volume scan (models/ModelImportModal.tsx shows it, as it shows a point cloud's), one
// scan at a time: what was found (its voxels, their spacing, what made it, its labels and where they came from), how it
// looks from the front, the side and the top, how precisely and how large to keep it (the GPU memory it will take, and
// whether this device's 3D textures hold it), and what the reading found worth a word.

type View = 'front' | 'side' | 'top'
const VIEWS: { value: View; label: string }[] = [{ value: 'front', label: 'Front' }, { value: 'side', label: 'Side' }, { value: 'top', label: 'Top' }]
const PRECISIONS: { value: '16' | '8'; label: string }[] = [{ value: '16', label: '16-bit' }, { value: '8', label: '8-bit' }]
const FORMAT_LABEL: Record<string, string> = { nifti: 'NIfTI', nrrd: 'NRRD', dicom: 'DICOM' }
const SIZES = ['auto', '1', '2', '3', '4'] as const
type Size = typeof SIZES[number]

const mm = (v: number) => (v < 10 ? v.toFixed(2) : v.toFixed(1))

export default function VolumeImportReview() {
  const pending = usePendingVolumeImport()
  const [index, setIndex] = useState(0)
  const [choices, setChoices] = useState<VolumeChoice[]>([])
  const [choice, setChoice] = useState<VolumeChoice | null>(null)
  const [size, setSize] = useState<Size>('auto')
  const [keepForRest, setKeepForRest] = useState(false)
  const [view, setView] = useState<View>('front')

  // A new request starts over at its first scan.
  useEffect(() => {
    setIndex(0); setChoices([]); setKeepForRest(false); setView('front'); setSize('auto')
    setChoice(pending ? defaultVolumeChoice(pending.items[0], pending.limits) : null)
  }, [pending])

  const item = pending?.items[index]
  if (!pending || !item || !choice) return null
  const probe = item.probe
  const limits = pending.limits
  const rest = pending.items.length - index - 1
  const patch = (p: Partial<VolumeChoice>) => setChoice(c => {
    if (!c) return c
    const next = { ...c, ...p }
    return size === 'auto' ? { ...next, shrink: autoShrink(probe, next.precision, next.labels, limits) } : next
  })
  const pickSize = (s: Size) => {
    setSize(s)
    setChoice(c => c && { ...c, shrink: s === 'auto' ? autoShrink(probe, c.precision, c.labels, limits) : [Number(s), Number(s), Number(s)] })
  }
  const cancel = () => pending.resolve(null)
  const accept = () => {
    const done = [...choices, choice]
    if (keepForRest && rest > 0) {
      // The rest the same way, each with its own name, size fitted to it when Auto, its labels kept if it has any.
      for (const next of pending.items.slice(index + 1)) {
        const labels = choice.labels && next.probe.labels.length > 0
        const shrink = size === 'auto' ? autoShrink(next.probe, choice.precision, labels, limits) : choice.shrink
        done.push({ ...choice, name: next.probe.name, labels, shrink })
      }
      pending.resolve(done)
      return
    }
    if (rest > 0) {
      setChoices(done)
      setIndex(index + 1)
      setSize('auto')
      setChoice(defaultVolumeChoice(pending.items[index + 1], limits))
      return
    }
    pending.resolve(done)
  }

  const kept = probe.dims.map((d, a) => Math.ceil(d / choice.shrink[a]))
  const bytes = gpuBytes(probe, choice)
  const tooLarge = kept.some(d => d > limits.max3D)
  const unit = probe.unit ? ` ${probe.unit}` : ''
  const preview = item.previews[view]
  const checks = [...probe.warnings]
  if (tooLarge) checks.push(`${kept.join(' × ')} voxels is more than this device's 3D textures hold (${limits.max3D} a side): make it smaller`)
  else if (bytes > limits.budgetBytes) checks.push(`It takes ${formatBytes(bytes)} of GPU memory: a smaller size draws on more devices`)
  const page = 'studio/volume-scans'

  // Mounted at the Studio root, outside every panel's docs scope: it declares its own.
  return (
    <DocScope page={page} section='the-review-modal'>
      <Modal onClose={cancel} className='w-[480px]'>
        <ModalHeader title='Import volume scan' doc={`${page}#the-review-modal`}
          aside={<span title={probe.name}>{probe.name}{pending.items.length > 1 ? ` (${index + 1} of ${pending.items.length})` : ''}</span>} />

        <div className='px-4 py-3 space-y-4 text-ui'>
          {/* What was found, at a glance. */}
          <div className='flex flex-wrap gap-x-3 gap-y-1 text-muted tabular-nums'>
            <span>{FORMAT_LABEL[probe.format] ?? probe.format}{probe.modality ? ` ${probe.modality}` : ''}</span>
            <span>{probe.dims.join(' × ')} voxels</span>
            <span>{probe.spacing.map(mm).join(' × ')} mm</span>
            <span>{Math.round(probe.range[0])} to {Math.round(probe.range[1])}{unit}</span>
          </div>

          <div>
            <div className='flex items-center justify-between mb-1'>
              <SectionTitle title='Preview' />
              <SegmentedControl<View> size='sm' options={VIEWS} value={view} onChange={setView} />
            </div>
            <div className='h-[200px] rounded border border-control bg-black flex items-center justify-center overflow-hidden'>
              {preview ? <img src={preview} alt='' className='max-h-full max-w-full' /> : <span className='text-dim'>No preview</span>}
            </div>
            <p className={cn(hintClass, 'mt-1')}>The brightest value along each view.</p>
          </div>

          {probe.labels.length > 0 && (
            <div>
              <SectionTitle title='Labels' className='mb-1' />
              <Toggle label={`Keep its ${probe.labels.length} label${probe.labels.length === 1 ? '' : 's'}`} checked={choice.labels} onChange={labels => patch({ labels })} />
              <p className={cn(hintClass, 'mt-1')} title={probe.labels.map(l => l.name).join(', ')}>
                {probe.labelSource ? `From ${probe.labelSource}: ` : ''}{probe.labels.slice(0, 6).map(l => l.name).join(', ')}{probe.labels.length > 6 ? `, and ${probe.labels.length - 6} more` : ''}
              </p>
            </div>
          )}

          <div className='grid grid-cols-2 gap-3'>
            <div>
              <SectionTitle title='Precision' className='mb-1' />
              <SegmentedControl<'16' | '8'> size='sm' grow className='flex w-full' options={PRECISIONS} value={String(choice.precision) as '16' | '8'}
                onChange={p => patch({ precision: p === '16' ? 16 : 8 })} />
            </div>
            <div>
              <SectionTitle title='Size' className='mb-1' />
              <Select value={size} onChange={e => pickSize(e.target.value as Size)} className='w-full'>
                <option value='auto'>Auto (fits this device)</option>
                <option value='1'>As read</option>
                <option value='2'>Half</option>
                <option value='3'>A third</option>
                <option value='4'>A quarter</option>
              </Select>
            </div>
          </div>
          <p className={cn(hintClass, '-mt-2')}>
            {kept.join(' × ')} voxels ({formatCount(kept[0] * kept[1] * kept[2])}), {formatBytes(bytes)} of GPU memory.
            {choice.precision === 8 ? ' 8-bit keeps 256 levels over the values: half the memory, coarser windows.' : ''}
          </p>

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
          {probe.privacy && <p className={hintClass}>{probe.privacy}</p>}

          {rest > 0 && (
            <Toggle label={`The same for the other ${rest} scan${rest === 1 ? '' : 's'}`} checked={keepForRest} onChange={setKeepForRest}
              title='The rest are imported the same way, each with its own name' />
          )}
        </div>

        <ModalFooter>
          <Button onClick={cancel}>Cancel</Button>
          <Button variant='success' className='font-semibold' onClick={accept} disabled={!choice.name.trim() || tooLarge}>
            {rest > 0 && !keepForRest ? 'Accept, next' : 'Accept & Import'}
          </Button>
        </ModalFooter>
      </Modal>
    </DocScope>
  )
}
