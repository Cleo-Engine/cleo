import { Camera2DNode, Room2DNode, ParallaxLayerNode, CAMERA_2D_PRESETS } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { DocScope, Hint, PresetMenu, ICON_CATEGORY_TEXT } from '@cleo/app-kit/ui'
import { useEventBus } from '../../EventBusContext'
import { useNodeTick } from '../../properties/DeclaredSections'
import { CameraIcon, SpriteIcon } from '../sectionIcons'
import SpriteEditor from './SpriteEditor'
import { CameraOutputNotes, PostChainList } from './CameraEditor'
import DeclaredSections from '../../properties/DeclaredSections'

// The inspectors of the 2D nodes: the 2D camera, a room of a 2D world, and a parallax backdrop. Their rows
// are the nodes' declared properties (src/properties/twoD.ts), documented with the rest of 2D
// (docs/studio/tilemap-2d.md).

export function Camera2DEditor(props: { node: Camera2DNode }) {
  const eventEmitter = useEventBus()
  const bump = useNodeTick(props.node)   // the rows follow a preset
  return (
    <>
    <DocScope page='studio/tilemap-2d'>
      <Collapsable title='Camera 2D' icon={<CameraIcon />} iconClassName={ICON_CATEGORY_TEXT.twoD} persistKey='node.camera2D' defaultOpen
        right={<PresetMenu presets={CAMERA_2D_PRESETS} onApply={p => {
          props.node.applyPreset(p)
          eventEmitter.emit('SCENE_CHANGED', { kind: 'component', node: props.node })
        }} title='How it follows: platformer, top-down or one room at a time. Its target, pixels and resolution stay yours' />}>
        <div className='w-full p-2'>
          <DeclaredSections node={props.node} of={Camera2DNode} />
          <CameraOutputNotes node={props.node} onChange={bump} />
          <Hint className='mt-1'>It takes over in Play. Studio's view stays your own; the frame drawn here is the reference resolution, and the card in the corner is what the camera shows.</Hint>
        </div>
      </Collapsable>
    </DocScope>
    <PostChainList node={props.node} />
    </>
  )
}

export function Room2DEditor(props: { node: Room2DNode }) {
  return (
    <DocScope page='studio/tilemap-2d'>
      <Collapsable title='Room' icon={<CameraIcon />} iconClassName={ICON_CATEGORY_TEXT.twoD} persistKey='node.room2D' defaultOpen>
        <div className='w-full p-2'>
          <DeclaredSections node={props.node} of={Room2DNode} />
        </div>
      </Collapsable>
    </DocScope>
  )
}

export function ParallaxLayerEditor(props: { node: ParallaxLayerNode }) {
  return (
    <>
      <DocScope page='studio/tilemap-2d'>
        <Collapsable title='Parallax Layer' icon={<SpriteIcon />} iconClassName={ICON_CATEGORY_TEXT.twoD} persistKey='node.parallaxLayer' defaultOpen>
          <div className='w-full p-2'>
            <DeclaredSections node={props.node} of={ParallaxLayerNode} />
            <Hint className='mt-1'>Repeats when its tileset is the one image (a background imported as its own tileset).</Hint>
          </div>
        </Collapsable>
      </DocScope>
      <SpriteEditor node={props.node} />
    </>
  )
}
