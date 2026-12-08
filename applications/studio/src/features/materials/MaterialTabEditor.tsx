import React, { useCallback, useEffect, useReducer, useState } from 'react'
import { Material, type ModelNode } from 'cleo'
import { Button, Hint } from '@cleo/app-kit/ui'
import { useCleoEngine } from '../EngineContext'
import { useEventBus } from '../EventBusContext'
import MaterialEditor from '../nodeInspector/propertyEditors/MaterialEditor'
import { isMaterialInstance, revertKeys } from '../../utils/materialInstances'
import { MaterialInstanceMarks, MaterialLockMarks } from './MaterialInstanceMarks'
import { CreatorReadOnlyBar, useCreatorReadOnly } from '../creator/CreatorReadOnlyBar'

// The material tab's editor (Material mode), on its preview sphere: a parent material with a lock per property, or a
// material instance measured against its parent (utils/materialInstances.ts).

/** A number per Material object, so an editor keyed by it remounts when the object is swapped (a revert, a cascade). */
const materialKeys = new WeakMap<object, number>()
let nextMaterialKey = 1
export function materialKeyOf(material: object | null | undefined): number {
  if (!material) return 0
  let key = materialKeys.get(material)
  if (!key) { key = nextMaterialKey++; materialKeys.set(material, key) }
  return key
}

/** Re-renders on every SCENE_CHANGED, so a swapped material is seen. */
export function useSceneChangeVersion(): number {
  const eventEmitter = useEventBus()
  const [version, bump] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    eventEmitter.on('SCENE_CHANGED', bump)
    return () => { eventEmitter.off('SCENE_CHANGED', bump) }
  }, [eventEmitter])
  return version
}

export default function MaterialTabEditor({ sphere }: { sphere: ModelNode }) {
  const { activeTab, materials, eventEmitter, getMaterialTabLocks, setMaterialTabLocks, getMaterialTabParent, enterMaterialEditor } = useCleoEngine()
  useSceneChangeVersion()
  const record = activeTab.materialId ? materials.find(m => m.id === activeTab.materialId) : undefined
  const parent = isMaterialInstance(record) ? materials.find(m => m.id === record.instance.parentMaterialId) : undefined
  const fromCreator = useCreatorReadOnly('material', record?.id)

  // A parent's working locks: the tab's copy, written on save.
  const [locked, setLocked] = useState<string[]>(() => getMaterialTabLocks(activeTab.id) ?? [])
  useEffect(() => { setLocked(getMaterialTabLocks(activeTab.id) ?? []) }, [activeTab.id, getMaterialTabLocks])
  const changeLocks = useCallback((next: string[]) => { setLocked(next); setMaterialTabLocks(activeTab.id, next) }, [activeTab.id, setMaterialTabLocks])

  const material = useCallback(() => sphere.model.material, [sphere])
  const parentJson = parent ? (getMaterialTabParent(activeTab.id) ?? parent.material) : undefined
  const revert = useCallback((keys: readonly string[]) => {
    if (!parentJson) return
    sphere.model.material = Material.parse(revertKeys(sphere.model.material.serialize(), parentJson, keys))
    eventEmitter.emit('TEXTURES_CHANGED')
    eventEmitter.emit('SCENE_CHANGED', { kind: 'material', node: sphere } as any)
  }, [sphere, parentJson, eventEmitter])

  // Any edit inside the material controls marks the tab dirty (drives the unsaved dot / close guard).
  const editor = (
    <div onChange={() => eventEmitter.emit('SCENE_CHANGED')}>
      <MaterialEditor key={materialKeyOf(sphere.model.material)} node={sphere} />
    </div>
  )

  if (isMaterialInstance(record)) {
    if (!parent) return (<>
      <Hint className='p-2'>The material this instance came from is gone; its look is kept as it was.</Hint>
      {editor}
    </>)
    return (<>
      <div className='p-2 border-b border-border flex items-center gap-2'>
        <span className='text-ui-sm text-muted flex-1 truncate' title={parent.name}>Instance of “{parent.name}”</span>
        <Button size='sm' variant='ghost' onClick={() => enterMaterialEditor(parent.id)}
          title='Open the material this instance comes from: what it does not change, and the locks, are set there'>Open parent</Button>
      </div>
      <MaterialInstanceMarks material={material} parent={parentJson} parentName={parent.name} locked={parent.lockedKeys ?? []} onRevert={revert}>
        {editor}
      </MaterialInstanceMarks>
    </>)
  }
  if (fromCreator && record) return (<>
    <CreatorReadOnlyBar kind='material' id={record.id} />
    {editor}
  </>)
  return <MaterialLockMarks locked={locked} onChange={changeLocks}>{editor}</MaterialLockMarks>
}
