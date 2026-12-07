import { SpriteNode } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { useEventBus } from '../../EventBusContext'
import { Hint, PropertyTable } from '@cleo/app-kit/ui'
import { AppearanceIcon } from '../sectionIcons'
import FollowLightRows from './FollowLightRows'
import { DeclaredSection, useNodeTick } from '../../properties/DeclaredSections'

// Tint, opacity, blending and the rest for any sprite (a static one, an animated one, a parallax layer): the
// Appearance rows SpriteNode declares (src/properties/sprites.ts), the pivot with its nine points and the Flip row
// drawn as the sprite's row groups (sprites/spriteRows.tsx), and Follow Light (the lights near the sprite, by name)
// after the exposure. A sprite's image comes from its tileset, not a material.

const LIGHTING_HINT = {
  sixWay: 'Lit by the tileset\'s six-way lightmaps: the sun, its shadows and nearby lights relight it from their direction.',
  surface: 'Lit as a surface by the tileset\'s normal map (and ORM map): diffuse and highlights from the scene\'s lights.',
  flat: 'Lit flat: the tileset has no lighting maps (Tileset editor > Lighting maps), so it is shaded as a card facing the camera.',
} as const

const UP_TO_FOLLOW_LIGHT = [
  'sprite.tint', 'sprite.opacity', 'sprite.blend', 'sprite.sortingOrder', 'sprite.pivot', 'sprite.flipX', 'sprite.flipY',
  'sprite.lit', 'sprite.receivesShadows', 'sprite.shadowIntensity', 'sprite.exposureWeight',
]

export default function SpriteAppearance(props: { node: SpriteNode }) {
  const eventEmitter = useEventBus()
  useNodeTick(props.node)
  const sprite = props.node.sprite
  const changed = () => eventEmitter.emit('SCENE_CHANGED', { kind: 'component', node: props.node })
  const part = (keys: readonly string[] | undefined, skip?: readonly string[]) =>
    <DeclaredSection node={props.node} of={SpriteNode} title='Appearance' bare keys={keys} skip={skip} />

  return (
    <Collapsable title='Appearance' icon={<AppearanceIcon />} persistKey='spriteAppearance'>
      <div className='w-full p-2'>
        {part(UP_TO_FOLLOW_LIGHT)}
        <PropertyTable columns={['45%', '55%']}>
          <FollowLightRows node={props.node} target={sprite} onChange={changed} />
        </PropertyTable>
        {part(undefined, UP_TO_FOLLOW_LIGHT)}
        {sprite.lit && (
          // How it is lit is the tileset's (Tileset editor > Lighting maps), so every sprite from it agrees.
          <Hint>{LIGHTING_HINT[props.node.tileset?.lighting ?? 'flat']}</Hint>
        )}
        {!sprite.lit && (props.node.scene?.lightOccluders2D.size ?? 0) > 0 && (
          // The question an unlit character under a Light Occluder 2D raises: why does the shadow pass it by?
          <Hint>Unlit: drawn as painted, so the scene's lights and the Light Occluder 2Ds' shadows pass it by. Turn on Lit for both.</Hint>
        )}
        {(props.node.tileset?.overdrive ?? 1) !== 1 && (
          // Read-only: overdrive belongs to the tileset (Tileset editor > Atlas), so every sprite from it agrees.
          <Hint>Overdrive ×{props.node.tileset!.overdrive} from the tileset: this sprite glows through bloom.</Hint>
        )}
      </div>
    </Collapsable>
  )
}
