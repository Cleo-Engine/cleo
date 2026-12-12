import { useMemo } from 'react'
import type { FaceProfile, Skin } from 'cleo'
import { mat4 } from 'gl-matrix'
import { useCleoEngine } from '../EngineContext'
import { useRig } from '../rig/RigContext'
import { Button, ComboSelect, Field, Hint, SectionTitle, Toggle } from '@cleo/app-kit/ui'
import { CloseIcon } from '@cleo/app-kit/ui/icons'
import { loadSkin, type StoredSkin } from '../../utils/animationAssets'
import { faceOfAsset } from './faceAssets'
import { faceBoneChoices } from './faceBones'
import { boundSlotsInOrder, parseFaceProfileOrNull, withLife } from './faceEdit'
import FaceLookControls from './FaceLookControls'

const toMat4 = (a: number[]) => {
  const m = mat4.create()
  for (let i = 0; i < 16 && i < a.length; i++) m[i] = a[i]
  return m
}

// The Skeleton part's Face: the skeleton's default face (RigAsset.face), which a model on it starts from when its
// morph names give none, and which a model's Face section can take ("Skeleton's face"). Taken from a model on the
// skeleton that has a face, or made the default from that model's Face section; its life and look are set here.
export default function RigFacePanel() {
  const { modelsOnRig } = useCleoEngine()
  const { asset, patch } = useRig()
  const skin = useMemo(() => (asset ? loadSkin(asset.skin as StoredSkin, toMat4) as Skin | null : null), [asset?.skin])
  if (!asset) return null
  const face = parseFaceProfileOrNull(asset.face)
  const withFaces = modelsOnRig(asset.id).filter(m => faceOfAsset(m))
  const choices = withFaces.map(m => ({ value: m.id, label: m.name }))
  const set = (next: FaceProfile | null) => {
    const { face: _old, ...rest } = asset
    patch(next ? { ...rest, face: JSON.parse(JSON.stringify(next)) } : rest)
  }
  const take = (modelId: string) => {
    const model = withFaces.find(m => m.id === modelId)
    const from = model ? faceOfAsset(model) : null
    if (from) set(from)
  }

  return (
    <div>
      <SectionTitle title='Face' className='mb-1' />
      {face ? (
        <div className='space-y-1'>
          <div className='flex items-center gap-1'>
            <Hint className='flex-1'>
              {`The default face of the models on this skeleton: ${boundSlotsInOrder(face).length} slots bound.`}
            </Hint>
            <Button size='icon' variant='ghost' title='Clear the default face (the models that took it keep theirs)' onClick={() => set(null)}>
              <span className='block w-3.5 h-3.5'><CloseIcon /></span>
            </Button>
          </div>
          <div className='flex items-center gap-1'>
            <Toggle label='Blink' doc='studio/models-and-materials#face::Blink' checked={face.life?.blink !== false}
                    onChange={v => set(withLife(face, 'blink', v))} />
            <Toggle label='Eye movement' doc='studio/models-and-materials#face::Eye movement' checked={face.life?.eyes !== false}
                    onChange={v => set(withLife(face, 'eyes', v))} />
          </div>
          <FaceLookControls profile={face} bones={faceBoneChoices(skin ? [skin] : [], face.bones)} onEdit={next => set(next)} />
          {choices.length > 0 && (
            <Field label='Take from' doc={false} as='div'>
              <ComboSelect value='' choices={choices} noun='model' allowEmpty={false} allowCustom={false}
                           title="Replace it with a model's face" onChange={take} />
            </Field>
          )}
        </div>
      ) : (
        <div className='space-y-1'>
          <Hint>
            {choices.length
              ? "No default face. Take one from a model on this skeleton: the models on it whose morph names give no face start from it."
              : "No default face, and no model on this skeleton has one: give a model a face in its Face section, then make it the skeleton's default there."}
          </Hint>
          {choices.length > 0 && (
            <Field label='Take from' doc={false} as='div'>
              <ComboSelect value='' choices={choices} noun='model' allowEmpty={false} allowCustom={false}
                           title="Take a model's face as the skeleton's default" onChange={take} />
            </Field>
          )}
        </div>
      )}
    </div>
  )
}
