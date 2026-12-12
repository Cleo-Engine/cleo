import { useEffect, useRef, useState } from 'react'
import type { Node } from 'cleo'
import { STANDARD_FACE_ID } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { Button, ComboSelect, Field, Hint } from '@cleo/app-kit/ui'
import { ExternalLinkIcon } from '@cleo/app-kit/ui/icons'
import { useCleoEngine } from '../EngineContext'
import { useHistory } from '../HistoryContext'
import { morphModelsOf, morphNamesOf } from '../morphs/morphRows'
import { buildFaceAsset } from '../../utils/faces'
import { rigFaceOf } from './faceAssets'
import { skeletonsUnder } from './faceBones'

// The Model tab's Face: which face this model's morphs follow (a face asset, shared by every head made with the same
// morph names). Saved with the model; a placed copy's Face node set to Automatic uses it. With none, the model
// follows its skeleton's default face, else the Standard face made from its morph names. The face itself is built
// and tried in its own tab. Shown for a model with morphs or a skeleton.
export default function ModelFaceField(props: { rigId?: string }) {
  const { modelSession, editorScene, eventEmitter, faces, addFace, enterFaceEditor, rigs } = useCleoEngine()
  const { push } = useHistory()
  const rootId = modelSession?.levelIds[0]
  const root: Node | null = (rootId ? editorScene?.getNodeById(rootId) : null) ?? null
  const [, setVersion] = useState(0)
  const seen = useRef<string | null>(null)
  seen.current = root?.faceAsset ?? null
  useEffect(() => {
    const onChange = () => { if ((root?.faceAsset ?? null) !== seen.current) setVersion(v => v + 1) }
    eventEmitter.on('SCENE_CHANGED', onChange)
    return () => { eventEmitter.off('SCENE_CHANGED', onChange) }
  }, [eventEmitter, root])

  if (!root) return null
  const morphNames = morphNamesOf(morphModelsOf(root))
  if (!morphNames.length && !skeletonsUnder(root).length) return null
  const rigFace = rigFaceOf(rigs.find(r => r.id === props.rigId))
  const rigFaceName = rigFace ? faces.find(f => f.id === rigFace)?.name : undefined
  const link = root.faceAsset
  const fallback = rigFaceName ? `Skeleton's (${rigFaceName})` : 'Standard (from its morph names)'
  const choices = [{ value: '', label: fallback }, ...faces.map(f => ({ value: f.id, label: f.name }))]
  const used = link ?? rigFace ?? STANDARD_FACE_ID
  const openable = used !== STANDARD_FACE_ID && faces.some(f => f.id === used)

  const setLink = (next: string | null, label: string) => {
    const before = root.faceAsset
    const set = (v: string | null) => {
      root.faceAsset = v
      eventEmitter.emit('SCENE_CHANGED', { kind: 'component', node: root })
      setVersion(x => x + 1)
    }
    set(next)
    push({ label, undo: () => set(before), redo: () => set(next) })
  }
  const create = () => {
    const face = buildFaceAsset(`${root.name} Face`, morphNames)
    addFace(face)
    setLink(face.id, 'New face')
    enterFaceEditor(face.id)
  }

  return (
    <Collapsable title='Face' doc='studio/faces#models-and-skeletons'>
      <div className='p-2 space-y-1.5'>
        <Field label='Face' doc='studio/faces#models-and-skeletons::Face' as='div'>
          <div className='flex items-center gap-1 min-w-0'>
            <ComboSelect className='flex-1 min-w-0' value={link ?? ''} choices={choices} noun='face' allowEmpty={false} allowCustom={false}
                         title="The face this model's morphs follow" onChange={v => setLink(v || null, 'Face')} />
            <Button size='icon' variant='ghost' disabled={!openable} title='Open the face' onClick={() => openable && enterFaceEditor(used)}>
              <span className='block w-3.5 h-3.5'><ExternalLinkIcon /></span>
            </Button>
          </div>
        </Field>
        {morphNames.length > 0 && (
          <div className='flex items-center gap-1'>
            <Button size='sm' variant='subtle' title="A new face made from this model's morph names, opened in its tab" onClick={create}>New face from its morphs</Button>
          </div>
        )}
        {!link && <Hint>Its placed copies follow {rigFaceName ? "its skeleton's face" : 'the Standard face, made from its morph names'}.</Hint>}
      </div>
    </Collapsable>
  )
}
