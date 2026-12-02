import { useMemo } from 'react'
import { SoundNode, AudioManager } from 'cleo'
import { useCleoEngine } from '../../EngineContext'
import { useAssetLibrary } from '../../AssetLibraryContext'
import { useEditorSessions } from '../../EditorSessionsContext'
import { Button, CloseIcon, ComboSelect, FileButton, cn, valueClass } from '@cleo/app-kit/ui'
import { WaveformView, formatSeconds } from '@cleo/app-kit/audio'
import { AlertIcon } from '../../topbarIcons'
import { useAssetDrop } from '../../../utils/useAssetDrop'
import { useInspectorLock } from '../inspectorLock'
import { useSamplePeaks } from '../../sound/samplePeaks'

// The sample reference on a Sound node, and the only way an emitter gets audio: its waveform, name, bus and what it
// carries, with a picker, an import, and the way into the sample's editor.
//
// A REFERENCE, not a copy — unlike `TilesetSlot`, which stores a runtime copy on the node. Effects,
// volume, loop points and the bus belong to the sample and are shared by every node playing it, which is
// the whole reason the split exists: retuning one footstep retunes all of them.

const PencilGlyph = () => (
  <svg viewBox='0 0 24 24' className='h-3.5 w-3.5' fill='none' stroke='currentColor' strokeWidth='2' strokeLinecap='round' strokeLinejoin='round' aria-hidden>
    <path d='M4 20h4L19 9l-4-4L4 16z' /><path d='M13.5 6.5l4 4' />
  </svg>
)
const ImportGlyph = () => (
  <svg viewBox='0 0 24 24' className='h-3.5 w-3.5' fill='none' stroke='currentColor' strokeWidth='2' strokeLinecap='round' strokeLinejoin='round' aria-hidden>
    <path d='M12 4v11M7.5 10.5 12 15l4.5-4.5' /><path d='M5 19h14' />
  </svg>
)

export default function SoundSampleSlot(props: { node: SoundNode; onChange?: () => void }) {
  const { eventEmitter, audioSettings } = useCleoEngine()
  const lock = useInspectorLock()
  const { soundSamples } = useAssetLibrary()
  const { enterSoundEditor } = useEditorSessions()

  const asset = props.node.sampleId ? soundSamples.find(s => s.id === props.node.sampleId) : undefined
  const peaks = useSamplePeaks(asset?.id)
  const choices = useMemo(() => soundSamples.map(s => ({ value: s.id, label: s.name })), [soundSamples])
  const bus = asset ? audioSettings.mixer.buses.find(b => b.id === asset.settings.bus) : undefined

  const commit = () => {
    eventEmitter.emit('SCENE_CHANGED', { kind: 'component', node: props.node })
    props.onChange?.()
  }

  const assign = (id: string | null) => {
    props.node.sampleId = id
    commit()
  }

  const importFile = (file: File) => {
    // Registering the bytes is all this does. The AudioSource and SoundSample records are minted by
    // `reconcileSoundAssets`, which every other import path relies on too. The emit waits for the callback: the
    // file is read asynchronously, and announcing it early would run the reconciler against a registry that does
    // not hold it yet.
    const id = AudioManager.Instance.addSoundFromFile(file, undefined, file.name, () => eventEmitter.emit('SOUNDS_CHANGED'))
    if (id) assign(id)
  }

  const { dragOver, dropProps } = useAssetDrop('text/cleo-sound-sample', id => assign(id))

  // The sample id is set but the library has no record: the asset was deleted, or has not loaded yet.
  const broken = !!props.node.sampleId && !asset
  const duration = asset ? AudioManager.Instance.getSound(asset.id)?.duration ?? 0 : 0
  const slices = asset?.settings.slices?.length ?? 0
  const fx = asset?.settings.effects.length ?? 0

  return (
    <fieldset disabled={lock.locked} title={lock.locked ? lock.reason : undefined} className='m-0 w-full min-w-0 border-0 p-0'>
      <div className='flex w-full flex-col gap-1' {...dropProps}>
        <div className={cn('overflow-hidden rounded border bg-control', dragOver ? 'border-selected' : 'border-border')}>
          {asset && (
            <div className='cursor-pointer bg-surface-sunken' title='Open this sample in its editor' onDoubleClick={() => enterSoundEditor(asset.id)}>
              <WaveformView pyramid={peaks?.pyramid ?? null} viewStart={0} pxPerSec={1} fitDuration={duration}
                height={34} colorToken='--highlight' />
            </div>
          )}
          <div className='flex items-center gap-1.5 px-2 py-1'>
            {broken && <span className='inline-flex h-4 w-4 shrink-0 text-warning [&>svg]:h-full [&>svg]:w-full'><AlertIcon /></span>}
            <div className='min-w-0 flex-1'>
              {asset ? (
                <>
                  <div className={cn(valueClass, 'truncate')} title={asset.name}>{asset.name}</div>
                  <div className='flex items-center gap-1.5 text-ui-xs text-dim'>
                    <span className='inline-flex items-center gap-1' title='The bus it plays on'>
                      <span className='h-2 w-2 rounded-full' style={{ background: bus?.color || 'rgb(var(--accent))' }} />
                      {bus?.name ?? asset.settings.bus}
                    </span>
                    <span>{formatSeconds(duration)}</span>
                    {slices > 0 && <span title='Slices'>{slices} slices</span>}
                    {fx > 0 && <span title='Effects'>{fx} fx</span>}
                  </div>
                </>
              ) : broken ? (
                <>
                  <div className={cn(valueClass, 'truncate')}>Missing sample</div>
                  <div className='truncate text-ui-xs text-dim'>{props.node.sampleId}</div>
                </>
              ) : (
                <div className='text-ui-xs text-dim'>No sample: this emitter is silent.</div>
              )}
            </div>
            {asset && (
              <Button variant='ghost' size='icon' title='Edit this sound sample' onClick={() => enterSoundEditor(asset.id)}><PencilGlyph /></Button>
            )}
            {props.node.sampleId && (
              <Button variant='ghost' size='icon' title='Unlink (the emitter falls silent)' onClick={() => assign(null)}>
                <span className='block h-3.5 w-3.5'><CloseIcon /></span>
              </Button>
            )}
          </div>
        </div>
        <div className='flex items-center gap-1'>
          <div className='min-w-0 flex-1'>
            <ComboSelect value={props.node.sampleId ?? ''} choices={choices} noun='sample' allowCustom={false}
              title='Pick a sound sample from the project' onChange={v => assign(v || null)} />
          </div>
          <FileButton variant='ghost' size='icon' title='Import an audio file' accept='.wav,.mp3,.ogg,.m4a,.flac,.aac,.opus,.webm,audio/*'
            onFiles={files => { if (files[0]) importFile(files[0]) }}>
            <ImportGlyph />
          </FileButton>
        </div>
      </div>
    </fieldset>
  )
}
