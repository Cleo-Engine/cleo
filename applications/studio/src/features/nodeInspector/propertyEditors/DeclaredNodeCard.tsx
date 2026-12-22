import type { ComponentType, ReactNode } from 'react'
import type { Node } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { DocScope, ICON_CATEGORY_TEXT } from '@cleo/app-kit/ui'
import DeclaredSections, { useNodeTick } from '../../properties/DeclaredSections'
import { nodeCategoryOf } from '../../sceneInspector/nodeCategories'
import { ListenerIcon } from '../../sceneInspector/nodeIcons'

// The inspector card of a node whose rows are all its declared properties (src/properties), with anything of its own
// under them.

interface CardProps { node: Node; title: string; page: string; section: string; icon: ComponentType; children?: ReactNode
  /** At the right end of the card's header (its presets). */
  right?: ReactNode }

export function DeclaredNodeCard({ node, title, page, section, icon: Icon, children, right }: CardProps) {
  useNodeTick(node)
  return (
    <DocScope page={page} section={section}>
      <Collapsable title={title} doc={`${page}#${section}`} icon={<Icon />} iconClassName={ICON_CATEGORY_TEXT[nodeCategoryOf(node.nodeType)]}
        persistKey={`${node.nodeType}Editor`} right={right}>
        <div className='w-full p-2 flex flex-col gap-2'>
          <DeclaredSections node={node} />
          {children}
        </div>
      </Collapsable>
    </DocScope>
  )
}

export const ListenerEditor = ({ node }: { node: Node }) =>
  <DeclaredNodeCard node={node} title='Listener' page='studio/audio' section='listener' icon={ListenerIcon} />
