import { useEffect } from 'react'
import { PhysicalCameraNode, rigOfCamera } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { Hint, ICON_CATEGORY_TEXT } from '@cleo/app-kit/ui'
import DeclaredSections, { useNodeTick } from '../../properties/DeclaredSections'
import { CameraIcon } from '../sectionIcons'
import { CameraOutputNotes, PostChainList } from './CameraEditor'

// The Physical Camera's card: its sensor, lens, focus, exposure and processing, every row a real camera's setting
// (src/properties/cameras.ts), then the post chain every camera has. Documented under docs/studio/node-inspector.md
// "Physical Camera".

export default function PhysicalCameraEditor(props: { node: PhysicalCameraNode }) {
  const bump = useNodeTick(props.node)
  // The light meter and the angle of view follow the picture (the meter reads it, the screen's shape frames it):
  // re-read them a few times a second rather than on every frame.
  useEffect(() => {
    const timer = setInterval(bump, 500)
    return () => clearInterval(timer)
  }, [bump])
  const rig = rigOfCamera(props.node)
  return (
    <>
      <Collapsable title='Physical Camera' icon={<CameraIcon />} iconClassName={ICON_CATEGORY_TEXT.cinematics} persistKey='physicalCamera' defaultOpen>
        <div className='w-full p-2'>
          {rig?.fovEnabled && <Hint className='mb-1'>The Camera Rig controls the field of view: it zooms this lens.</Hint>}
          <DeclaredSections node={props.node} of={PhysicalCameraNode} />
          <CameraOutputNotes node={props.node} onChange={bump} />
        </div>
      </Collapsable>
      <PostChainList node={props.node} />
    </>
  )
}
