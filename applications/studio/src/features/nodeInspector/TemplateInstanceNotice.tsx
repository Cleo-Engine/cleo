import { useCleoEngine } from '../EngineContext'
import { useSelectedNode } from './useSelectedNode'
import { templateInstanceRootOf } from '../../utils/templates'
import { changeCount } from '../../utils/copyReference'
import { hasEditableChildren } from '../../utils/copyEditing'
import { Button } from '@cleo/app-kit/ui'
import { TemplateIcon } from '../sceneInspector/nodeIcons'

// The slim banner over a node in a placed template copy: a template icon, whose tooltip says what the copy may change,
// and the copy's actions.

export default function TemplateInstanceNotice(props: { revert?: boolean }) {
  const { revertTemplateOverride, createVariantFromInstance, assetLibs, setCopyEditableChildren } = useCleoEngine()
  const { node } = useSelectedNode()
  const root = templateInstanceRootOf(node)
  const count = root ? changeCount(root, assetLibs()) : 0
  const editable = hasEditableChildren(root)
  const about = (editable
    ? 'Template instance with editable children. Everything in it can be edited and nodes added to it, kept '
      + 'with this copy through every edit of its template; the template\'s own nodes keep their names and places, '
      + 'and private script attributes stay the template\'s.'
    : 'Template instance. Its Transform, its name, the values of its public script attributes (its own and '
      + 'those of the nodes inside it) and the properties its template exposes are this placement\'s own; turn on '
      + 'Editable children to change what is inside it, or edit the template.')
    + (count > 0 ? ` ${count} node${count === 1 ? '' : 's'} changed from the template.` : '')
  return (
    <div className='text-ui-sm text-warning bg-warning/15 px-2 py-0.5 flex items-center gap-3'>
      <span role='img' aria-label={about} title={about} className='w-4 h-4 shrink-0 cursor-help'>
        <TemplateIcon />
      </span>
      {props.revert && root &&
        <Button variant='link' size='sm' className='shrink-0 text-warning'
          title={editable
            ? 'Lock its insides again: what it changed inside is kept'
            : 'Edit the nodes inside this copy and add nodes to them, kept with the copy through every template edit'}
          onClick={() => void setCopyEditableChildren(root, !editable)}>
          {editable ? 'Lock children' : 'Editable children'}
        </Button>}
      {props.revert && root && count > 0 &&
        <Button variant='link' size='sm' className='shrink-0 text-warning'
          title="Drop everything this copy changed and take the template's values"
          onClick={() => revertTemplateOverride(root, undefined, true)}>
          Revert all
        </Button>}
      {props.revert && root &&
        <Button variant='link' size='sm' className='shrink-0 text-warning'
          title="Save this copy, with what it changed, as a new variant of its template — and link the copy to it"
          onClick={() => void createVariantFromInstance(root)}>
          Make variant
        </Button>}
    </div>
  )
}
