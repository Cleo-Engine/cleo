import { ModelNode, type Node } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { ICON_CATEGORY_TEXT, JOINED_DIVIDER_CLASS, JOINED_GROUP_CLASS, cn } from '@cleo/app-kit/ui'
import PropertyEditor from '../nodeInspector/propertyEditors/PropertyEditor'
import MaterialSlot from '../nodeInspector/propertyEditors/MaterialSlot'
import { MaterialIcon } from '../nodeInspector/sectionIcons'
import { SelectChildrenIcon } from '../sceneInspector/menuIcons'
import { HiddenIcon, VisibleIcon } from '../sceneInspector/nodeIcons'
import { FrameIcon } from '../topbarIcons'
import { isPartHidden, partLabel } from './partSelection'
import { useModelParts } from './useModelParts'

// Properties in a model tab, under the model's own settings (ModelInspector): what is selected in it. The model
// itself or a whole mesh of it is a node, inspected as any node is. A sub-mesh is not a node and cannot move apart
// from its mesh, so its card gives only what is its own: its material, with the way back to its whole mesh.

export default function ModelSelectionInspector({ node, readOnly }: { node: Node; readOnly: boolean }) {
  const parts = useModelParts()
  const primary = parts.state.sel.primary
  if (parts.editable && primary?.submesh !== undefined && primary.nodeId === node.id && node instanceof ModelNode) {
    return <SubmeshCard node={node} />
  }
  return <PropertyEditor node={node} readOnly={readOnly} />
}

function SubmeshCard({ node }: { node: ModelNode }) {
  const parts = useModelParts()
  const { index, state } = parts
  const primary = state.sel.primary!
  // Every selected sub-mesh of this mesh, the primary first.
  const subs = [primary.submesh!, ...state.sel.parts
    .filter(p => p.nodeId === node.id && p.submesh !== undefined && p.submesh !== primary.submesh).map(p => p.submesh!)]
  const mesh = index.find(m => m.nodeId === node.id)
  const tris = subs.reduce((n, i) => n + (mesh?.submeshes[i]?.triangles ?? 0), 0)
  const hidden = subs.every(i => isPartHidden(index, { nodeId: node.id, submesh: i }))
  const title = subs.length === 1 ? partLabel(index, primary) : `${subs.length} sub-meshes`
  const button = 'flex items-center justify-center w-7 h-6 text-muted hover:bg-surface-raised hover:text-fg'

  return (<>
    <Collapsable title='Sub-mesh' icon={<MaterialIcon />} iconClassName={ICON_CATEGORY_TEXT.geometry} persistKey='model.submesh'
      badge={subs.length > 1 ? subs.length : undefined}>
      <div className='w-full p-2'>
        <div className='flex items-center gap-2'>
          <div className='flex-1 min-w-0'>
            <div className='text-ui truncate' title={title}>{title}</div>
            <div className='text-ui-xs text-dim truncate'>of {node.name || 'Mesh'} · {tris.toLocaleString()} tris</div>
          </div>
          <div className={JOINED_GROUP_CLASS}>
            <button type='button' className={button} title='Select the whole mesh: move it, or inspect all of it'
              onClick={parts.selectWholeMesh}><span className='inline-flex w-3.5 h-3.5'><SelectChildrenIcon /></span></button>
            <button type='button' className={cn(button, JOINED_DIVIDER_CLASS)} title='Frame it in the view'
              onClick={parts.frame}><span className='inline-flex w-3.5 h-3.5'><FrameIcon /></span></button>
            <button type='button' className={cn(button, JOINED_DIVIDER_CLASS)} title={hidden ? 'Show it' : 'Hide it (in Studio only)'}
              onClick={() => parts.setHidden(subs.map(i => ({ nodeId: node.id, submesh: i })), !hidden)}>
              <span className='inline-flex w-3.5 h-3.5'>{hidden ? <HiddenIcon /> : <VisibleIcon />}</span>
            </button>
          </div>
        </div>
      </div>
    </Collapsable>
    <MaterialSlot node={node} submeshes={subs} />
  </>)
}
