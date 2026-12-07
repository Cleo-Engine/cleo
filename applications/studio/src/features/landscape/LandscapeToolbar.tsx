import { type LandscapeNode, type SculptTool } from 'cleo'
import { Button, Hint, Select, Slider } from '@cleo/app-kit/ui'
import { useLandscapeBrush, setBrush, resolvePaintTarget, activeStrength, setActiveStrength, strengthSpec, activeToolKey, type PaintTool } from './landscapeBrushStore'
import { MODES, SCULPT_TOOLS, PAINT_TOOLS } from './landscapeTools'
import { FLOATING_TOOLBAR_CLASS, ToolIcons, ToolbarDivider as Divider, ToolbarIconButton as IconButton, toolTitle } from '../../components/ToolGrid'
import { useActiveLandscape } from './useActiveLandscape'
import { useCleoEngine } from '../EngineContext'
import { layerStackOf } from '../../utils/terrainAccess'
import { slotDisplayName } from '../../utils/landscapeSlots'

// The slim toolbar landscape mode floats at the bottom of the viewport: the mode, the tools as icons, and the two
// settings that change mid-stroke — size and strength. Everything else (curve, shape, tool options, the
// layer stack) lives in the Landscape Tools and Landscape Layers panels; this bar only saves a trip there.

const SIZE_MIN = 0.5, SIZE_MAX = 250
const toSlider = (r: number) => Math.log(r / SIZE_MIN) / Math.log(SIZE_MAX / SIZE_MIN)
const fromSlider = (t: number) => +(SIZE_MIN * Math.pow(SIZE_MAX / SIZE_MIN, t)).toFixed(2)

const bar = FLOATING_TOOLBAR_CLASS

export default function LandscapeToolbar() {
  const brush = useLandscapeBrush()
  const { node, revision } = useActiveLandscape()

  if (!node) {
    return (
      <div data-cleo-overlay className={`${bar} max-w-[18rem]`} onMouseDown={e => e.stopPropagation()}>
        <Hint>No landscape in this scene. Add one from the Landscape Layers panel or the scene tree’s Add menu.</Hint>
      </div>
    )
  }

  const spec = strengthSpec(activeToolKey(brush))
  return (
    <div data-cleo-overlay className={bar} onMouseDown={e => e.stopPropagation()}>
      {MODES.map(m => (
        <IconButton key={m.id} active={brush.mode === m.id} title={toolTitle(m)}
          onClick={() => setBrush({ mode: m.id })}><m.icon /></IconButton>
      ))}
      <Divider />
      {brush.mode === 'sculpt' && <ToolIcons tools={SCULPT_TOOLS} value={brush.sculptTool} onChange={(t: SculptTool) => setBrush({ sculptTool: t })} />}
      {brush.mode === 'paint' && <ToolIcons tools={PAINT_TOOLS} value={brush.paintTool} onChange={(t: PaintTool) => setBrush({ paintTool: t })} />}
      {brush.mode === 'foliage' && (
        <Button size='sm' variant={brush.foliageErase ? 'danger' : 'default'} className='py-1'
          title='Erase every foliage instance under the brush instead of scattering (Shift inverts too)'
          onClick={() => setBrush({ foliageErase: !brush.foliageErase })}>{brush.foliageErase ? 'Erasing' : 'Scattering'}</Button>
      )}
      {brush.mode === 'paint' && <><Divider /><PaintTarget node={node} revision={revision} /></>}
      <Divider />
      <Slider className='w-40 my-0' labelClassName='w-8' label='Size' min={0} max={1} step={0.001} value={toSlider(brush.radius)}
        readout={t => `${fromSlider(t)}`} title='Brush radius in metres ( [ and ], Ctrl+wheel )'
        onChange={t => setBrush({ radius: fromSlider(t) })} />
      {brush.mode !== 'foliage' && (
        <Slider className='w-40 my-0' labelClassName='w-8' label={spec.label === 'Strength' ? 'Str.' : spec.label} min={spec.min} max={spec.max} step={spec.step}
          value={activeStrength(brush)} readout={v => v.toFixed(spec.step < 1 ? 2 : 1)}
          title={`${spec.label}: ${spec.hint} (Shift+[ and Shift+])`} onChange={setActiveStrength} />
      )}
    </div>
  )
}

/**
 * Which paint-only slot of the landscape's material the brush writes into — the one thing a paint stroke
 * is about. Also in the Layers panel; repeated here because this is where the painting happens. Slots
 * come only from the landscape's own material: ✎ opens it to add or change them.
 */
function PaintTarget({ node, revision }: { node: LandscapeNode; revision: number }) {
  const brush = useLandscapeBrush()
  const { enterTerrainMaterialEditor, materials } = useCleoEngine()
  const stack = layerStackOf(node.terrain)
  const slots = stack ? stack.paintSlots : []
  // Same fallback as the Layers panel: the topmost paint slot when the remembered one is gone.
  const active = resolvePaintTarget(slots, brush.paintSlotId)
  const materialId = stack?.base.materialId ?? null
  const editButton = materialId && (
    <Button size='sm' variant='ghost' className='px-1 text-highlight hover:text-highlight'
      title='Edit the landscape material (add paint-only slots there)'
      onClick={() => enterTerrainMaterialEditor(materialId)}>✎</Button>
  )

  if (!active) {
    return (
      <span className='flex items-center gap-1' key={revision}>
        <span className='text-ui-sm text-muted'>{stack?.base.material ? 'No paint-only slot in this landscape material.' : 'Choose a landscape material in the Layers panel.'}</span>
        {editButton}
      </span>
    )
  }

  return (
    <span className='flex items-center gap-1' key={revision}>
      <Select className='w-36' value={active.id} title='The paint-only slot this brush paints'
        onChange={e => setBrush({ paintSlotId: e.target.value })}>
        {[...slots].reverse().map(s => <option key={s.id} value={s.id}>{slotDisplayName(s, materials)}</option>)}
      </Select>
      {editButton}
    </span>
  )
}


