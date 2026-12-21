import { useEffect, useState } from 'react'
import { CharacterBody2DNode, Body2DNode, ControllerNode, LOCOMOTION_2D_DEFAULTS, MathUtils, jumpPhysics, CHARACTER_BODY_2D_PRESETS, BODY_2D_PRESETS } from 'cleo'
import type { Body2DMovement, Shape2DNode } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { Button, DocScope, SectionTitle, Hint, PresetMenu, ICON_CATEGORY_TEXT } from '@cleo/app-kit/ui'
import { useEventBus } from '../../EventBusContext'
import { usePlayback } from '../../PlaybackContext'
import { CharacterIcon, PhysicsIcon } from '../sectionIcons'
import DeclaredSections, { DeclaredSection, useNodeTick } from '../../properties/DeclaredSections'
import { AlphaIcon } from '../../tileset/TileShapeEditor'
import { atlasPixels } from '../../tileset/emptyTiles'
import { textureImage } from '../../../utils/textureReady'
import { colliderPointsFromSprite, outlineSpriteFor, uvPixelRect } from '../../../utils/spriteOutline'

// The inspectors of the 2D physics nodes (src/physics2d): a character body (its generic walking, flying and
// jumping, and who drives it) and a collider (a box, circle, capsule or convex polygon). A 2D trigger is a Trigger node in a 2D scene (TriggerEditor).
// Documented with the rest of 2D (docs/studio/tilemap-2d.md).

function useNodeEdit(node: unknown): () => void {
  const eventEmitter = useEventBus()
  const [, setVersion] = useState(0)
  useEffect(() => { setVersion(v => v + 1) }, [node])
  return () => {
    setVersion(v => v + 1)
    eventEmitter.emit('SCENE_CHANGED', { kind: 'component', node })
  }
}

export function CharacterBody2DEditor(props: { node: CharacterBody2DNode }) {
  const n = props.node
  const changed = useNodeEdit(n)
  useNodeTick(n)   // the lines under the rows follow them
  const { gravity, jumpSpeed } = jumpPhysics(n)
  return (
    <DocScope page='studio/tilemap-2d'>
      <Collapsable title='Character Body 2D' icon={<CharacterIcon />} iconClassName={ICON_CATEGORY_TEXT.twoD} persistKey='node.characterBody2D' defaultOpen
        right={<PresetMenu presets={CHARACTER_BODY_2D_PRESETS} onApply={p => { n.applyPreset(p); changed() }}
          title='How it moves: platformer, top-down or flyer. Its box, layer and driver stay yours' />}>
        <div className='w-full p-2'>
          <DeclaredSection node={n} title='' />
          <SectionTitle title='Driven by' className='mt-3 mb-1' />
          <DrivenBy body={n} changed={changed} />
          <DeclaredSection node={n} title='Movement' />
          <DeclaredSection node={n} title='Jump'>
            <Hint className='mt-1'>
              Gravity {gravity.toFixed(1)} u/s², launch {jumpSpeed.toFixed(1)} u/s. Defaults: a {LOCOMOTION_2D_DEFAULTS.jumpHeight}-unit jump in {LOCOMOTION_2D_DEFAULTS.jumpTimeToApex} s.
            </Hint>
          </DeclaredSection>
          <DeclaredSection node={n} title='Advanced' />
          <Hint className='mt-1'>
            A dash, a double jump or a wall jump is the application’s own: write it in the body’s script, in onMove2D.
          </Hint>
          <LiveReadout body={n} />
        </div>
      </Collapsable>
    </DocScope>
  )
}

/**
 * Who drives the body: the controller controlling it, by name, or a choice to add one -- a Player
 * Controller reading Move and Jump, or an AI Controller -- as its last child, controlling it.
 */
function DrivenBy(props: { body: CharacterBody2DNode, changed: () => void }) {
  const { body } = props
  const driver = body.controller ?? findChildController(body)
  const add = (source: 'player' | 'ai') => {
    const c = new ControllerNode(source === 'player' ? 'Player Controller' : 'AI Controller')
    c.controlSource = source
    c.aimSource = 'world'
    c.driveAimTarget = false
    c.lookAction = ''
    c.sprintAction = ''
    c.crouchAction = ''
    body.addChild(c) // emits the structural SCENE_CHANGED (and its undo step) itself
    c.control(body)
    props.changed()
  }
  if (driver) {
    const source = driver.controlSource === 'player' ? 'player input' : driver.controlSource === 'ai' ? 'AI' : 'none'
    return <Hint className='mb-1'>{driver.name} ({source})</Hint>
  }
  return (
    <div className='flex gap-1 mb-1'>
      <Button size='sm' variant='subtle' onClick={() => add('player')}>Add Player Controller</Button>
      <Button size='sm' variant='subtle' onClick={() => add('ai')}>Add AI Controller</Button>
    </div>
  )
}

/** A controller under the body that names it, before its first think has resolved the control. */
function findChildController(body: CharacterBody2DNode): ControllerNode | null {
  for (const child of body.children)
    if (child instanceof ControllerNode && child.controlledId === body.id) return child
  return null
}

/** Speed, contacts and jumping while playing: the numbers a state machine reads. */
function LiveReadout({ body }: { body: CharacterBody2DNode }) {
  const { isPlayMode } = usePlayback()
  const [, tick] = useState(0)
  useEffect(() => {
    if (!isPlayMode) return
    let raf = 0
    const loop = () => { tick(v => v + 1); raf = requestAnimationFrame(loop) }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [isPlayMode])
  if (!isPlayMode) return null
  const v = body.velocity2D
  return (
    <Hint className='mt-1 font-mono'>
      v ({v[0].toFixed(1)}, {v[1].toFixed(1)}) · {body.isGrounded ? 'grounded' : 'air'}{body.onWall ? ' · wall' : ''}{body.isJumping ? ' · jumping' : ''}
    </Hint>
  )
}

const _uv = new Float32Array(4)

/**
 * A polygon Collider 2D's (or Light Occluder 2D's) corners read from the sprite it carries, sits on or sits beside; false
 * when none can be read.
 */
export function outlineFromSprite(n: Shape2DNode): boolean {
  const sprite = outlineSpriteFor(n)
  const tileset = sprite?.sprite?.tileset
  const image = tileset?.textureId ? textureImage(tileset.textureId) : null
  const pixels = image ? atlasPixels(image) : null
  if (!sprite || !pixels) return false
  sprite.uvRectInto(_uv)
  const quad = { size: sprite.sprite.quadSize(sprite.currentTile, [1, 1]), pivot: sprite.sprite.drawnPivot, flipX: sprite.flipX, flipY: sprite.flipY }
  const points = colliderPointsFromSprite(pixels, uvPixelRect(_uv, pixels.width, pixels.height), quad, sprite.worldTransform, n.worldTransform)
  if (!points) return false
  n.points = points
  return true
}

/** What bodies meet: the outline's word, and a fold in a polygon's corners. */
function shapeHint(n: Body2DNode): string {
  if (n.mass > 0 && !n.isShaped) return 'It falls, and what is under it falls with it.'
  if (!n.isShaped) return 'Move it and it carries what stands on it: a moving platform, a lift.'
  if (n.shape === 'polygon' && n.points.length >= 6 && !MathUtils.isConvexPolygon(n.points)) {
    return 'The corners fold inward: bodies meet the shape around them (its hull).'
  }
  return 'Bodies stand on its outline and walk its slopes; it turns and scales with its node and carries what stands on it. Only a box falls.'
}

export function Body2DEditor(props: { node: Body2DNode }) {
  const n = props.node
  const changed = useNodeEdit(n)
  useNodeTick(n)   // the lines under the rows follow them
  const sprite = n.shape === 'polygon' ? outlineSpriteFor(n) : null
  return (
    <DocScope page='studio/tilemap-2d'>
      <Collapsable title='Collider 2D' icon={<PhysicsIcon />} iconClassName={ICON_CATEGORY_TEXT.twoD} persistKey='node.body2D' defaultOpen
        right={<PresetMenu presets={BODY_2D_PRESETS} onApply={p => { n.applyPreset(p); changed() }}
          title='What it is: a platform, a one-way ledge or a crate. Its layers stay yours' />}>
        <div className='w-full p-2'>
          <DeclaredSections node={n} />
          {n.shape === 'polygon' && (
            <div className='mt-1 flex gap-0.5'>
              <Button variant='ghost' size='icon' className='h-6 w-6 p-0.5' disabled={!sprite}
                title={sprite
                  ? `From sprite: the outline around ${sprite.name}'s opaque pixels`
                  : 'From sprite: give the collider a sprite to read, as a child, its parent or beside it'}
                onClick={() => { if (outlineFromSprite(n)) changed() }}>
                <AlphaIcon />
              </Button>
            </div>
          )}
          <Hint className='mt-1'>{shapeHint(n)}</Hint>
        </div>
      </Collapsable>
    </DocScope>
  )
}
