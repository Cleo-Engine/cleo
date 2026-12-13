import { useEffect, useState } from 'react'
import { AudioManager, ReverbZoneNode } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { DocScope, FunctionPlot, ICON_CATEGORY_TEXT } from '@cleo/app-kit/ui'
import { useCleoEngine } from '../../EngineContext'
import { ReverbZoneIcon } from '../sectionIcons'
import DeclaredSections, { useNodeTick } from '../../properties/DeclaredSections'

// The Reverb Zone inspector: the place it sounds like (a preset, or its own decay, pre-delay, damping and level), the
// mixer snapshot laid over the mix inside it, and its box. Its rows are its declared properties (src/properties/
// effects.ts); this adds the tail it rings with, drawn, and how strongly the listener is inside it while playing.

export default function ReverbZoneEditor(props: { node: ReverbZoneNode }) {
  const { isPlayMode } = useCleoEngine()
  useNodeTick(props.node)
  const node = props.node
  const decay = node.decay
  const wet = node.wet

  // How far inside the listener is: polled, since the listener moves without telling anyone.
  const [weight, setWeight] = useState(0)
  useEffect(() => {
    if (!isPlayMode) { setWeight(0); return }
    const poll = () => setWeight(node.weightAt(AudioManager.Instance.listenerPosition as never))
    poll()
    const id = window.setInterval(poll, 250)
    return () => window.clearInterval(id)
  }, [isPlayMode, node])

  return (
    <DocScope page='studio/audio' section='reverb-zones'>
      <Collapsable title='Reverb Zone' doc='studio/audio#reverb-zones' icon={<ReverbZoneIcon />} iconClassName={ICON_CATEGORY_TEXT.audio} persistKey='reverbZoneEditor'
        right={isPlayMode ? <span className='text-ui-xs tabular-nums text-highlight' title='How far inside the listener is'>{Math.round(weight * 100)}%</span> : undefined}>
        <div className='w-full p-2 flex flex-col gap-2'>
          {/* The tail: how the level falls over the decay, from the pre-delay on. */}
          <FunctionPlot height={70}
            x={{ min: 0, max: Math.max(1, decay * 1.1), ticks: [0, node.preDelay, decay].filter((v, i, a) => a.indexOf(v) === i),
                 format: v => (v < 1 ? `${Math.round(v * 1000)} ms` : `${+v.toFixed(1)} s`) }}
            y={{ min: -60, max: Math.max(0, wet + 3), ticks: [-48, -24, 0], format: v => `${v}` }}
            series={[{ fn: t => (t < node.preDelay ? -60 : wet + 20 * Math.log10(Math.max(1e-4, Math.pow(1 - Math.min(1, (t - node.preDelay) / decay), 3)))), fill: true, colorToken: '--highlight' }]} />
          <DeclaredSections node={node} />
        </div>
      </Collapsable>
    </DocScope>
  )
}
