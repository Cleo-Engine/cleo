import React, { useCallback, useEffect, useRef } from 'react'
import { Material, type ModelNode, type Node } from 'cleo'
import { Hint } from '@cleo/app-kit/ui'
import { useCleoEngine } from '../EngineContext'
import { useHistory } from '../HistoryContext'
import MaterialEditor from '../nodeInspector/propertyEditors/MaterialEditor'
import { revertKeys, type MaterialInstanceAsset } from '../../utils/materialInstances'
import type { MaterialAsset } from '../../utils/materials'
import { MaterialInstanceMarks } from './MaterialInstanceMarks'
import { materialKeyOf, useSceneChangeVersion } from './MaterialTabEditor'

// A model's material instance, edited right in the model's inspector (MaterialSlot): the material editor runs on the
// slot's own live material, so an edit shows on this model at once, and a moment later it is stored in the instance
// asset and reaches every other model wearing the instance. One undo step per stored edit.

/** How long after the last edit the instance is stored (a slider drag is one edit). */
const COMMIT_MS = 400

export default function InlineInstanceEditor({ node, submesh, instance, parent }: {
  node: Node
  submesh: number
  instance: MaterialInstanceAsset
  parent: MaterialAsset
}) {
  const { commitMaterialInstanceEdit, restoreMaterialAsset, tabs, dirtyTabs, eventEmitter } = useCleoEngine()
  const history = useHistory()
  useSceneChangeVersion()
  const model = (node as ModelNode).model
  const slotMaterial = useCallback((): Material => (submesh > 0 ? model?.materials?.[submesh] : undefined) ?? model.material, [model, submesh])

  const timer = useRef<number | undefined>(undefined)
  const commit = useCallback(() => {
    window.clearTimeout(timer.current)
    timer.current = undefined
    const done = commitMaterialInstanceEdit(node, submesh, slotMaterial())
    if (!done) return
    history.push({
      label: `Edit material "${done.after.name}"`,
      undo: () => restoreMaterialAsset(done.before),
      redo: () => restoreMaterialAsset(done.after),
    })
  }, [node, submesh, slotMaterial, commitMaterialInstanceEdit, restoreMaterialAsset, history])
  const schedule = useCallback(() => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(commit, COMMIT_MS)
  }, [commit])
  // An edit still waiting when the editor closes (another node selected) is stored, not lost.
  useEffect(() => () => { if (timer.current !== undefined) commit() }, [commit])

  const revert = useCallback((keys: readonly string[]) => {
    const json = revertKeys(slotMaterial().serialize(), parent.material, keys)
    if (submesh > 0 && model.materials[submesh]) model.materials[submesh] = Material.parse(json)
    else model.material = Material.parse(json)
    eventEmitter.emit('TEXTURES_CHANGED')
    eventEmitter.emit('SCENE_CHANGED')
    commit()
  }, [slotMaterial, parent.material, submesh, model, eventEmitter, commit])

  // The instance's tab holds unsaved edits: storing these over them would lose one or the other.
  const tab = tabs.find(t => t.kind === 'material' && t.materialId === instance.id)
  if (tab && dirtyTabs[tab.id])
    return <Hint className='mt-1'>“{instance.name}” has unsaved changes in its tab: save or close it there to edit it here.</Hint>

  return (
    <MaterialInstanceMarks material={slotMaterial} parent={parent.material} parentName={parent.name}
      locked={parent.lockedKeys ?? []} onRevert={revert}>
      {/* A texture picked, dropped or cleared changes no input this can see: any interaction schedules a store,
          and a store that finds nothing changed is no write and no undo step. */}
      <div onChange={schedule} onInput={schedule} onClick={schedule} onDrop={schedule} onPointerUp={schedule}>
        <MaterialEditor key={materialKeyOf(slotMaterial())} node={node as ModelNode} submesh={submesh} onEdit={schedule} />
      </div>
    </MaterialInstanceMarks>
  )
}
