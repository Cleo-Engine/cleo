import { useState } from 'react'
import { Logger, type LandscapeNode } from 'cleo'
import { Button, Hint, MenuItem, Popover } from '@cleo/app-kit/ui'
import { useCleoEngine } from '../EngineContext'
import {
  buildLandscapeGeometryAsset, hasOwnEdits, hillshadeThumbnail, linkLandscape, shapeOfLandscape, type LandscapeGeometryAsset,
} from '../../utils/landscapeGeometry'
import { assignLandscapeMaterial } from '../../utils/terrainMaterials'
import { isCreatorAssetId } from '../../utils/materialMigration'
import { CREATOR_WORLD_VAR, parseCreatorWorldLink } from './worldImport'

// The landscape's SHAPE as an asset (utils/landscapeGeometry.ts): which Landscape Geometry it follows, and saving its
// shape to one. Under the Landscape node's structure fields; documented in terrain.md, Landscape Geometry.

const SAVE_NEW_HINT = 'Save this landscape’s heights and paint as a new Landscape Geometry asset, which it then follows. Drag the asset into any scene to place the same landscape there.'
const SAVE_EDITS_HINT = 'Write this landscape’s sculpting and paint into the asset. Every other landscape following it takes the new shape, with its own edits kept on top.'
const UNLINK_HINT = 'Stop following the asset. The landscape keeps its shape as it is, and the asset’s next changes no longer reach it.'
const FOLLOW_HINT = 'Replace this landscape’s shape and paint with a Landscape Geometry asset’s, and follow it from then on.'

export default function LandscapeGeometrySection({ node, onChanged }: { node: LandscapeNode; onChanged: () => void }) {
  const { landscapeGeometries, terrainMaterials, commitLandscapeGeometry, eventEmitter } = useCleoEngine()
  const [, bump] = useState(0)
  const terrain = node.terrain
  const link = terrain.geometryLink
  const asset = link ? landscapeGeometries.find(g => g.id === link.geometryId) : undefined
  const fromCreator = !!asset && isCreatorAssetId(asset.id)
  // A landscape imported from a Creator world before the World arrived as Landscape Geometry: the geometry is there now.
  const importedWorld = parseCreatorWorldLink(node.getVariable(CREATOR_WORLD_VAR))
  const worldGeometry = !link && importedWorld ? landscapeGeometries.find(g => g.provenance?.creatorId === importedWorld.id) : undefined

  const changed = () => {
    eventEmitter.emit('SCENE_CHANGED')
    eventEmitter.emit('TERRAIN_EDITED', node.id)
    bump(n => n + 1)
    onChanged()
  }

  /** A new asset of this landscape's shape, which the landscape then follows. */
  const saveAsNew = () => {
    const t = node.terrain
    const shape = shapeOfLandscape(t)
    const next = buildLandscapeGeometryAsset({
      shape, name: asset ? `${asset.name} (edited)` : node.name,
      defaultMaterialId: t.layerStack.base.materialId ?? null, thumbnail: hillshadeThumbnail(shape),
    })
    commitLandscapeGeometry(next)
    // Its own heights ARE the asset now; what they differ by from the asset as stored is its 16-bit rounding, which
    // the link does not count as an edit.
    linkLandscape(t, next, { keepCurrentHeights: true })
    Logger.info(`Saved “${next.name}” as Landscape Geometry`, 'Studio')
    changed()
  }

  /** This landscape's edits into its asset; every other landscape following it rebases onto the new shape. */
  const saveEdits = () => {
    if (!asset) return
    const t = node.terrain
    const shape = shapeOfLandscape(t)
    const next = buildLandscapeGeometryAsset({ shape, name: asset.name, previous: asset, thumbnail: hillshadeThumbnail(shape) })
    if (next.revision === asset.revision) { Logger.info(`“${asset.name}” already has this shape`, 'Studio'); return }
    // This landscape first, onto the new revision with no edits left, so the commit's rebase passes over it.
    linkLandscape(t, next, { keepCurrentHeights: true })
    commitLandscapeGeometry(next)
    Logger.info(`Saved the edits into “${asset.name}”`, 'Studio')
    changed()
  }

  const unlink = () => {
    node.terrain.setGeometryLink(null)
    changed()
  }

  /** Take an asset's shape (and its landscape material, when it names one) and follow it. */
  const follow = (g: LandscapeGeometryAsset, keepCurrentHeights = false) => {
    const t = node.terrain
    const material = g.defaultMaterialId ? terrainMaterials.find(m => m.id === g.defaultMaterialId) : undefined
    if (material && !keepCurrentHeights && t.layerStack.base.materialId !== material.id) assignLandscapeMaterial(t, 'base', material, { skipAutoGenerate: true })
    linkLandscape(t, g, { keepCurrentHeights })
    if (keepCurrentHeights) node.removeVariable(CREATOR_WORLD_VAR)
    changed()
  }

  return (
    <div className='pt-2 border-t border-control space-y-2'>
      {worldGeometry && (
        <div className='flex items-center gap-2 rounded border border-primary/40 bg-primary/10 px-2 py-1 text-ui'>
          <span className='flex-1'>“{worldGeometry.name}” is a Landscape Geometry asset now.</span>
          <Button size='sm' onClick={() => follow(worldGeometry, true)}
            title='Follow it, keeping this landscape as it is: what it differs by becomes its own edits, and the next revision from Cleo Creator reaches it'>Link</Button>
        </div>
      )}
      {link ? (
        <>
          <div className='flex items-center gap-2 text-ui'>
            <span className='flex-1 truncate' title='The Landscape Geometry this landscape follows'>
              Follows <b>{asset?.name ?? 'a missing geometry'}</b>{hasOwnEdits(terrain) ? ', with edits of its own' : ''}
            </span>
            <Button size='sm' variant='ghost' onClick={unlink} title={UNLINK_HINT}>Unlink</Button>
          </div>
          <div className='flex gap-1'>
            {!fromCreator && <Button size='sm' className='flex-1' disabled={!asset} onClick={saveEdits} title={SAVE_EDITS_HINT}>Save edits to asset</Button>}
            <Button size='sm' className='flex-1' onClick={saveAsNew} title={SAVE_NEW_HINT}>Save as new geometry</Button>
          </div>
          {fromCreator && (
            <Hint>From Cleo Creator: its next revision reaches this landscape with these edits on top. Save as new geometry to make an asset of the project’s own.</Hint>
          )}
        </>
      ) : (
        <div className='flex gap-1'>
          <Button size='sm' className='flex-1' onClick={saveAsNew} title={SAVE_NEW_HINT}>Save geometry as asset</Button>
          {landscapeGeometries.length > 0 && (
            <Popover align='right' title={FOLLOW_HINT} trigger={<span className='text-ui px-2'>Follow ▾</span>}>
              {close => (
                <div data-cleo-overlay className='flex flex-col p-1 text-ui min-w-[170px]'>
                  {landscapeGeometries.map(g => <MenuItem key={g.id} onClick={() => { close(); follow(g) }}>{g.name}</MenuItem>)}
                </div>
              )}
            </Popover>
          )}
        </div>
      )}
    </div>
  )
}
