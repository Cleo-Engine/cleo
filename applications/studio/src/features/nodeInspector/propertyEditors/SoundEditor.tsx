import { useEffect, useState } from 'react'
import { SoundNode, SOUND_FALLOFF_PRESETS, applyPreset, attenuationAt } from 'cleo'
import type { SoundFalloffPreset } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { ICON_CATEGORY_TEXT } from '@cleo/app-kit/ui'
import {
  DocScope, FunctionPlot, JOINED_DIVIDER_CLASS, JOINED_GROUP_CLASS, PlayIcon, PresetMenu, StopIcon, cn,
} from '@cleo/app-kit/ui'
import { LevelMeter, gainToDb } from '@cleo/app-kit/audio'
import { SoundIcon, FalloffIcon, VoicesIcon, OcclusionIcon, SoundAreaIcon } from '../sectionIcons'
import { useEventBus } from '../../EventBusContext'
import { useCleoEngine } from '../../EngineContext'
import { DeclaredSection, useNodeTick } from '../../properties/DeclaredSections'
import SoundSampleSlot from './SoundSampleSlot'

// The Sound node inspector: what this EMITTER does, never what the sample sounds like. Volume here is a level over
// the sample's own; loop points, effects and the bus live in the sample editor, through the pencil on the slot.
//
// Its rows are the engine's declarations (src/properties/effects.ts), documented in Audio › Sound nodes; this file
// adds the slot, the transport with a live meter, and the falloff drawn, with its distances dragged on the plot.

export default function SoundEditor(props: { node: SoundNode }) {
  const eventEmitter = useEventBus()
  const { isPlayMode } = useCleoEngine()
  useNodeTick(props.node)
  const node = props.node

  const changed = () => eventEmitter.emit('SCENE_CHANGED', { kind: 'component', node })
  const applyFalloffPreset = (p: SoundFalloffPreset) => {
    applyPreset(node, SOUND_FALLOFF_PRESETS, p)
    changed()
  }

  // Force a render after play/stop so the buttons reflect the node, which React cannot observe.
  const [, force] = useState(0)
  const transport = (fn: () => void) => { fn(); force(x => x + 1) }
  const voices = node.activeVoices

  return (
    <DocScope page='studio/audio' section='sound-nodes'>
      <Collapsable title='Sound' doc='studio/audio#sound-nodes' icon={<SoundIcon />} iconClassName={ICON_CATEGORY_TEXT.audio} persistKey='soundEditor'>
        <div className='w-full p-2 flex flex-col gap-2'>
          <SoundSampleSlot node={node} onChange={() => force(x => x + 1)} />

          <div className='flex items-center gap-2'>
            <div className={JOINED_GROUP_CLASS}>
              <button type='button' className='px-2 py-1 text-dim hover:text-fg' title='Audition this emitter (again while it sounds to hear the voices layer)'
                onClick={() => transport(() => (isPlayMode ? node.play() : node.audition()))}><span className='block h-3.5 w-3.5'><PlayIcon /></span></button>
              <button type='button' className={cn(JOINED_DIVIDER_CLASS, 'px-2 py-1 text-dim hover:text-fg')} title='Stop every voice'
                onClick={() => transport(() => node.stop())}><span className='block h-3.5 w-3.5'><StopIcon /></span></button>
            </div>
            <LevelMeter orientation='horizontal' className='h-2.5 min-w-0 flex-1' ticks={[0, -12, -24]}
              title='How loud it is where the listener is'
              read={() => (node.isPlaying ? { peakDb: gainToDb(node.level) } : null)} />
            <span className={cn('min-w-[2.5rem] rounded px-1 text-right text-ui-xs tabular-nums', voices > 0 ? 'text-highlight' : 'text-dim')}
              title={voices === 1 ? 'One voice going' : `${voices} voices going`}>
              {voices > 0 ? `${voices}×` : ''}
            </span>
          </div>

          <DeclaredSection node={node} title='' />
        </div>
      </Collapsable>

      {node.mode === 'spatial' && (
        <Collapsable title='Falloff' icon={<FalloffIcon />} persistKey='soundFalloff'
          right={<PresetMenu presets={SOUND_FALLOFF_PRESETS} onApply={applyFalloffPreset} title='Falloff presets' />}>
          <div className='w-full p-2 flex flex-col gap-2'>
            <FalloffPlot node={node} live={isPlayMode} onChange={() => { changed(); force(x => x + 1) }} />
            <DeclaredSection node={node} title='Falloff' bare />
          </div>
        </Collapsable>
      )}

      {/* Where an ambient sound is heard: the whole scene, or a box it fades in at the faces of. */}
      {node.mode === 'ambient' && (
        <Collapsable title='Area' icon={<SoundAreaIcon />} persistKey='soundArea'
          right={node.bounded && isPlayMode ? <AreaWeight node={node} /> : undefined}>
          <div className='w-full p-2 flex flex-col gap-2'>
            <DeclaredSection node={node} title='Area' bare />
          </div>
        </Collapsable>
      )}

      {/* Muffled through walls: a ray from the listener each few frames, through what stands still. */}
      {node.mode === 'spatial' && (
        <Collapsable title='Occlusion' icon={<OcclusionIcon />} persistKey='soundOcclusion'
          right={node.occlusion && isPlayMode ? <span className={cn('text-ui-xs', node.occluded > 0 ? 'text-warning' : 'text-dim')}
            title={node.occluded > 0 ? 'Blocked from the listener now' : 'Clear to the listener now'}>{node.occluded > 0 ? 'blocked' : 'clear'}</span> : undefined}>
          <div className='w-full p-2 flex flex-col gap-2'>
            <DeclaredSection node={node} title='Occlusion' bare />
          </div>
        </Collapsable>
      )}

      {/* How this emitter's plays share time: Play again while it sounds to hear them layer. */}
      <Collapsable title='Overlap' icon={<VoicesIcon />} persistKey='soundOverlap'>
        <div className='w-full p-2 flex flex-col gap-2'>
          <DeclaredSection node={node} title='Overlap' bare />
        </div>
      </Collapsable>
    </DocScope>
  )
}

/** How much of an ambient sound's area the listener hears now: polled, since the listener moves without telling anyone. */
function AreaWeight({ node }: { node: SoundNode }) {
  const [weight, setWeight] = useState(node.areaWeight)
  useEffect(() => {
    const id = window.setInterval(() => setWeight(node.areaWeight), 250)
    return () => window.clearInterval(id)
  }, [node])
  return <span className={cn('text-ui-xs tabular-nums', weight > 0 ? 'text-highlight' : 'text-dim')} title='How much of it the listener hears now'>{Math.round(weight * 100)}%</span>
}

/**
 * The attenuation curve from the emitter out past its maximum distance, drawn from `attenuationAt` — the formulae the
 * Web Audio panner implements — so what is plotted is what will be heard. Drag the two handles to move the reference
 * and maximum distances; while the application plays, a line marks where the listener is.
 */
function FalloffPlot({ node, live, onChange }: { node: SoundNode; live: boolean; onChange: () => void }) {
  const { distanceModel, refDistance, maxDistance, rolloffFactor } = node
  const span = Math.max(maxDistance * 1.15, refDistance * 2, 1)
  const ticks = [0, refDistance, maxDistance].filter((v, i, a) => a.indexOf(v) === i)
  return (
    <FunctionPlot height={110}
      x={{ min: 0, max: span, ticks, format: v => `${v < 10 ? +v.toFixed(1) : Math.round(v)} m` }}
      y={{ min: 0, max: 1, ticks: [0, 0.5, 1], format: v => `${Math.round(v * 100)}%` }}
      series={[{ fn: d => attenuationAt(d, distanceModel, refDistance, maxDistance, rolloffFactor), fill: true, colorToken: '--highlight' }]}
      handles={[
        { x: refDistance, label: `Reference: full volume within ${refDistance.toFixed(2)} m`, min: 0.01, max: maxDistance * 0.99,
          onChange: x => { node.refDistance = Math.max(0.01, x); onChange() } },
        { x: maxDistance, label: `Max: ${maxDistance.toFixed(1)} m`, min: refDistance * 1.01, max: Math.max(span * 2, 10),
          onChange: x => { node.maxDistance = Math.max(node.refDistance + 0.01, x); onChange() } },
      ]}
      marker={live ? () => node.listenerDistance : undefined}
      markerLabel={d => `${d.toFixed(1)} m`} />
  )
}
