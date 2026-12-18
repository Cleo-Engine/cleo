import { TilemapNode, stampLayerKey } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { TilemapIcon } from '../../sceneInspector/nodeIcons'
import { DocScope, Hint, PropertyRow, PropertyTable, Select, ICON_CATEGORY_TEXT } from '@cleo/app-kit/ui'
import { templateInstanceRootOf } from '../../../utils/templates'
import { useCleoEngine } from '../../EngineContext'
import DeclaredSections, { useNodeTick } from '../../properties/DeclaredSections'

// Node inspector for a TilemapNode: the grid layout every cell coordinate is interpreted through, plus the
// map-wide settings that are not per-layer. Its rows are the tilemap's declared properties
// (src/properties/sprites.ts); the entity layer, picked from the map's own layers, is the card's.

/**
 * What a template's tilemap does to the scene's map (utils/tileStamps.ts): the map it is stamped onto and the layers
 * it writes, the ones it adds marked; or that the scene has no map to stamp onto. Null for any other tilemap.
 */
function stampNote(node: TilemapNode, editingTemplate: boolean): string | null {
  const stamp = node.editorStamp
  if (!stamp) {
    if (!node.stamp || editingTemplate || !templateInstanceRootOf(node)) return null
    return 'The scene has no tilemap of its own to stamp onto: this one shows as a map of its own.'
  }
  const host = stamp.host.tilemap
  const layers = node.tilemap.layers.filter(l => l.tileCount > 0).map(l => {
    const key = stampLayerKey(l.cfg.name)
    const matched = host.layers.some(h => stampLayerKey(h.cfg.name) === key && h.cfg.tilesetId === l.cfg.tilesetId)
    return matched ? l.cfg.name : `${l.cfg.name} (new layer)`
  })
  return `Stamped onto ${stamp.host.name}${layers.length ? `: ${layers.join(', ')}` : ''}.`
}

export default function TilemapEditor(props: { node: TilemapNode }) {
  const { eventEmitter, editingTemplate } = useCleoEngine()
  useNodeTick(props.node)
  const tilemap = props.node.tilemap
  const note = stampNote(props.node, editingTemplate)

  return (
    <DocScope page='studio/tilemap-2d'>
    <Collapsable title='Tilemap' icon={<TilemapIcon />} iconClassName={ICON_CATEGORY_TEXT.twoD} persistKey='node.tilemap' defaultOpen>
      <div className='w-full p-2'>
        <DeclaredSections node={props.node} />
        {note && <Hint className='mb-2'>{note}</Hint>}
        <PropertyTable columns={['45%', '55%']}>
          <PropertyRow label='Entity layer'>
            <Select value={tilemap.entityLayer}
              onChange={(e) => { tilemap.entityLayer = Number(e.target.value); eventEmitter.emit('SCENE_CHANGED', { kind: 'component', node: props.node }) }}>
              {tilemap.layers.map((l, i) => <option key={i} value={i}>{l.cfg.name}</option>)}
            </Select>
          </PropertyRow>
          <PropertyRow label='Layers' divider={false}>
            <span className='text-ui-sm text-muted'>{tilemap.layers.length}</span>
          </PropertyRow>
        </PropertyTable>
      </div>
    </Collapsable>
    </DocScope>
  )
}
