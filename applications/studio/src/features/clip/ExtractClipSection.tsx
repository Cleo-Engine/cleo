import { useEffect, useState } from 'react'
import { useCleoEngine } from '../EngineContext'
import { useEditorSessions } from '../EditorSessionsContext'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { Button, Field, Hint, NumberInput, Select, TextInput, Toggle } from '@cleo/app-kit/ui'
import type { AnimationAsset, StoredClip } from '../../utils/animationAssets'
import { loopOfStoredClip } from '../../utils/clipExtract'
import { clipPlayhead } from './clipPlayhead'
import type { LoopFit } from 'cleo'

// The Clip Player's one authoring tool: cut a range of the clip on screen into a clip of its own, beside it on the
// same skeleton. Made for long captures, where one take holds dozens of strides and an application wants one: pick the
// range, snap its end to where the stride closes, take the travel away, stand it on the spot facing forward (a take
// starts wherever the performer was), and keep 30 keys a second.

const KEY_RATES = [
  { value: 0, label: 'As the source' },
  { value: 60, label: '60' },
  { value: 30, label: '30' },
]

export default function ExtractClipSection({ asset, clip, length }: { asset: AnimationAsset; clip: StoredClip; length: number }) {
  const { activeTab } = useCleoEngine()
  const { extractAnimationClip, enterClipEditor } = useEditorSessions()
  const [name, setName] = useState('')
  const [from, setFrom] = useState(0)
  const [to, setTo] = useState(0)
  const [inPlace, setInPlace] = useState(true)
  const [keepTurn, setKeepTurn] = useState(false)
  const [faceForward, setFaceForward] = useState(true)
  const [reverse, setReverse] = useState(false)
  const [fps, setFps] = useState(30)
  const [fit, setFit] = useState<LoopFit | null>(null)
  const [snapFailed, setSnapFailed] = useState(false)

  // A fresh form for each clip: its whole length, named after it.
  useEffect(() => {
    setName(`${clip.name} Cut`)
    setFrom(0)
    setTo(length)
    setFit(null)
    setSnapFailed(false)
  }, [asset.id, clip.name, length])

  const clampTime = (t: number) => Math.max(0, Math.min(length, t))
  const valid = to - from > 1 / 120 && name.trim().length > 0

  const snap = () => {
    const found = loopOfStoredClip(asset, clip, from, to)
    setSnapFailed(!found)
    if (found) { setTo(found.end); setFit(found) }
  }
  const extract = () => {
    if (!valid) return
    const id = extractAnimationClip(asset.id, clip.name, {
      start: from, end: to, name: name.trim(),
      ...(fps ? { fps } : {}),
      inPlace: inPlace ? 'average' : false,
      ...(inPlace && keepTurn ? { keepYaw: true } : {}),
      ...(faceForward ? { faceForward: true } : {}),
      ...(reverse ? { reverse: true } : {}),
    })
    if (!id) return
    // Show the new clip, in this workspace's Clips tab.
    enterClipEditor(id, undefined, activeTab.workspaceRigId ?? null)
  }

  return (
    <Collapsable title='Extract clip' defaultOpen={false}>
      <div className='flex flex-col gap-1.5'>
        <Field label='Name'>
          <TextInput value={name} onChange={setName} />
        </Field>
        <Field label='From'>
          <div className='flex items-center gap-1'>
            <NumberInput className='flex-1' value={+from.toFixed(3)} step={0.01} min={0} max={length}
              onChange={v => { setFrom(clampTime(v)); setFit(null) }} />
            <Button size='sm' variant='subtle' title='Set to the playhead'
              onClick={() => { setFrom(clampTime(clipPlayhead())); setFit(null) }}>Here</Button>
          </div>
        </Field>
        <Field label='To'>
          <div className='flex items-center gap-1'>
            <NumberInput className='flex-1' value={+to.toFixed(3)} step={0.01} min={0} max={length}
              onChange={v => { setTo(clampTime(v)); setFit(null) }} />
            <Button size='sm' variant='subtle' title='Set to the playhead'
              onClick={() => { setTo(clampTime(clipPlayhead())); setFit(null) }}>Here</Button>
          </div>
        </Field>
        <div className='flex items-center gap-2'>
          <Button size='sm' variant='subtle' disabled={!valid} onClick={snap}>Snap to loop</Button>
          <span className='text-ui-sm text-muted tabular-nums'>{(to - from).toFixed(2)} s</span>
        </div>
        {fit && (
          <Hint>
            Closes within {fit.poseError.toFixed(2)} in pose and {fit.motionError.toFixed(2)} in motion (in the clip’s units).
          </Hint>
        )}
        {snapFailed && <Hint>This skeleton has no humanoid hips and legs to measure a loop by.</Hint>}
        <Toggle checked={inPlace} onChange={setInPlace} label='In place' />
        {inPlace && <Toggle checked={keepTurn} onChange={setKeepTurn} label='Keep turning' />}
        <Toggle checked={faceForward} onChange={setFaceForward} label='Face forward' />
        <Toggle checked={reverse} onChange={setReverse} label='Reverse' />
        <Field label='Keys per second'>
          <Select value={String(fps)} onChange={e => setFps(Number(e.target.value))}>
            {KEY_RATES.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
          </Select>
        </Field>
        <Button size='sm' disabled={!valid} onClick={extract}>Extract</Button>
      </div>
    </Collapsable>
  )
}
