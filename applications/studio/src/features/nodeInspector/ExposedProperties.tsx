import type { Node } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { DocScope, ICON_CATEGORY_TEXT } from '@cleo/app-kit/ui'
import { slugify } from '@cleo/app-kit/docs/parseDocs'
import { useCleoEngine } from '../EngineContext'
import { DeclaredSection, useNodeTick } from '../properties/DeclaredSections'
import OverrideMark from './OverrideMark'
import { TEMPLATE_ID_VAR } from '../../utils/templates'
import { exposedSectionsOf, type ExposedSection } from '../../utils/exposedProperties'
import { pathOf } from '../../utils/templateOverrides'
import { isPropChanged } from '../../utils/copyReference'
import { TemplateIcon } from '../sceneInspector/nodeIcons'

// On a placed template copy's root, in the scene: every built-in property its template exposes (the eye beside a
// row in the template's tab), one section per node of the copy, set per copy. A value set here is the copy's own: it
// differs from the template's (copyReference.ts), the copy's link keeps it through every rebuild from the template,
// and `revert` puts the template's back. Outside the copy's read-only fieldset: these rows are the copy's own to edit.

/** The node's type in words, for its section's title. */
function typeLabel(node: Node): string {
  const t = node.nodeType
  return t ? t.charAt(0).toUpperCase() + t.slice(1).replace(/([a-z0-9])([A-Z])/g, '$1 $2') : 'Node'
}

export default function ExposedProperties({ root }: { root: Node }) {
  const { revertTemplateOverride, assetLibs } = useCleoEngine()
  const bump = useNodeTick(root)
  const sections = exposedSectionsOf(root, pathOf)
  if (!sections.length) return null

  // By node, in tree order.
  const byNode: [Node, ExposedSection[]][] = []
  for (const s of sections) {
    const hit = byNode.find(([n]) => n === s.node)
    if (hit) hit[1].push(s)
    else byNode.push([s.node, [s]])
  }
  const templateId = String(root.getVariable(TEMPLATE_ID_VAR) ?? '')

  return (
    <>
      {byNode.map(([node, list]) => {
        const path = list[0].path
        const count = list.reduce((n, s) => n + s.keys.length, 0)
        return (
          <Collapsable key={node.id} title={`${path || root.name} · ${typeLabel(node)}`} icon={<TemplateIcon />} iconClassName={ICON_CATEGORY_TEXT.template} badge={count}
            persistKey={`exposed@${templateId}:${path}`} doc='studio/scene-authoring::Exposed properties'>
            <div className='w-full p-2'>
              {list.map(s => (
                <DocScope key={`${s.decl.title}/${s.section.title}`} page={s.decl.docs} section={s.decl.docsSection ?? slugify(s.decl.title)}>
                  <DeclaredSection node={node} of={s.of} title={s.section.title} keys={s.keys}
                    onWrite={() => bump()}
                    mark={key => isPropChanged(node, key, assetLibs())
                      ? <OverrideMark onRevert={() => revertTemplateOverride(node, undefined, false, key)} />
                      : null} />
                </DocScope>
              ))}
            </div>
          </Collapsable>
        )
      })}
    </>
  )
}
