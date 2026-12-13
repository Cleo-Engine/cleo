import { useEffect, useState } from 'react'
import { ReactFlowProvider } from '@xyflow/react'
import { CustomMaterial, type ModelNode } from 'cleo'
import { Button, Hint } from '@cleo/app-kit/ui'
import { toast } from '@cleo/app-kit/feedback/toastStore'
import { useCleoEngine } from '../EngineContext'
import { useEventBus } from '../EventBusContext'
import { useDocument } from '../DocumentContext'
import { useHistory } from '../HistoryContext'
import { useSelectedNode } from '../nodeInspector/useSelectedNode'
import { materialKeyOf, useSceneChangeVersion } from '../materials/MaterialTabEditor'
import { isMaterialInstance } from '../../utils/materialInstances'
import { newCustomMaterial } from '../../utils/customMaterials'
import { shaderSessionFor, useShaderSession } from './shaderSession'
import ShaderGraphCanvas from './ShaderGraphCanvas'
import type { GraphLayout } from './layout'

// The Shader Graph dock panel (Material mode): the material on the tab's preview sphere, drawn as nodes when it is a
// custom (shader-authored) material. The code stays in the inspector beside it; both edit the same source.

function GraphView({ mat, readOnly, stored }: { mat: CustomMaterial; readOnly: boolean; stored: GraphLayout | undefined }) {
  const eventEmitter = useEventBus()
  const history = useHistory()
  const { saveActiveTab } = useDocument()
  const [saving, setSaving] = useState(false)
  const { session, state } = useShaderSession(mat, {
    changed: () => eventEmitter.emit('SCENE_CHANGED'),
    push: history.push,
    refuse: reason => toast.warning(reason),
  })
  useEffect(() => { session?.adoptLayout(stored) }, [session, stored])
  if (!session || !state) return null
  if (!state.graph) {
    return (
      <div className='p-3 text-ui text-dim'>
        {state.parseError
          ? <>The code doesn't parse yet ({state.parseError.line ? `line ${state.parseError.line}: ` : ''}{state.parseError.message}). The graph appears once it does.</>
          : 'Reading the shader…'}
      </div>
    )
  }
  const save = async () => {
    setSaving(true)
    session.flush()
    try { await saveActiveTab() } finally { setSaving(false) }
  }
  return <ShaderGraphCanvas session={session} state={state} readOnly={readOnly} saving={saving} onSave={save} />
}

export default function ShaderGraphPanel() {
  const { activeTab, materials, eventEmitter } = useCleoEngine()
  useSceneChangeVersion()
  const { node } = useSelectedNode()
  const sphere = node && node.nodeType === 'model' ? (node as ModelNode) : null
  const mat = sphere?.model?.material
  const record = activeTab.materialId ? materials.find(m => m.id === activeTab.materialId) : undefined
  // An instance draws its parent's shader, so it takes the parent's arrangement.
  const layoutRecord = isMaterialInstance(record) ? materials.find(m => m.id === record.instance.parentMaterialId) : record

  if (!sphere) return <div className='p-3'><Hint>Open a material to see its shader graph.</Hint></div>
  if (!(mat instanceof CustomMaterial)) {
    const makeCustom = () => {
      // The deferred PBR scaffold: its Surface output is the graph's Principled-style target. Compiled before it is
      // drawn, as a mode switch in the inspector does, so the first frame already has its program.
      const next = newCustomMaterial('pbr', 'deferred', { ...mat?.config })
      shaderSessionFor(next).compile()
      sphere.model.material = next
      eventEmitter.emit('SCENE_CHANGED', { kind: 'material', node: sphere } as any)
    }
    return (
      <div className='p-3 flex flex-col items-start gap-2'>
        <Hint>This material uses a built-in shading model. The Shader Graph builds custom shaders: node by node here, or as code in the inspector, the two kept in step.</Hint>
        {!isMaterialInstance(record) && <Button variant='primary' onClick={makeCustom}>Make custom shader</Button>}
      </div>
    )
  }
  return (
    <div className='relative w-full h-full overflow-hidden'>
      <ReactFlowProvider>
        <GraphView key={materialKeyOf(mat)} mat={mat} readOnly={isMaterialInstance(record)} stored={layoutRecord?.shaderGraph} />
      </ReactFlowProvider>
    </div>
  )
}
