import { RENDER_LAYER_COUNT, renderLayerBit, renderLayerLabel, isAllRenderLayers, storedRenderMask } from 'cleo'
import { Popover, Toggle, Button, cn } from '@cleo/app-kit/ui'
import { useCleoEngine } from '../EngineContext'
import { renderLayersOf } from '../options/projectSettings'

// The render layer picker: a named set of the project's 32 render layers (Options ▸ Project ▸ Layers ▸ Render layers),
// apart from the collision layers'. What a node is on (Node Information ▸ Render layers), what a camera draws (Renders)
// and is lit by (Lit by). The data stays bits, so an unnamed layer is "Layer N" and every layer on is -1.

/** The project's render layer names, index 0 being layer 1 (Default). */
export function useRenderLayerNames(): readonly string[] {
  return renderLayersOf(useCleoEngine().projectSettings)
}

/** A mask in a few words: "All layers", "None", "Default, IR", "All but IR", or "5 layers". */
export function renderLayerMaskSummary(names: readonly string[], mask: number): string {
  if (isAllRenderLayers(mask)) return 'All layers'
  const on: string[] = [], off: string[] = []
  for (let i = 0; i < RENDER_LAYER_COUNT; i++) ((mask & renderLayerBit(i)) ? on : off).push(renderLayerLabel(names, i))
  if (on.length === 0) return 'None'
  if (on.length <= 3) return on.join(', ')
  if (off.length <= 3) return `All but ${off.join(', ')}`
  return `${on.length} layers`
}

export interface RenderLayerMaskDropdownProps {
  value: number
  onChange: (mask: number) => void
  className?: string
  disabled?: boolean
  /**
   * A node's own row: whether the value is its parent's, and how to go back to following it. The summary then reads
   * "As its parent (…)" and the popover offers As its parent.
   */
  inherited?: boolean
  onInherit?: () => void
}

/**
 * A named set of render layers, dropped from a button that sums it up. It lists the named layers, any other this value
 * holds, and the first unnamed one: thirty-two toggles for a project that names two would bury them.
 */
export function RenderLayerMaskDropdown({ value, onChange, className, disabled, inherited, onInherit }: RenderLayerMaskDropdownProps) {
  const names = useRenderLayerNames()
  const summary = renderLayerMaskSummary(names, value)
  const shown = inherited ? `As its parent (${summary})` : summary
  const toggle = (i: number, on: boolean) => {
    const bit = renderLayerBit(i)
    onChange(storedRenderMask(on ? value | bit : value & ~bit))
  }
  // The named layers, the layers this value holds, and the first unnamed one to name next.
  const named = (i: number) => i === 0 || !!names[i]?.trim()
  const firstUnnamed = Array.from({ length: RENDER_LAYER_COUNT }, (_, i) => i).find(i => !named(i)) ?? -1
  const listed = Array.from({ length: RENDER_LAYER_COUNT }, (_, i) => i)
    .filter(i => named(i) || ((value & renderLayerBit(i)) !== 0 && !isAllRenderLayers(value)) || i === firstUnnamed)
  return (
    <Popover rootClassName={cn('min-w-0 flex-1', className)} align='right' title={shown} disabled={disabled}
             triggerClassName='w-full text-left type-value bg-control text-fg border border-border rounded px-2 py-1 truncate'
             trigger={<span className={cn('block truncate', inherited && 'text-muted')}>{shown}</span>}>
      <div className='p-2 w-[220px] flex flex-col gap-0.5'>
        <div className='flex gap-1 mb-1'>
          <Button size='sm' variant='ghost' onClick={() => onChange(-1)}>All</Button>
          <Button size='sm' variant='ghost' onClick={() => onChange(0)}>None</Button>
          {onInherit && <Button size='sm' variant='ghost' disabled={inherited} onClick={onInherit}>As its parent</Button>}
        </div>
        {listed.map(i => (
          <Toggle key={i} className={cn('justify-start', !named(i) && 'text-dim')} doc={false}
                  label={`${i + 1}. ${renderLayerLabel(names, i)}`}
                  checked={(value & renderLayerBit(i)) !== 0} onChange={on => toggle(i, on)} />
        ))}
      </div>
    </Popover>
  )
}
