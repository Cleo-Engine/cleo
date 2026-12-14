import { useCleoEngine } from '../EngineContext'
import { useAssetLibrary } from '../AssetLibraryContext'
import { useEditorSessions } from '../EditorSessionsContext'
import { useClip } from './ClipContext'
import { useClipAssetEdit } from '../animation/useClipEvents'
import { storedClipLength } from '../animation/ClipLibrary'
import { machineClipNames } from '../../utils/animationControllers'
import ExtractClipSection from './ExtractClipSection'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { Button, DocScope, Hint, SegmentedControl, Select, hintClass } from '@cleo/app-kit/ui'

// The Clips part's Properties: the clip on screen (picked in the Clips list on the left), which character plays it,
// whether its root motion drives the character, and where it is used. Its events and foot-lock windows are on the
// Timeline. Motion itself — keys, poses, retiming — is authored in Cleo Creator ▸ Motion; Studio plays clips, places
// their events, and cuts a range of one into a clip of its own (Extract clip, for long captures).
//
// A clip may still carry an edit stack from before (mirror, trim, pose offset…). It keeps resolving — the
// engine's `applyClipEdits` is untouched — and this panel says so, with one way out: remove it.

type RootMode = 'mesh' | 'character'

export default function ClipInspector() {
  const { modelsForClip, setClipPreviewModel, clipPreviewModelId, activeTab } = useCleoEngine()
  const { animControllers, animationFields } = useAssetLibrary()
  const { openAnimController, enterAnimationFieldEditor } = useEditorSessions()
  const { asset, clip, clipName, creatorManaged } = useClip()
  const editClip = useClipAssetEdit()

  if (!asset) return <div className='p-3 text-ui text-muted'>No animation open.</div>

  const characters = modelsForClip(asset, activeTab.workspaceRigId)
  const previewId = clipPreviewModelId(activeTab.id)
  const rigId = activeTab.workspaceRigId ?? asset.rigId

  const edits = clip?.edits ?? []
  const applied = edits.filter(e => e.enabled !== false).length
  // A legacy In place edit strips the travel and clears `rootMotion` when the clip resolves, so while one is
  // on the stack the choice below would not take effect.
  const bakedInPlace = edits.some(e => e.kind === 'inPlace' && e.enabled !== false)
  const rootMode: RootMode = clip?.rootMotion && !bakedInPlace ? 'character' : 'mesh'
  // Cleo Creator rewrites its clips on every sync and keeps only their events, so nothing else is offered.
  const locked = creatorManaged || bakedInPlace

  const setRootMode = (mode: RootMode) => {
    if (!clip || !clipName || mode === rootMode) return
    editClip(asset.id, clipName, { rootMotion: mode === 'character' ? true : undefined }, 'Root motion')
  }
  const removeEdits = () => {
    if (clip && clipName) editClip(asset.id, clipName, { edits: undefined }, 'Remove legacy edits')
  }

  // Where this clip plays: the skeleton's animators that name it, and its blend spaces with a sample on it.
  const usedByAnimators = clipName ? animControllers.filter(c => (!rigId || c.rigId === rigId) && machineClipNames(c.machine).includes(clipName)) : []
  const usedByFields = clipName ? animationFields.filter(f => (!rigId || f.rigId === rigId) && f.samples.some(s => s.clipName === clipName)) : []
  const length = clip ? storedClipLength(clip) : 0
  const events = clip?.events?.length ?? 0

  return (
    <DocScope page='studio/animation' section='the-clip-player'>
      <div className='flex flex-col gap-2 p-2 text-ui'>
        <div className='flex flex-col gap-0.5'>
          <div className='flex items-center gap-2'>
            <span className='truncate text-ui-lg font-semibold text-fg' title={clipName ?? ''}>{clipName ?? 'No clip'}</span>
            {creatorManaged && (
              <span className='ml-auto shrink-0 rounded bg-accent/20 px-1.5 text-ui-xs text-accent-fg'
                title='Synced from Cleo Creator. Its events can be edited here; everything else is re-made by the next sync.'>Cleo Creator</span>
            )}
          </div>
          <span className={hintClass}>
            {length > 0 ? `${length.toFixed(2)} s` : ''}{events ? ` · ${events} event${events === 1 ? '' : 's'}` : ''}
            {asset.name !== clipName ? ` · in ${asset.name}` : ''}
          </span>
          {clip && edits.length > 0 && (
            <div className='mt-1 flex items-center gap-2 text-ui-sm text-muted'>
              <span className='flex-1' title={edits.map(e => e.kind).join(', ')}>
                {applied} legacy edit{applied === 1 ? '' : 's'} applied
              </span>
              <Button size='sm' variant='subtle' className='px-1.5 py-0' disabled={creatorManaged}
                title='Play the clip as it was imported, without its old edit stack'
                onClick={removeEdits}>Remove</Button>
            </div>
          )}
        </div>

        {characters.length > 1 && (
          <label className='flex items-center gap-2 text-ui-sm text-muted'>
            <span className='shrink-0'>Shown on</span>
            <Select className='min-w-0 flex-1' value={previewId ?? ''}
              onChange={e => setClipPreviewModel(activeTab.id, e.target.value)}
              title='Which character on this skeleton to preview the clip on'>
              {characters.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
            </Select>
          </label>
        )}

        {clip && (
          <Collapsable title='Root motion'>
            <SegmentedControl<RootMode>
              className='flex w-full flex-col items-stretch' itemClassName='justify-start'
              value={rootMode} onChange={setRootMode}
              options={[
                { value: 'mesh', label: 'Leave in the clip', doc: 'studio/animation#root-motion::Leave in the clip', disabled: locked },
                { value: 'character', label: 'Drive the character', doc: 'studio/animation#root-motion::Drive the character', disabled: locked },
              ]} />
            {bakedInPlace && <Hint>A legacy In place edit removes this clip’s travel. Remove the legacy edits to choose.</Hint>}
          </Collapsable>
        )}

        {clip && (
          <Collapsable title='Used by'>
            <div className='flex flex-col gap-0.5'>
              {usedByAnimators.map(c => (
                <button key={c.id} type='button' className='truncate rounded px-1.5 py-0.5 text-left text-ui-sm text-fg hover:bg-control'
                  title={`Open the animator ${c.name}`} onClick={() => openAnimController(c.id)}>Animator · {c.name}</button>
              ))}
              {usedByFields.map(f => (
                <button key={f.id} type='button' className='truncate rounded px-1.5 py-0.5 text-left text-ui-sm text-fg hover:bg-control'
                  title={`Open the blend space ${f.name}`} onClick={() => enterAnimationFieldEditor(f.id)}>Blend space · {f.name}</button>
              ))}
              {!usedByAnimators.length && !usedByFields.length && (
                <p className={hintClass}>Nothing on this skeleton plays it yet. Drag it from the Clips list onto an animator’s graph or a blend space’s plot.</p>
              )}
            </div>
          </Collapsable>
        )}

        {clip && !creatorManaged && <ExtractClipSection asset={asset} clip={clip} length={length} />}

        <Hint>Events and foot-lock windows are on the Timeline below. Motion is authored in Cleo Creator ▸ Motion.</Hint>
      </div>
    </DocScope>
  )
}
