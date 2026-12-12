import { useEffect, useMemo, useState } from 'react'
import { isInBetweenName } from 'cleo'
import { useCleoEngine } from '../EngineContext'
import { useRig } from './RigContext'
import { getAnimationTarget } from '../animation/skeleton'
import { Button, ComboSelect, Hint, NumberInput, SectionTitle, SegmentedControl } from '@cleo/app-kit/ui'
import { CloseIcon } from '@cleo/app-kit/ui/icons'
import { morphNamesOfJson } from '../../utils/faces'
import type { RigCorrective } from '../../utils/rigAssets'

// The Skeleton part's Correctives: morphs the skeleton drives from how far a bone has turned, so a mesh keeps its
// volume where skinning pinches it (an elbow's crease filled as it bends, a shoulder raised, a wrist twisted).
// Each row: the morph, the bone, the bone's own axis the turn is measured about, and the turn (degrees from
// rest) at which the morph starts and is full. The preview's live turn and weight show beside each, so a
// range is set by posing the character (or playing a clip) and reading them. Saved with the skeleton, carried
// into every model on it (engine: animation/correctives.ts).

const AXES = [{ value: 'x', label: 'X' }, { value: 'y', label: 'Y' }, { value: 'z', label: 'Z' }] as const

export default function CorrectivesPanel() {
  const { editorScene, skeletonTargetId, modelsOnRig } = useCleoEngine()
  const { asset, patch } = useRig()
  const list: RigCorrective[] = asset?.correctives ?? []

  // The morphs of the models on this skeleton (in-between shapes follow their morph), and its bones.
  const morphs = useMemo(() => {
    if (!asset) return []
    const all = new Set<string>()
    for (const m of modelsOnRig(asset.id)) for (const n of morphNamesOfJson(m.nodeJson)) all.add(n)
    return [...all].filter(n => !isInBetweenName(n, all)).sort()
  }, [asset, modelsOnRig])
  const bones = useMemo(() => {
    const names = new Map<number, string>((asset?.skin?.nodeNames ?? []) as [number, string][])
    return (asset?.skin?.joints ?? []).map((j: { nodeIndex: number }) => names.get(j.nodeIndex)).filter((n): n is string => !!n)
  }, [asset?.skin])

  // The preview plays the rows as they are edited (Save carries them into every model on the skeleton).
  useEffect(() => {
    if (!editorScene) return
    const rows = list.length ? list.map(c => ({ ...c })) : undefined
    for (const node of editorScene.nodes) {
      const skin = (node as { model?: { skin?: { correctives?: unknown } | null } }).model?.skin
      if (skin && (node as { animator?: unknown }).animator) skin.correctives = rows
    }
  }, [editorScene, list])

  // The preview's live turns and weights, read a few times a second.
  const [live, setLive] = useState<{ angles: readonly number[]; weights: ReadonlyMap<string, number> } | null>(null)
  useEffect(() => {
    if (!list.length) { setLive(null); return }
    const read = () => {
      const target = getAnimationTarget(editorScene, skeletonTargetId)
      const a = target?.animator
      setLive(a ? { angles: [...a.correctiveAngles], weights: new Map(a.correctiveValues) } : null)
    }
    read()
    const id = window.setInterval(read, 200)
    return () => window.clearInterval(id)
  }, [editorScene, skeletonTargetId, list.length])

  if (!asset) return null
  const write = (next: RigCorrective[]) => {
    const { correctives: _old, ...rest } = asset
    patch(next.length ? { ...rest, correctives: next } : rest)
  }
  const change = (i: number, p: Partial<RigCorrective>) => write(list.map((c, k) => (k === i ? { ...c, ...p } : c)))
  const add = () => {
    const used = new Set(list.map(c => c.morph))
    write([...list, { morph: morphs.find(m => !used.has(m)) ?? morphs[0] ?? '', bone: bones[0] ?? '', axis: 'x', from: 0, to: 90 }])
  }

  return (
    <div>
      <SectionTitle title='Correctives' className='mb-1' />
      {list.length === 0 && (
        <Hint>
          {morphs.length
            ? 'None yet. A corrective drives a morph from how far a bone turns: an elbow’s crease filled as it bends.'
            : 'No model on this skeleton has morphs to drive.'}
        </Hint>
      )}
      <div className='flex flex-col gap-2'>
        {list.map((c, i) => {
          const angle = live?.angles[i]
          const weight = live?.weights.get(c.morph) ?? 0
          return (
            <div key={i} className='flex flex-col gap-1 rounded-sm border border-border p-1.5'>
              <div className='flex items-center gap-1'>
                <ComboSelect className='flex-1 min-w-0' value={c.morph} choices={morphs.map(value => ({ value }))} noun='morph'
                             allowEmpty={false} title='The morph it drives' onChange={v => change(i, { morph: v })} />
                <Button size='icon' variant='ghost' title='Remove this corrective' onClick={() => write(list.filter((_, k) => k !== i))}>
                  <span className='block w-3.5 h-3.5'><CloseIcon /></span>
                </Button>
              </div>
              <div className='flex items-center gap-1'>
                <ComboSelect className='flex-1 min-w-0' value={c.bone} choices={bones.map(value => ({ value }))} noun='bone'
                             allowEmpty={false} allowCustom={false} title='The bone whose turn drives it' onChange={v => change(i, { bone: v })} />
                <SegmentedControl size='sm' value={c.axis} onChange={v => change(i, { axis: v as RigCorrective['axis'] })}
                                  options={AXES.map(a => ({ ...a, title: `The turn about the bone's own ${a.label} axis` }))} />
              </div>
              <div className='flex items-center gap-1 text-ui-xs text-muted'>
                <span title='The turn, degrees from rest, where the morph starts'>From</span>
                <NumberInput className='w-16' value={c.from} step={1} onChange={v => { if (v !== c.to) change(i, { from: v }) }} />
                <span title='The turn where the morph is full'>to</span>
                <NumberInput className='w-16' value={c.to} step={1} onChange={v => { if (v !== c.from) change(i, { to: v }) }} />
                <span className='flex-1 text-right tabular-nums' title='The preview’s turn about the axis now, and the weight it gives'>
                  {angle !== undefined && Number.isFinite(angle) ? `${angle.toFixed(0)}° → ${weight.toFixed(2)}` : 'no bone'}
                </span>
              </div>
            </div>
          )
        })}
      </div>
      <Button size='sm' variant='subtle' className='mt-1' disabled={!morphs.length || !bones.length}
              title='Drive a morph from a bone’s turn' onClick={add}>Add corrective</Button>
    </div>
  )
}
