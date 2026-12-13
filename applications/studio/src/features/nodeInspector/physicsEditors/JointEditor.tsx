import { useEffect, useRef, useState } from 'react'
import type { JointNode } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { DocScope, Hint, SectionTitle, cn, labelClass, ICON_CATEGORY_TEXT } from '@cleo/app-kit/ui'
import { useCleoEngine } from '../../EngineContext'
import { JointIcon } from '../sectionIcons'
import DeclaredSections from '../../properties/DeclaredSections'

// The Joint node's card (docs/studio/joints.md): its declared properties (src/properties/joints.ts), each type's own
// sections, what it is missing to join anything, and while Play runs what it reads.

export function JointEditor({ node }: { node: JointNode }) {
  const { eventEmitter, isPlayMode } = useCleoEngine()
  const own = node.collider
  const other = node.connectedId ? node.connected : null
  const otherCollider = other?.collider ?? null
  return (
    <DocScope page='studio/joints'>
      <Collapsable title='Joint' icon={<JointIcon />} iconClassName={ICON_CATEGORY_TEXT.physics} persistKey='node.joint' defaultOpen>
        <div className='w-full p-2'>
          {!own && <Hint className='mb-2'>Put it under a Collider: the body it moves.</Hint>}
          {node.connectedId && !other && <Hint className='mb-2'>Connected to a node that is not in the scene: it holds to the world.</Hint>}
          {other && !otherCollider && <Hint className='mb-2'>{other.name} is in no Collider: it has no body to hold.</Hint>}
          {own && otherCollider === own && <Hint className='mb-2'>Connected to its own Collider: it joins nothing.</Hint>}
          {own && !node.connectedId && <Hint className='mb-2'>Held to the world where it is when the scene starts.</Hint>}
          <DeclaredSections node={node} onChange={() => eventEmitter.emit('PHYSICS_CHANGED')} />
          <SectionTitle title='Live' className='mt-3 mb-1' />
          <LiveReadout node={node} live={isPlayMode} />
        </div>
      </Collapsable>
    </DocScope>
  )
}

/** Its angle or position, speed and load while Play runs, polled each frame. */
function LiveReadout({ node, live }: { node: JointNode; live: boolean }) {
  const [values, setValues] = useState({ angle: 0, displacement: 0, speed: 0, force: 0, torque: 0, broken: false, active: false })
  const frame = useRef(0)
  useEffect(() => {
    if (!live) return
    const tick = () => {
      setValues({
        angle: node.angle, displacement: node.displacement, speed: node.speed, force: node.force, torque: node.torque,
        broken: node.broken, active: !!node.joint?.active,
      })
      frame.current = requestAnimationFrame(tick)
    }
    frame.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame.current)
  }, [node, live])
  const row = (name: string, value: string) => (
    <div className='flex items-center gap-2 text-ui-sm font-mono'>
      <span className={cn(labelClass, 'w-[92px]')}>{name}</span>
      <span className='tabular-nums text-fg'>{value}</span>
    </div>
  )
  if (!live) return <p className='text-ui-sm text-muted'>Press Play to watch its angle, speed and load.</p>
  const sliding = node.jointType === 'slider' || node.jointType === 'distance' || (node.jointType === 'sixDof' && node.motorAxis < 3)
  return (
    <div className='flex flex-col gap-0.5'>
      {values.broken ? row('State', 'Broken') : row('State', values.active ? 'Holding' : 'Not built')}
      {sliding ? row(node.jointType === 'distance' ? 'Length' : 'Position', `${values.displacement.toFixed(3)} m`) : row('Angle', `${values.angle.toFixed(1)}°`)}
      {node.jointType !== 'fixed' && row('Speed', sliding ? `${values.speed.toFixed(2)} m/s` : `${values.speed.toFixed(0)}°/s`)}
      {row('Force', `${values.force.toFixed(0)} N`)}
      {node.jointType !== 'distance' && row('Torque', `${values.torque.toFixed(0)} N·m`)}
    </div>
  )
}
