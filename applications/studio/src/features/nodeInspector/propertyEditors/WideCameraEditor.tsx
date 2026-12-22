import { WideCameraNode, rigOfCamera } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { Hint, ICON_CATEGORY_TEXT } from '@cleo/app-kit/ui'
import DeclaredSections, { useNodeTick } from '../../properties/DeclaredSections'
import { CameraIcon } from '../sectionIcons'
import { CameraOutputNotes, PostChainList } from './CameraEditor'

// The Wide Camera's card: its projection, angles and Face Size (src/properties/cameras.ts), then the post chain every
// camera has. Documented under docs/studio/node-inspector.md "Wide Camera".

export default function WideCameraEditor(props: { node: WideCameraNode }) {
  const bump = useNodeTick(props.node)
  return (
    <>
      <Collapsable title='Wide Camera' icon={<CameraIcon />} iconClassName={ICON_CATEGORY_TEXT.cinematics} persistKey='wideCamera' defaultOpen>
        <div className='w-full p-2'>
          {rigOfCamera(props.node)?.fovEnabled && <Hint className='mb-1'>The Camera Rig's field of view does not apply: Angle sets this lens.</Hint>}
          <DeclaredSections node={props.node} of={WideCameraNode} />
          <CameraOutputNotes node={props.node} onChange={bump} size={props.node.projection === 'spherical' ? [1024, 512] : undefined} />
        </div>
      </Collapsable>
      <PostChainList node={props.node} />
      <Hint className='px-2 pb-1'>Depth of Field, God Rays and Lens Flare are left out of a Wide Camera's picture.</Hint>
    </>
  )
}
