import { ModelNode, labelOfKey, type Node } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { ICON_CATEGORY_TEXT } from '@cleo/app-kit/ui'
import { useDocument } from '../../DocumentContext'
import DeclaredSections, { useNodeTick } from '../../properties/DeclaredSections'
import { hasOwnShape } from '../../../utils/models'
import { ShapeIcon } from '../sectionIcons'

// A built-in shape's parameters (src/properties/shapes.ts), where a model of the project's has its Model section.

export default function ShapeSection({ node }: { node: Node }) {
  const { activeTab } = useDocument()
  // In a model's tab the mesh is the asset's, with its levels of detail made from it.
  if (activeTab.kind === 'model' || !hasOwnShape(node)) return null
  return <ShapeCard node={node} />
}

function ShapeCard({ node }: { node: ModelNode }) {
  useNodeTick(node)
  return (
    <Collapsable title='Shape' doc='studio/node-inspector#shape' icon={<ShapeIcon />} iconClassName={ICON_CATEGORY_TEXT.geometry} persistKey='shapeSection'
      right={node.shape && <span className='text-ui-sm text-muted'>{labelOfKey(node.shape.kind)}</span>}>
      <div className='w-full p-2'><DeclaredSections node={node} of={ModelNode} /></div>
    </Collapsable>
  )
}
