import { useEffect, useState } from 'react'
import { MathUtils, type LightOccluder2DNode } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { Button, DocScope, Hint, ICON_CATEGORY_TEXT } from '@cleo/app-kit/ui'
import { useEventBus } from '../../EventBusContext'
import DeclaredSections, { useNodeTick } from '../../properties/DeclaredSections'
import { AlphaIcon } from '../../tileset/TileShapeEditor'
import { LightOccluder2DIcon } from '../../sceneInspector/nodeIcons'
import { outlineSpriteFor } from '../../../utils/spriteOutline'
import { outlineFromSprite } from './Physics2DEditors'

// The Light Occluder 2D's inspector: its outline, edited as a Collider 2D's is (the same rows, grips and From sprite),
// and whether its own area takes the light. Documented with the rest of 2D (docs/studio/tilemap-2d.md).

/** What its shadow does: the outline's word, and a fold in a polygon's corners. */
function occluderHint(n: LightOccluder2DNode): string {
  if (!n.enabled) return 'Switched off: it blocks no light.'
  if (n.shape === 'polygon' && n.points.length >= 6 && !MathUtils.isConvexPolygon(n.points)) {
    return 'The corners fold inward: its shadow comes from the shape around them (its hull).'
  }
  return n.insideLit
    ? 'Lights that Cast Shadows do not reach past it. What it covers takes the light: the shadow starts at its far side.'
    : 'Lights that Cast Shadows do not reach past it, nor into it: what it covers is in its shadow too.'
}

export default function LightOccluder2DEditor(props: { node: LightOccluder2DNode }) {
  const n = props.node
  const eventEmitter = useEventBus()
  const [, setVersion] = useState(0)
  useEffect(() => { setVersion(v => v + 1) }, [n])
  useNodeTick(n)
  const changed = () => {
    setVersion(v => v + 1)
    eventEmitter.emit('SCENE_CHANGED', { kind: 'component', node: n })
  }
  const sprite = n.shape === 'polygon' ? outlineSpriteFor(n) : null
  return (
    <DocScope page='studio/tilemap-2d'>
      <Collapsable title='Light Occluder 2D' icon={<LightOccluder2DIcon />} iconClassName={ICON_CATEGORY_TEXT.twoD} persistKey='node.lightOccluder2D' defaultOpen>
        <div className='w-full p-2'>
          <DeclaredSections node={n} />
          {n.shape === 'polygon' && (
            <div className='mt-1 flex gap-0.5'>
              <Button variant='ghost' size='icon' className='h-6 w-6 p-0.5' disabled={!sprite}
                title={sprite
                  ? `From sprite: the outline around ${sprite.name}'s opaque pixels`
                  : 'From sprite: give the occluder a sprite to read, as a child, its parent or beside it'}
                onClick={() => { if (outlineFromSprite(n)) changed() }}>
                <AlphaIcon />
              </Button>
            </div>
          )}
          <Hint className='mt-1'>{occluderHint(n)}</Hint>
        </div>
      </Collapsable>
    </DocScope>
  )
}
