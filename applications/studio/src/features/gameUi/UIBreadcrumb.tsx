import { isUINodeType, type Node } from 'cleo'
import { useCleoEngine } from '../EngineContext'
import { SCENE_TAB_ID } from '../engineContextTypes'

// UI mode's breadcrumb, at the top of the view: where the selected element sits, from its Canvas down, each step
// selecting that element; in a template tab, the scene the template is placed in comes first, a step back to it.

/** The selected element's UI chain, its outermost UI ancestor first. */
export function uiChain(node: Node | null | undefined): Node[] {
  const out: Node[] = []
  for (let n = node ?? null; n && isUINodeType(n.nodeType); n = n.parent) out.unshift(n)
  return out
}

export default function UIBreadcrumb() {
  const { editorScene, selectedNode, editingTemplate, activeTab, setActiveTab, eventEmitter } = useCleoEngine()
  const chain = uiChain(selectedNode ? editorScene?.getNodeById(selectedNode) : null)
  if (!editingTemplate && !chain.length) return null
  const step = 'max-w-[10rem] truncate rounded px-1 hover:bg-control-hover'
  return (
    <div data-cleo-overlay data-ui-breadcrumb
      className='absolute left-1/2 top-2 z-20 flex -translate-x-1/2 items-center gap-0.5 rounded-md border border-control bg-surface-raised/90 px-1 py-0.5 text-ui-xs text-fg shadow pointer-events-auto'
      onMouseDown={e => e.stopPropagation()}>
      {editingTemplate && <>
        <button type='button' className={`${step} text-muted`} title='Back to the scene' onClick={() => setActiveTab(SCENE_TAB_ID)}>Scene</button>
        <span className='text-muted'>›</span>
        <span className='max-w-[10rem] truncate px-1 text-accent-fg' title='The template being edited'>{activeTab?.title ?? 'Template'}</span>
        {chain.length > 0 && <span className='text-muted'>›</span>}
      </>}
      {chain.map((n, i) => (
        <span key={n.id} className='flex items-center'>
          {i > 0 && <span className='text-muted'>›</span>}
          <button type='button' className={`${step} ${n.id === selectedNode ? 'text-fg' : 'text-muted'}`}
            title={`Select ${n.name}`} onClick={() => eventEmitter.emit('SELECT_NODE', n.id)}>{n.name}</button>
        </span>
      ))}
    </div>
  )
}
