import { useEffect, useMemo, useState } from 'react'
import { Button } from '@cleo/app-kit/ui'
import MachineGraph, { type GraphLinkModel, type GraphNodeModel } from '../../components/MachineGraph'
import {
  addState, addTransition, placeStates, removeStates, removeTransitions, setEntryState,
} from '../../utils/spriteClipEdits'
import {
  ANY_STATE, ANY_STATE_POS, defaultStatePos, linkKeyOf, linkLabel, spriteMachineLinks, transitionsOfLink,
} from '../../utils/spriteMachineGraph'
import { clipLength } from 'cleo'
import { enterPreviewState } from '../../utils/spriteAnimPreview'
import { useSpriteAnim } from './SpriteAnimContext'

// The set's state machine on the shared graph canvas: a state per box (the clip it plays under its name), a line per
// pair of states with when it is taken, the Any state box whose lines are tried from every state after its own. The
// state the preview is in lights up; clicking a state plays it. Conditions and priorities are edited in Properties.

export default function SpriteStateGraph() {
  const { asset, update, graph, selectGraph, preview } = useSpriteAnim()
  const machine = asset?.set.machine
  // The preview's state changes between renders: a light poll keeps the highlight honest.
  const [active, setActive] = useState<string | null>(null)
  useEffect(() => {
    const id = window.setInterval(() => setActive(preview.player.state), 120)
    return () => window.clearInterval(id)
  }, [preview.player])

  const nodes = useMemo<GraphNodeModel[]>(() => {
    if (!asset || !machine) return []
    const out: GraphNodeModel[] = [{
      id: ANY_STATE, label: 'Any state', ...pos(asset.layout?.[ANY_STATE] ?? ANY_STATE_POS),
      sourceOnly: true, deletable: false, entryable: false, kind: 'accent',
      subtitle: 'tried from every state, after its own',
    }]
    machine.states.forEach((s, i) => {
      const clip = asset.set.clips.find(c => c.name === s.clip)
      out.push({
        id: s.name, ...pos(asset.layout?.[s.name] ?? defaultStatePos(i)),
        isEntry: machine.entry === s.name,
        subtitle: clip ? clip.name : `missing clip ${s.clip}`,
        subtitleMissing: !clip,
        badge: clip ? `${clip.frames.length}f · ${clipLength(clip).toFixed(2)}s${s.speed && s.speed !== 1 ? ` ×${s.speed}` : ''}` : undefined,
        badgeTone: 'dim',
        badgeTitle: 'Frames, length and the state’s speed',
      })
    })
    return out
  }, [asset, machine])

  const lines = useMemo(() => spriteMachineLinks(machine), [machine])
  const links = useMemo<GraphLinkModel[]>(() => (machine ? lines.map(l => ({
    a: l.a, b: l.b, key: l.key, forward: l.forward.length > 0, backward: l.backward.length > 0, label: linkLabel(machine, l),
  })) : []), [lines, machine])

  if (!asset) return null

  if (!machine) {
    return (
      <div className='h-full flex flex-col items-center justify-center gap-2 text-ui-sm text-dim p-6 text-center'>
        <span>No state machine: the sprite plays its default clip, and scripts play the others by name.</span>
        <span>A machine picks the clip from what the character is doing (grounded, running, falling) and from triggers a script fires.</span>
        <Button size='sm' onClick={() => update(a => addState(a, a.set.defaultClip, defaultStatePos(0)), 'Add state')}>
          Start a machine from {asset.set.defaultClip}
        </Button>
      </div>
    )
  }

  const select = (id: string | null) => {
    if (!id) { selectGraph(null); return }
    selectGraph({ kind: 'state', name: id })
    if (id !== ANY_STATE) { enterPreviewState(preview.player, asset.set, id); preview.setPlaying(true) }
  }

  const addAt = (x: number, y: number) => {
    // A new state plays the clip of the one selected, else the default; renamed in Properties.
    const clip = graph?.kind === 'state' && graph.name !== ANY_STATE
      ? machine.states.find(s => s.name === graph.name)?.clip ?? asset.set.defaultClip
      : asset.set.defaultClip
    let made = ''
    update(a => {
      const next = addState(a, clip, [x, y])
      made = next.set.machine?.states[next.set.machine.states.length - 1]?.name ?? ''
      return next
    }, 'Add state')
    if (made) selectGraph({ kind: 'state', name: made })
  }

  return (
    <MachineGraph
      nodes={nodes}
      links={links}
      activeId={active}
      selectedNode={graph?.kind === 'state' ? graph.name : null}
      selectedLink={null}
      selectedLinkKey={graph?.kind === 'link' ? graph.key : null}
      viewKey={asset.id}
      onMoveNode={(id, x, y) => update(a => placeStates(a, [{ id, x, y }]), 'Move state', 'move-states')}
      onMoveNodes={moves => update(a => placeStates(a, moves), 'Move states', 'move-states')}
      onConnect={(from, to) => {
        if (to === ANY_STATE || from === to) return
        update(a => addTransition(a, from, to), 'Add transition')
        selectGraph({ kind: 'link', key: linkKeyOf(from, to) })
      }}
      onDelete={(ids, _pairs, keys) => {
        const gone = ids.filter(id => id !== ANY_STATE)
        const ts = (keys ?? []).flatMap(k => transitionsOfLink(machine, k))
        selectGraph(null)
        update(a => removeStates(removeTransitions(a, ts), gone), gone.length ? 'Delete states' : 'Delete transitions')
      }}
      onSelectNode={select}
      onSelectLink={(_a, _b, key) => { if (key) selectGraph({ kind: 'link', key }) }}
      onAddNode={addAt}
      onSetEntry={id => { if (id !== ANY_STATE) update(a => setEntryState(a, id), 'Set entry state') }}
      onRemoveNode={id => {
        if (id === ANY_STATE) return
        selectGraph(null)
        update(a => removeStates(a, [id]), 'Delete state')
      }}
      hint='drag handle → handle for a transition · double-click the canvas for a state · click a state to play it'
      toolbar={
        <Button variant='primary' className='shrink-0 whitespace-nowrap' title='Add a state playing the selected state’s clip (or double-click the canvas)'
          onClick={() => { const n = machine.states.length; const [x, y] = defaultStatePos(n); addAt(x, y) }}>+ State</Button>
      }
    />
  )
}

const pos = ([x, y]: [number, number]) => ({ x, y })
