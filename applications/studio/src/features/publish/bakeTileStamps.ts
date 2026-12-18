import { Logger, Tilemap, stampAnchor, stampInto, type Scene } from 'cleo'
import { findTileStampsJson } from '../../utils/tileStamps'

// What a build (Play, Play in window, Publish) does with tile stamps (utils/tileStamps.ts): a scene's are laid into
// its tilemap for good, so the application gets one tilemap per scene and spends nothing on them; a template's are
// shipped as Tile Stamp nodes, which lay themselves onto the scene's tilemap when a script spawns a copy.

/** Turn a serialized node into a plain one, keeping its id, name, transform, children, scripts and variables. */
function toPlainNode(json: any): void {
  json.type = 'node'
  delete json.tilemap
  delete json.stamp
}

/**
 * Lay every stamp of a serialized scene into its host and make each stamp node a plain node in its place (so its
 * children, and references to it, stay). World positions are read off the LIVE scene the JSON was serialized from,
 * by id: the JSON alone holds only local transforms. Returns how many stamps were laid.
 */
export function bakeSceneTileStamps(sceneJson: any, scene: Scene): number {
  const { host, stamps } = findTileStampsJson(sceneJson)
  if (!host || stamps.length === 0) return 0
  const hostNode = scene.getNodeById(host.id)
  if (!hostNode) return 0

  const map = Tilemap.deserialize(host.tilemap)
  map.setOrigin(hostNode.worldPosition)
  let laid = 0
  for (const json of stamps) {
    const node = scene.getNodeById(json.id)
    if (!node) {
      Logger.warn(`Tile stamp '${json.name}' is not in the scene it was saved from: left as a tilemap of its own.`, 'Publish')
      continue
    }
    const stamp = Tilemap.deserialize(json.tilemap)
    stamp.setOrigin(node.worldPosition)
    stampInto(map, stamp, stampAnchor(map, stamp))
    stamp.dispose()
    toPlainNode(json)
    laid++
  }
  host.tilemap = map.serialize()
  map.dispose()
  return laid
}

/**
 * A baked template's tilemaps as Tile Stamp nodes (src/core/scene/nodes/tileStampNode.ts): every one with its `stamp`
 * switch on, the root too. A spawned copy lays them onto the scene's tilemap. Returns how many were turned.
 */
export function convertTemplateStamps(root: any): number {
  let turned = 0
  const visit = (json: any): void => {
    if (!json || typeof json !== 'object') return
    if (json.type === 'tilemap' && json.stamp !== false) {
      json.type = 'tileStamp'
      json.tileStamp = json.tilemap
      delete json.tilemap
      delete json.stamp
      turned++
    }
    for (const child of json.children ?? []) visit(child)
  }
  visit(root)
  return turned
}
