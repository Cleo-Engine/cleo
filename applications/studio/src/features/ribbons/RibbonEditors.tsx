import { DrawnShape2DNode, LineNode, TRAIL_PRESETS, TrailNode, type Curve, type Gradient } from 'cleo'
import { Button, CurveInput, GradientInput, Hint, PresetMenu, SectionTitle, Toggle } from '@cleo/app-kit/ui'
import { useCleoEngine } from '../EngineContext'
import { DeclaredNodeCard } from '../nodeInspector/propertyEditors/DeclaredNodeCard'
import { LineIcon, Shape2DIcon, TrailIcon } from '../sceneInspector/nodeIcons'

// The Line, Trail and Shape 2D cards (docs/studio/lines-trails-shapes.md): their declared rows (src/properties/ribbons),
// then what is no row: the width's curve, the colour's gradient, and a line's points.

const PAGE = 'studio/lines-trails-shapes'
const FADE: Gradient = { color: [{ t: 0, c: [1, 1, 1] }], alpha: [{ t: 0, a: 1 }, { t: 1, a: 0 }] }
const EVEN: Gradient = { color: [{ t: 0, c: [1, 1, 1] }, { t: 1, c: [0.3, 0.5, 1] }], alpha: [{ t: 0, a: 1 }] }
const TAPER: Curve = { keys: [{ t: 0, v: 1 }, { t: 1, v: 0 }] }

/** One optional part of the look: a switch, and its editor while it is on. */
function Optional({ title, doc, hint, on, onToggle, children }: { title: string; doc: string; hint: string; on: boolean; onToggle: (on: boolean) => void; children: React.ReactNode }) {
  return (
    <div className='flex flex-col gap-1'>
      <div className='flex items-center justify-between' title={hint}>
        <SectionTitle title={title} doc={doc} />
        <Toggle checked={on} onChange={onToggle} aria-label={title} />
      </div>
      {on && children}
    </div>
  )
}

/** Announces a change made outside the declared rows. */
function useChanged(node: LineNode | TrailNode | DrawnShape2DNode) {
  const { eventEmitter } = useCleoEngine()
  return () => eventEmitter.emit('SCENE_CHANGED', { kind: 'component', node })
}

function WidthCurveRow({ node, from, to }: { node: LineNode | TrailNode; from: string; to: string }) {
  const changed = useChanged(node)
  const set = (curve: Curve | null) => { node.widthCurve = curve; changed() }
  return (
    <Optional title='Width curve' doc={`${PAGE}#look::Width curve`} hint={`The width along it, from ${from} to ${to}, as a part of Width`} on={!!node.widthCurve} onToggle={on => set(on ? TAPER : null)}>
      {node.widthCurve && <CurveInput value={node.widthCurve} min={0} max={1} onChange={set} title={`The width from ${from} (left) to ${to} (right)`} />}
    </Optional>
  )
}

function GradientRow({ node, hint, start, doc = `${PAGE}#look::Gradient` }: { doc?: string; node: LineNode | TrailNode | DrawnShape2DNode; hint: string; start: Gradient }) {
  const changed = useChanged(node)
  const set = (gradient: Gradient | null) => { node.gradient = gradient; changed() }
  return (
    <Optional title='Gradient' doc={doc} hint={hint} on={!!node.gradient} onToggle={on => set(on ? start : null)}>
      {node.gradient && <GradientInput value={node.gradient} onChange={set} title={hint} />}
    </Optional>
  )
}

export function LineEditor({ node }: { node: LineNode }) {
  return (
    <DeclaredNodeCard node={node} title='Line' page={PAGE} section='line' icon={LineIcon}>
      <WidthCurveRow node={node} from='its start' to='its end' />
      <GradientRow node={node} hint='The colour from its start (left) to its end (right), over Colour' start={EVEN} />
      <p className='text-ui-sm text-muted tabular-nums'>{node.pointCount} points, {node.length.toFixed(2)} long.</p>
      <Hint>Drag its points in the viewport. Drag a + to add one; right-click a point, or press Delete, to remove it.</Hint>
    </DeclaredNodeCard>
  )
}

export function TrailEditor({ node }: { node: TrailNode }) {
  const changed = useChanged(node)
  return (
    <DeclaredNodeCard node={node} title='Trail' page={PAGE} section='trail' icon={TrailIcon}
      right={<PresetMenu presets={TRAIL_PRESETS} onApply={p => { node.applyPreset(p); changed() }}
        title='Trail looks: shape, width, colours and lifetime. The blade’s points, texture and lengths stay yours' />}>
      {node.shape !== 'blade' && <WidthCurveRow node={node} from='the node' to='its far end' />}
      <GradientRow node={node} hint='The colour from the node (left) to its far end (right), over Colour' start={FADE} />
      <div className='flex items-center justify-between gap-2'>
        <Hint>It is left by moving: put it under what moves, or drag it in the viewport to see it.</Hint>
        <Button size='sm' variant='ghost' title='Remove what is left of the trail' onClick={() => node.clear()}>Clear</Button>
      </div>
    </DeclaredNodeCard>
  )
}

export function Shape2DEditor({ node }: { node: DrawnShape2DNode }) {
  return (
    <DeclaredNodeCard node={node} title='Shape 2D' page={PAGE} section='shape-2d' icon={Shape2DIcon}>
      {node.fill && <GradientRow node={node} doc={`${PAGE}#fill-and-outline::Gradient`} hint='The colour across the fill, over Colour' start={EVEN} />}
      {node.form === 'polygon' && (
        <Hint>{node.points.length / 2} corners. Drag them in the viewport; click the dot on an edge to add one, right-click a corner to remove it.</Hint>
      )}
    </DeclaredNodeCard>
  )
}
