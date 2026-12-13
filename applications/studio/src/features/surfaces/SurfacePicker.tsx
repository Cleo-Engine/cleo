import { useMemo } from 'react'
import { ComboSelect, cn } from '@cleo/app-kit/ui'
import { useCleoEngine } from '../EngineContext'
import { useAssetDrop } from '../../utils/useAssetDrop'
import { SURFACE_DRAG_MIME } from '../../utils/surfaces'

/**
 * Pick a sound surface by name (it is stored by id): the project's surfaces, or a `.surface` dropped from the Assets
 * panel. '' is none, which plays the project's default. A collider's, water's, a landscape surface's, a Footsteps node's.
 */
export default function SurfacePicker(props: { value: string | null | undefined; onChange: (id: string) => void; title?: string }) {
  const { surfaces } = useCleoEngine()
  const choices = useMemo(() => (surfaces ?? []).map(s => ({ value: s.id, label: s.name })), [surfaces])
  const { dragOver, dropProps } = useAssetDrop(SURFACE_DRAG_MIME, id => props.onChange(id), { dropEffect: 'link', stopPropagation: true })
  return (
    <div className={cn('w-full min-w-0 rounded', dragOver && 'ring-1 ring-highlight')} {...dropProps}>
      <ComboSelect value={props.value ?? ''} choices={choices} noun='surface' allowCustom={false} onChange={props.onChange}
        title={props.title ?? 'What it is made of, for footsteps and impacts (none: the project default)'} />
    </div>
  )
}
