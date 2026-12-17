import { useState } from 'react'
import type { ModelNode } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { DocScope, ICON_CATEGORY_TEXT } from '@cleo/app-kit/ui'
import { useCleoEngine } from '../EngineContext'
import { ModelIcon } from '../sceneInspector/nodeIcons'
import { ContentSourceRows } from './ContentSourceRows'

// A Model node's Source card (docs/studio/models-and-materials.md › Models from a URL): its own model, or a .glb read
// from a URL while the application runs. Shown on a node that reads a URL, and on an empty one (Add ▸ Model (URL)).

/** Whether a Model node gets the card: it reads a URL, or it has no model of its own to show. */
export function showsModelSource(node: ModelNode): boolean {
  return node.contentSource === 'url' || node.model.geometry.vertexCount === 0
}

export function ModelSourceCard({ node }: { node: ModelNode }) {
  const { eventEmitter } = useCleoEngine()
  const [, bump] = useState(0)
  const changed = () => { eventEmitter.emit('SCENE_CHANGED', { kind: 'component', node }); bump(x => x + 1) }
  const load = node.urlLoad
  return (
    <DocScope page='studio/models-and-materials' section='models-from-a-url'>
      <Collapsable title='Model Source' icon={<ModelIcon />} iconClassName={ICON_CATEGORY_TEXT.geometry} persistKey='node.modelSource' defaultOpen>
        <div className='w-full p-2'>
          <ContentSourceRows node={node} onChange={changed}
            progress={{
              load,
              building: 'Reading the model',
              status: load?.phase === 'failed' ? 'error' : load && load.phase !== 'ready' ? 'loading' : 'ready',
              message: load?.message ?? null,
              pending: !!load && load.phase !== 'ready' && load.phase !== 'failed',
            }}
            asset={<span className='text-ui-sm text-muted'>Its own model</span>} />
          {load?.phase === 'ready' && load.message && <p className='text-ui-sm text-muted mt-1'>{load.message}</p>}
        </div>
      </Collapsable>
    </DocScope>
  )
}
