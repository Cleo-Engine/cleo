import { useEffect, useState } from 'react'
import { GIVolumeNode, GiBakeRegistry, Logger, newGiBakeId } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { Button, Hint, ICON_CATEGORY_TEXT } from '@cleo/app-kit/ui'
import { startTask } from '@cleo/app-kit/feedback/progressStore'
import { useCleoEngine } from '../../EngineContext'
import { GiVolumeIcon } from '../sectionIcons'
import { saveGiBake, retireGiBake } from '../../../utils/giBakeStore'
import DeclaredSections, { useNodeTick } from '../../properties/DeclaredSections'
import { bakeVolumeMaps } from '../../gi/occlusionBake'

// The GI Volume inspector. The volume is an oriented box (the node's full transform) filled corner to
// corner with a grid of irradiance probes; the renderer captures what each probe's rays hit and relights
// them as the light changes (render/gi/giSystem.ts). Its rows are the volume's declared properties
// (src/properties/probes.ts); the card adds the capture's progress and the bake controls.

export default function GIVolumeEditor(props: { node: GIVolumeNode }) {
  const { eventEmitter, instance } = useCleoEngine()
  const renderer = instance?.renderer
  useNodeTick(props.node)

  // How far the capture has got: polled, since it runs a batch at a time on render frames.
  const [status, setStatus] = useState<{ probes: number, captured: number, active: number, idle: boolean,
                                         complete: boolean, saved: boolean, stale: boolean, outdated: boolean,
                                         lightFrom: 'capture' | 'bake' | 'memory' } | null>(null)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (!renderer) return
    const poll = () => {
      const entry = renderer.gi.describe().find(d => d.id === props.node.id)
      setStatus(entry ? {
        probes: entry.probes, captured: entry.captured, active: entry.active, idle: entry.idle,
        complete: renderer.gi.isCaptured(props.node),
        saved: GiBakeRegistry.has(props.node.bakeId), stale: renderer.gi.staleBakes.has(props.node.id),
        outdated: renderer.gi.outdatedBakes.has(props.node.id),
        lightFrom: entry.lightFrom,
      } : null)
    }
    poll()
    const id = window.setInterval(poll, 500)
    return () => window.clearInterval(id)
  }, [renderer, props.node])

  // Save the capture as a bake: the scene keeps its id, the project storage its bytes, and the next load
  // (and a published application) takes it instead of capturing again.
  const saveBake = async () => {
    const scene = instance?.scene
    if (!renderer || !scene) return
    setSaving(true)
    const task = startTask({ title: `Saving GI bake — ${props.node.name}`, steps: [{ name: props.node.name, status: 'running', detail: 'Reading the probes back' }], indeterminate: true })
    try {
      const bytes = await renderer.gi.exportBake(props.node, scene)
      if (!bytes) {
        Logger.warn(`${props.node.name}: the capture is not complete yet`, 'Studio')
        task.setStep(0, { status: 'skipped', detail: 'The capture is not complete yet' })
        return
      }
      task.setStep(0, { detail: 'Storing it with the project' })
      const id = newGiBakeId()
      await saveGiBake(id, bytes, props.node.bakeId)
      props.node.bakeId = id
      eventEmitter.emit('SCENE_CHANGED', { kind: 'environment', node: props.node })
      const size = `${(bytes.byteLength / 1048576).toFixed(1)} MB`
      Logger.info(`Saved the GI bake of ${props.node.name} (${size})`, 'Studio')
      task.setStep(0, { status: 'done', detail: size })
    } catch (e) {
      Logger.warn(`Saving the GI bake of ${props.node.name} failed: ${e}`, 'Studio')
      task.setStep(0, { status: 'failed', error: String(e) })
    } finally {
      task.finish()
      setSaving(false)
    }
  }

  // The baked maps: what the renderer applied of this volume's bake, polled like the capture.
  const [occlusion, setOcclusion] = useState<{ applied: number, outdated: number, pages: number, lit: number,
                                               hasLighting: boolean, lightingChanged: boolean } | null>(null)
  const [baking, setBaking] = useState(false)
  useEffect(() => {
    if (!renderer) return
    const poll = () => setOcclusion(renderer.gi.occlusionStatus(props.node))
    poll()
    const id = window.setInterval(poll, 500)
    return () => window.clearInterval(id)
  }, [renderer, props.node])

  const bakeOcclusion = async () => {
    const scene = instance?.scene
    if (!scene || baking) return
    setBaking(true)
    let handle: ReturnType<typeof bakeVolumeMaps> | null = null
    const lighting = props.node.occlusion.indirect
    const task = startTask({
      title: `Baking ${lighting ? 'occlusion and lighting' : 'occlusion'} maps — ${props.node.name}`,
      steps: [{ name: props.node.name, status: 'running', detail: 'Starting', progress: 0 }],
      cancellable: true,
      onCancel: () => handle?.cancel(),
    })
    try {
      if (!renderer) throw new Error('no renderer')
      handle = bakeVolumeMaps(props.node, scene, renderer.gi, (detail, progress) => task.setStep(0, { detail, ...(progress !== undefined ? { progress } : {}) }))
      const report = await handle.result
      if (!report) { task.setStep(0, { status: 'skipped', detail: 'Cancelled: the volume keeps the maps it had' }); return }
      eventEmitter.emit('SCENE_CHANGED', { kind: 'environment', node: props.node })
      const size = `${(report.bytes / 1048576).toFixed(1)} MB`
      const parts = [`${report.receivers} models`, `${report.pages} page${report.pages === 1 ? '' : 's'}`, size, `${report.seconds.toFixed(1)} s`]
      if (report.unwrapped) parts.push(`lightmap uvs made for ${report.unwrapped}`)
      if (lighting) parts.push(`baked light on ${report.lit}`)
      if (report.keptOcclusion) parts.push('occlusion kept')
      Logger.info(`Baked the maps of ${props.node.name}: ${parts.join(', ')}`, 'Studio')
      for (const line of report.skipped) Logger.warn(`Baked maps of ${props.node.name}: ${line}`, 'Studio')
      task.setStep(0, { status: 'done', progress: 1, detail: parts.join(' · ') })
    } catch (e) {
      task.setStep(0, { status: 'failed', error: String((e as Error)?.message ?? e) })
    } finally {
      task.finish()
      setBaking(false)
    }
  }

  const clearOcclusion = () => {
    const id = props.node.occlusion.bakeId
    if (!id) return
    retireGiBake(id)
    props.node.occlusion.bakeId = null
    eventEmitter.emit('SCENE_CHANGED', { kind: 'environment', node: props.node })
  }

  const occlusionText = !props.node.occlusion.bakeId
    ? 'No maps baked.'
    : !occlusion
      ? 'Maps baked.'
      : `Occlusion on ${occlusion.applied} models` + (occlusion.outdated ? ` · ${occlusion.outdated} outdated (moved or changed since the bake): bake again` : '')
        + (!occlusion.hasLighting ? ''
          : occlusion.lightingChanged ? ' · Lighting changed since the bake: the probes are lighting it. Bake again to use it.'
          : ` · Baked light on ${occlusion.lit} models`)

  const spacing = props.node.worldSpacing
  const statusText = !status
    ? 'Not captured yet.'
    : status.captured < status.probes
      ? `Capturing · ${status.captured} / ${status.probes} probes`
      : `${status.active} of ${status.probes} probes lighting · ${status.probes - status.active} inside geometry or under the ground` +
        (status.idle ? '' : ' · relighting')

  return (
    <Collapsable title='GI Volume' icon={<GiVolumeIcon />} iconClassName={ICON_CATEGORY_TEXT.environment} persistKey='giVolumeEditor'>
      <div className='w-full p-2 flex flex-col gap-2'>
        <DeclaredSections node={props.node} />
        <Hint>{`Spacing ${spacing.map(s => s.toFixed(2)).join(' x ')} m · ${props.node.probeCount} probes`}</Hint>
        <Hint>{statusText}</Hint>
        <Hint>{status?.stale
          ? status.lightFrom === 'memory'
            ? 'The saved bake no longer matches the geometry round this volume. It is lit by a capture of the scene as it is now, kept until Studio closes: Save bake keeps it.'
            : 'The saved bake no longer matches this volume or the geometry round it: captured again. Save a new bake.'
          : status?.outdated
            ? 'The saved bake is from an older format: it loads, but Capture again and Save bake to take lamps and other small glowing things in evenly.'
          : status?.saved ? 'Saved bake: loads instead of capturing.'
          : status?.lightFrom === 'memory' ? 'No saved bake: lit by this session\'s capture, kept until Studio closes. Save bake keeps it.'
          : 'No saved bake: captured each time the scene opens.'}</Hint>
        <div className='flex gap-2'>
          <Button size='sm' disabled={!status?.complete || saving}
            title='Save the capture with the project, so it loads instead of capturing again (and ships with a published application)'
            onClick={() => { void saveBake() }}>
            {saving ? 'Saving…' : 'Save bake'}
          </Button>
          <Button size='sm' title='Capture every probe again: after the static geometry inside the volume changed'
            onClick={() => {
              props.node.bakeId = null
              props.node.requestCapture()
              eventEmitter.emit('SCENE_CHANGED', { kind: 'environment', node: props.node })
            }}>
            Capture again
          </Button>
        </div>
        <Hint>{occlusionText}</Hint>
        <div className='flex gap-2'>
          <Button size='sm' disabled={baking}
            title='Bake ambient occlusion maps for the static models in the volume, against everything static round them (and their indirect light, with Bake indirect lighting on)'
            onClick={() => { void bakeOcclusion() }}>
            {baking ? 'Baking…' : 'Bake maps'}
          </Button>
          <Button size='sm' disabled={baking || !props.node.occlusion.bakeId} title='Remove the baked maps from this volume'
            onClick={clearOcclusion}>
            Clear
          </Button>
        </div>
      </div>
    </Collapsable>
  )
}
