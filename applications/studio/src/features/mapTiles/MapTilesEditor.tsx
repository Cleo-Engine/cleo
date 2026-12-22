import { useEffect, useState } from 'react'
import { CameraNode, OPEN_MAP_SOURCES, type MapTilesNode } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { DocScope, Hint, ICON_CATEGORY_TEXT } from '@cleo/app-kit/ui'
import { useCleoEngine } from '../EngineContext'
import { MapTilesIcon } from '../sceneInspector/nodeIcons'
import DeclaredSections from '../properties/DeclaredSections'
import { formatBytes } from '../../utils/scanAssets'

// The Map Tiles card (docs/studio/map-tiles.md): what the map is doing, what keeps it from showing, then its declared
// rows (src/properties/mapTiles.ts).

export function MapTilesEditor({ node }: { node: MapTilesNode }) {
  const { eventEmitter } = useCleoEngine()
  const [, bump] = useState(0)
  // It is read as the view needs it, so what it is doing changes with no edit.
  useEffect(() => {
    const t = setInterval(() => bump(x => x + 1), 500)
    return () => clearInterval(t)
  }, [])

  const camera = node.scene ? [...node.scene.cameras].find((c): c is CameraNode => c instanceof CameraNode && c.active) : undefined
  const short = camera && camera.camera.far < Math.min(node.radius, 5000) ? camera : null
  const open = OPEN_MAP_SOURCES.map(s => s.id)
  const own = [node.imagery, node.overlay, node.terrain].some(id => id && !open.includes(id))
  const still = node.pendingTiles

  return (
    <DocScope page='studio/map-tiles'>
      <Collapsable title='Map Tiles' icon={<MapTilesIcon />} iconClassName={ICON_CATEGORY_TEXT.geometry} persistKey='node.mapTiles' defaultOpen>
        <div className='w-full p-2'>
          {node.problem && <Hint className='mb-2'>{node.problem}.{own ? ' Its address is in Options ▸ Project ▸ Data.' : ''}</Hint>}
          {short && <Hint className='mb-2'>{short.name} sees {Math.round(short.camera.far)} m: raise its Far to see the map from it.</Hint>}
          {node.content.capped && <Hint className='mb-2'>Memory holds its detail back: raise it, or bring the Radius or Detail down.</Hint>}
          <p className='mb-2 text-ui-sm text-muted'>
            {node.drawnTiles === 0 && still === 0 ? 'Nothing in view.' : `${node.drawnTiles} tiles in view, ${formatBytes(node.content.pictureBytes)}.`}
            {still > 0 ? ` ${still} on their way.` : ''}
          </p>
          <DeclaredSections node={node} onChange={() => { eventEmitter.emit('SCENE_CHANGED', { kind: 'component', node }); bump(x => x + 1) }} />
        </div>
      </Collapsable>
    </DocScope>
  )
}
