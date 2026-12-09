import { useEffect, useMemo, useState } from 'react'
import type { RhythmNode } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { ComboSelect, DocScope } from '@cleo/app-kit/ui'
import { useEventBus } from '../../EventBusContext'
import { useCleoEngine } from '../../EngineContext'
import { RhythmIcon } from '../sectionIcons'
import DeclaredSections, { useNodeTick } from '../../properties/DeclaredSections'
import { usePickContext } from '../../properties/PropertyField'

// The Rhythm node inspector: which of its song's charts it plays, the input action each of the chart's lanes is
// played with, and how it judges (declared rows, documented in rhythm.md). While the game plays, the header shows the
// combo and the accuracy so far.

export default function RhythmNodeEditor(props: { node: RhythmNode }) {
  const node = props.node
  const eventEmitter = useEventBus()
  const { isPlayMode } = useCleoEngine()
  const pick = usePickContext()
  useNodeTick(node)
  const [, force] = useState(0)
  const changed = () => { eventEmitter.emit('SCENE_CHANGED', { kind: 'component', node }); force(v => v + 1) }

  const charts = node.music?.music.charts ?? []
  const chart = node.chartData
  const chartChoices = useMemo(() => charts.map(c => ({ value: c.id, label: c.name })), [charts])
  const actionChoices = useMemo(() => (pick.actions ?? []).map(value => ({ value })), [pick.actions])

  const setLane = (lane: number, action: string) => {
    const next = [...node.laneActions]
    while (next.length <= lane) next.push('')
    next[lane] = action
    while (next.length && !next[next.length - 1]) next.pop()
    node.laneActions = next
    changed()
  }

  // The header's readout while the game plays.
  const [score, setScore] = useState('')
  useEffect(() => {
    if (!isPlayMode) { setScore(''); return }
    const id = window.setInterval(() => {
      setScore(node.judged > 0 ? `${node.combo} · ${(node.accuracy * 100).toFixed(1)}%` : '')
    }, 100)
    return () => window.clearInterval(id)
  }, [isPlayMode, node])

  return (
    <DocScope page='studio/rhythm' section='the-rhythm-node'>
      <Collapsable title='Rhythm' doc='studio/rhythm#the-rhythm-node' icon={<RhythmIcon />} persistKey='rhythmNodeEditor'
        right={score ? <span className='text-ui-xs tabular-nums text-highlight' title='Combo and accuracy so far'>{score}</span> : undefined}>
        <div className='w-full p-2 flex flex-col gap-2'>
          <ComboSelect value={chart?.id ?? ''} choices={chartChoices} noun='chart' allowCustom={false}
            title='The chart it plays, among its song’s (the first when none is chosen)'
            onChange={v => { node.chart = v; changed() }} />
          {chart && chart.lanes.length > 0 && (
            <div className='grid grid-cols-[minmax(0,5rem)_minmax(0,1fr)] items-center gap-x-2 gap-y-1'>
              {chart.lanes.map((lane, i) => (
                <LaneRow key={lane.id} name={lane.name} value={node.laneActions[i] ?? ''} choices={actionChoices}
                  onChange={v => setLane(i, v)} />
              ))}
            </div>
          )}
          <DeclaredSections node={node} onChange={changed} />
        </div>
      </Collapsable>
    </DocScope>
  )
}

function LaneRow(props: { name: string; value: string; choices: { value: string }[]; onChange: (v: string) => void }) {
  return (
    <>
      <span className='truncate text-ui-xs text-dim' title={`The input action ${props.name} is played with`}>{props.name}</span>
      <ComboSelect value={props.value} choices={props.choices} noun='input action' allowCustom onChange={props.onChange}
        title={`The input action ${props.name} is played with`} />
    </>
  )
}
