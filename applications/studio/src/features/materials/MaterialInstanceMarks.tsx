import React, { useEffect, useMemo, useReducer, useState } from 'react'
import type { Material } from 'cleo'
import { Button, LockIcon, RowMarksContext, UnlockIcon, cn, type RowMarks } from '@cleo/app-kit/ui'
import { useEventBus } from '../EventBusContext'
import OverrideMark from '../nodeInspector/OverrideMark'
import { diffMaterial, isLockedKey, isStructuralKey, overridesAny } from '../../utils/materialInstances'

// What the material editor's rows show beside their values (app-kit ui/rowMarks.tsx), keyed by the serialized material
// keys each row sets (utils/materialInstances.ts):
//  - on a PARENT material (its tab): a lock per property, which stops its instances changing it;
//  - on a material INSTANCE (its tab, or the inspector's inline editor): the parent's locks, greyed out, and a revert
//    mark on every property the instance changes.

const anyStructural = (keys: readonly string[]) => keys.some(isStructuralKey)

/**
 * The parent material's locks. `locked` is the working list (a tab's, written on save); `onChange` sets it.
 */
export function MaterialLockMarks({ locked, onChange, children }: {
  locked: readonly string[]
  onChange: (next: string[]) => void
  children: React.ReactNode
}) {
  const marks = useMemo<RowMarks>(() => ({
    disabled: () => false,
    render: (keys) => {
      // What no instance can change anyway (the shading model, transparency, a custom shader) has no lock.
      if (anyStructural(keys)) return null
      const isLocked = keys.some(k => isLockedKey(k, locked))
      const toggle = () => onChange(isLocked
        ? locked.filter(l => !keys.some(k => k === l || k.startsWith(l + '.') || l.startsWith(k + '.')))
        : [...locked, ...keys.filter(k => !locked.includes(k))])
      return (
        <Button variant='ghost' size='icon' aria-pressed={isLocked}
          className={cn('shrink-0 w-4 h-4 p-0', isLocked ? 'text-highlight opacity-100' : 'opacity-40 hover:opacity-90')}
          title={isLocked ? 'Locked: instances of this material use its value. Click to let them change it.'
            : 'Instances of this material can change this. Click to lock it.'}
          onClick={toggle}>
          <span className='inline-flex w-3 h-3'>{isLocked ? <LockIcon /> : <UnlockIcon />}</span>
        </Button>
      )
    },
  }), [locked, onChange])
  return <RowMarksContext.Provider value={marks}>{children}</RowMarksContext.Provider>
}

/**
 * A material instance being edited: `material()` is its live material, `parent` the parent's serialized material it
 * is measured against, `locked` the parent's locks. A revert puts the parent's values back for those keys
 * (`onRevert`, which rebuilds the material). The overridden set follows every material edit on the bus.
 */
export function MaterialInstanceMarks({ material, parent, parentName, locked, onRevert, children }: {
  material: () => Material
  parent: unknown
  parentName: string
  locked: readonly string[]
  onRevert: (keys: readonly string[]) => void
  children: React.ReactNode
}) {
  const eventEmitter = useEventBus()
  const [version, bump] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    let frame = 0
    const later = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(bump) }
    eventEmitter.on('SCENE_CHANGED', later)
    eventEmitter.on('TEXTURES_CHANGED', later)
    return () => { cancelAnimationFrame(frame); eventEmitter.off('SCENE_CHANGED', later); eventEmitter.off('TEXTURES_CHANGED', later) }
  }, [eventEmitter])
  const [overrides, setOverrides] = useState<Record<string, unknown>>({})
  useEffect(() => {
    try { setOverrides(diffMaterial(parent, material().serialize())) } catch { setOverrides({}) }
  }, [version, parent, material])

  const marks = useMemo<RowMarks>(() => ({
    disabled: (keys) => anyStructural(keys) || keys.some(k => isLockedKey(k, locked)),
    render: (keys) => {
      if (anyStructural(keys)) return <LockedGlyph title='Set by the parent material: an instance cannot change it.' />
      if (keys.some(k => isLockedKey(k, locked))) return <LockedGlyph title={`Locked by “${parentName}”: this instance uses its value.`} />
      if (!overridesAny(overrides, keys)) return null
      return <OverrideMark onRevert={() => onRevert(keys)} title={`Changed on this instance. Click to use “${parentName}”’s value again.`} />
    },
  }), [locked, overrides, parentName, onRevert])
  return <RowMarksContext.Provider value={marks}>{children}</RowMarksContext.Provider>
}

function LockedGlyph({ title }: { title: string }) {
  return <span className='inline-flex shrink-0 w-3 h-3 text-dim' title={title}><LockIcon /></span>
}
