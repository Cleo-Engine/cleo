import { useEffect, useState } from 'react'
import { AudioManager, Surfaces, stepLevel, surfaceLibrary, FootstepsNode } from 'cleo'
import type { SurfaceData } from 'cleo'
import { vec3 } from 'gl-matrix'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { DocScope, FunctionPlot, PlayIcon, ICON_CATEGORY_TEXT } from '@cleo/app-kit/ui'
import { useCleoEngine } from '../../EngineContext'
import { FootstepsIcon } from '../sectionIcons'
import DeclaredSections, { useNodeTick } from '../../properties/DeclaredSections'

// The Footsteps inspector: its rows are its declared properties (src/properties/effects.ts, documented in
// surfaces.md › Footsteps); this adds the pace's level drawn (draggable at its full pace), the surface under it, and a
// step to hear it with. While the application plays the header shows the surface the last step was on.

/** The surface under a node now, as a step would find it: a ray down through the scene, else the landscape and default. */
function surfaceUnder(node: FootstepsNode): SurfaceData | null {
  const p = node.worldPosition
  const physics = (node.scene as unknown as { physics?: { raycast(from: vec3, to: vec3): { point: vec3; node: unknown } | null } } | null)?.physics
  const hit = physics?.raycast(vec3.fromValues(p[0], p[1] + 0.5, p[2]), vec3.fromValues(p[0], p[1] - node.rayLength, p[2])) ?? null
  const id = hit ? Surfaces.at(hit.point, { scene: node.scene, hit: hit.node as never })?.id : Surfaces.at(p, { scene: node.scene })?.id
  const fallback = node.fallbackSurface
  for (const candidate of [id === surfaceLibrary.defaultId ? null : id, fallback, surfaceLibrary.defaultId]) {
    const s = surfaceLibrary.get(candidate)
    if (s?.footsteps) return s
  }
  return null
}

export default function FootstepsEditor(props: { node: FootstepsNode }) {
  const { isPlayMode, eventEmitter } = useCleoEngine()
  useNodeTick(props.node)
  const node = props.node
  const [, force] = useState(0)

  // While playing, the surface the last step was on: polled, since steps happen without telling anyone.
  const [last, setLast] = useState<string | null>(null)
  useEffect(() => {
    if (!isPlayMode) { setLast(null); return }
    const id = window.setInterval(() => setLast(node.lastSurface?.name ?? null), 250)
    return () => window.clearInterval(id)
  }, [isPlayMode, node])

  const under = surfaceUnder(node)
  const step = () => {
    const s = under
    if (!s?.footsteps) return
    const level = stepLevel(node.fullSpeed * 0.6, node.quietVolume, node.fullSpeed) * node.volume
    AudioManager.Instance.playAt(s.footsteps.sampleId, null, {
      slice: s.footsteps.slice, volume: Math.min(1, level * Math.pow(10, s.footsteps.volume / 20)),
      pitchVariation: s.footsteps.pitchVariation, volumeVariation: s.footsteps.volumeVariation,
    })
  }

  return (
    <DocScope page='studio/surfaces' section='footsteps-node'>
      <Collapsable title='Footsteps' doc='studio/surfaces#footsteps-node' icon={<FootstepsIcon />} iconClassName={ICON_CATEGORY_TEXT.audio} persistKey='footstepsEditor'
        right={isPlayMode && last ? <span className='text-ui-xs text-highlight' title='The surface the last step was on'>{last}</span> : undefined}>
        <div className='w-full p-2 flex flex-col gap-2'>
          <div className='flex items-center gap-2'>
            <button type='button' className='rounded border border-border px-2 py-1 text-dim hover:text-fg disabled:opacity-40'
              disabled={!under} title={under ? `Hear a step on ${under.name}` : 'No surface under it makes a footstep sound'} onClick={step}>
              <span className='block h-3.5 w-3.5'><PlayIcon /></span>
            </button>
            <span className='min-w-0 truncate text-ui-xs text-dim' title='The surface a step here is on'>{under ? under.name : 'no surface'}</span>
          </div>
          {/* A step's level against the pace: quiet at a standstill, full at its full pace (drag it). */}
          <FunctionPlot height={60}
            x={{ min: 0, max: Math.max(8, node.fullSpeed * 1.5), ticks: [0, node.fullSpeed], format: v => `${+v.toFixed(1)}` }}
            y={{ min: 0, max: 1, ticks: [0, 0.5, 1], format: v => `${Math.round(v * 100)}%` }}
            series={[{ fn: s => stepLevel(s, node.quietVolume, node.fullSpeed) * node.volume, fill: true, colorToken: '--highlight' }]}
            handles={[{ x: node.fullSpeed, label: 'Full at', min: 0.1, max: 15, onChange: (x, final) => {
              node.fullSpeed = Math.round(x * 10) / 10
              force(v => v + 1)
              if (final) eventEmitter.emit('SCENE_CHANGED', { kind: 'component', node })
            } }]} />
          <DeclaredSections node={node} />
        </div>
      </Collapsable>
    </DocScope>
  )
}
