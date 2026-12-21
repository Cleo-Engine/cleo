import { useEffect, useState } from 'react'
import { Button, CopyIcon, LockIcon } from '@cleo/app-kit/ui'
import { deepClone } from '@cleo/app-kit/utils/deepClone'
import { useCleoEngine } from '../EngineContext'
import { cryptoRandomId } from '../../utils/ids'
import { isCreatorLinked, pinKey, useCreatorPins } from './creatorPins'

// The bar over a material or landscape-material editor whose asset is Cleo Creator's (pinned in /Creator): the sync
// rewrites it on every publish, so it is not saved here. Duplicate to edit makes a project copy (slot ids kept, so the
// masks a Landscape Geometry carries still land on its slots) and opens it. One the project no longer receives (the
// project unlinked from the Creator, or left out of the asset's list) is frozen: still read-only, so linking again
// can bring it up to date without overwriting an edit.

type Kind = 'material' | 'terrainMaterial'

/** Whether the asset is Cleo Creator's, so its editor is read-only. */
export function useCreatorReadOnly(kind: Kind, id: string | null | undefined): boolean {
  useCreatorPins()
  return !!id && isCreatorLinked(kind, id)
}

export function CreatorReadOnlyBar({ kind, id }: { kind: Kind; id: string }) {
  const { materials, addMaterial, enterMaterialEditor, terrainMaterials, addTerrainMaterial, enterTerrainMaterialEditor } = useCleoEngine()
  const frozen = useCreatorPins().frozen.has(pinKey(kind, id))
  // The copy opens once the library has it (the editors look an asset up in the library they render with).
  const [opening, setOpening] = useState<string | null>(null)
  useEffect(() => {
    if (!opening) return
    if (kind === 'material' && materials.some(m => m.id === opening)) { setOpening(null); enterMaterialEditor(opening) }
    if (kind === 'terrainMaterial' && terrainMaterials.some(m => m.id === opening)) { setOpening(null); enterTerrainMaterialEditor(opening) }
  }, [opening, kind, materials, terrainMaterials, enterMaterialEditor, enterTerrainMaterialEditor])
  const duplicate = () => {
    const newId = cryptoRandomId()
    if (kind === 'material') {
      const a = materials.find(m => m.id === id)
      if (!a) return
      addMaterial({ ...deepClone(a), id: newId, name: `${a.name} copy` })
    } else {
      const a = terrainMaterials.find(m => m.id === id)
      if (!a) return
      addTerrainMaterial({ ...deepClone(a), id: newId, name: `${a.name} copy` })
    }
    setOpening(newId)
  }
  return (
    <div className='p-2 border-b border-border flex items-center gap-2 bg-surface-raised'>
      <span className='w-4 h-4 text-muted shrink-0'><LockIcon /></span>
      <span className='text-ui-sm text-muted flex-1 min-w-0'>
        {frozen
          ? 'From Cleo Creator, kept as it was: this project no longer receives it, so it does not change here.'
          : 'From Cleo Creator: it follows every publish there, so it is not saved here.'}
      </span>
      <Button size='sm' variant='subtle' className='shrink-0 flex items-center gap-1' onClick={duplicate}
        title='Make a project copy of it, in your application folders, and open it: the copy is yours to edit'>
        <span className='w-3.5 h-3.5'><CopyIcon /></span>Duplicate to edit
      </Button>
    </div>
  )
}
