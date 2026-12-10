import { ClothNode } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { ICON_CATEGORY_TEXT } from '@cleo/app-kit/ui'
import { ClothIcon } from '../sectionIcons'
import DeclaredSections from '../../properties/DeclaredSections'

// The Cloth inspector: the cloth's declared options (src/properties/effects.ts). The panel hangs in the node's
// local XY plane, so where it hangs and which way it faces are the node's transform — the gizmo places it, and
// there is no vector here.

export default function ClothEditor(props: { node: ClothNode }) {
  return (
    <Collapsable title='Cloth' icon={<ClothIcon />} iconClassName={ICON_CATEGORY_TEXT.physics} persistKey='clothEditor'>
      <div className='w-full p-2'>
        <DeclaredSections node={props.node} of={ClothNode} />
      </div>
    </Collapsable>
  )
}
