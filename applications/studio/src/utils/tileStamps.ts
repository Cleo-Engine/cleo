import { Tilemap, chunkKey, stampAnchor, stampInto, stampedChunks, type Node, type Scene, type TilemapNode } from 'cleo'
import { TEMPLATE_ID_VAR } from './templates'

// TILE STAMPS: a tilemap inside a placed template copy lays its tiles onto the scene's own tilemap (the host), as a
// brush lays a block (engine: graphics/tilemap/stamp.ts). Studio shows it (the preview below, drawn by the 2D pass
// through Tilemap.editorPreview), and a build bakes it into the host (features/publish/bakeTileStamps.ts), so a
// published scene holds one tilemap. The rule is the same in all of them:
//
//  - a STAMP is a tilemap at or inside a placed copy (a node carrying __templateId), with its `stamp` switch on;
//  - the HOST is the first tilemap, in scene order (breadth first), not inside any copy;
//  - with no host nothing is stamped, and the templates' tilemaps stay maps of their own.
//
// In a template's tab the template's root carries the copy marker too: it is not a copy there (`tabRootId`), so the
// template's own tilemap is the host of the copies placed in it.

/** The host and the stamps of a node tree, in tree order. */
export interface StampSet<T> {
  host: T | null
  stamps: T[]
}

/** Whether `node` is at or inside a placed copy: some node at or above it carries the copy marker. */
function inCopy(node: Node, tabRootId: string | null): boolean {
  for (let n: Node | null = node; n; n = n.parent) if (n.getVariable(TEMPLATE_ID_VAR) && n.id !== tabRootId) return true
  return false
}

/**
 * The host and the stamps among live nodes, in scene order (breadth first, as `scene.tilemaps` lists them), skipping
 * nodes on their way out and Studio's own. Reads only the tilemaps and their ancestors: cheap enough for every frame.
 */
export function findTileStamps(scene: Scene, tabRootId: string | null = null): StampSet<TilemapNode> {
  const out: StampSet<TilemapNode> = { host: null, stamps: [] }
  const maps = scene.tilemaps
  if (maps.size < 2) return out
  for (const map of maps) {
    if (map.markForRemoval || map.isEditorOwned) continue
    if (!inCopy(map, tabRootId)) { if (!out.host) out.host = map }
    else if (map.stamp !== false) out.stamps.push(map)
  }
  return out
}

/** The same rule over a serialized tree (a scene's `json.scene`), breadth first: the host's and the stamps' JSON. */
export function findTileStampsJson(root: any): StampSet<any> {
  const out: StampSet<any> = { host: null, stamps: [] }
  const queue: { json: any; copy: boolean }[] = (root?.children ?? []).map((json: any) => ({ json, copy: false }))
  for (let i = 0; i < queue.length; i++) {
    const { json, copy: above } = queue[i]
    if (!json || typeof json !== 'object') continue
    const copy = above || !!json.variables?.[TEMPLATE_ID_VAR]?.value
    if (json.type === 'tilemap') {
      if (!copy) { if (!out.host) out.host = json }
      else if (json.stamp !== false) out.stamps.push(json)
    }
    for (const child of json.children ?? []) queue.push({ json: child, copy })
  }
  return out
}

/**
 * The host as it will be with `stamps` laid on it, for the view: a scratch map of the host's layers (same ids)
 * holding copies of only the chunks the stamps touch, with every stamp laid on it by the engine's own `stampInto`,
 * so the view is exactly what a build and the application make. `keys` names those chunks. Each stamp's anchor on
 * the host comes back in order.
 */
export function buildStampPreview(host: TilemapNode, stamps: readonly TilemapNode[]): {
  map: Tilemap; keys: Set<number>; anchors: [number, number][]
} {
  const src = host.tilemap
  src.setOrigin(host.worldPosition)
  const anchors = stamps.map(s => {
    s.tilemap.setOrigin(s.worldPosition)
    return stampAnchor(src, s.tilemap)
  })
  const touched = new Map<number, [number, number]>()
  stamps.forEach((s, i) => {
    for (const [cx, cy] of stampedChunks(s.tilemap, anchors[i])) touched.set(chunkKey(cx, cy), [cx, cy])
  })

  const map = new Tilemap(src.grid)
  map.setOrigin(src.origin)
  map.entityLayer = src.entityLayer
  for (const ts of src.tilesets.values()) map.registerTileset(ts)
  for (const layer of src.layers) {
    const copy = map.addLayer({ ...layer.cfg, parallax: [layer.cfg.parallax[0], layer.cfg.parallax[1]] })
    for (const [cx, cy] of touched.values()) {
      const from = layer.chunkAt(cx, cy, false)
      if (!from || from.count === 0) continue
      const to = copy.chunkAt(cx, cy, true)!
      to.cells.set(from.cells)
      to.tint = from.tint ? from.tint.slice() : null
      to.count = from.count
      to.meshDirty = true
    }
  }
  stamps.forEach((s, i) => stampInto(map, s.tilemap, anchors[i]))
  return { map, keys: new Set(touched.keys()), anchors }
}

/** Studio's preview state off every tilemap of `scene`: no host draws a preview, no map draws as a stamp. */
export function clearStampPreview(scene: Scene): void {
  for (const node of scene.tilemaps) {
    node.editorStamp = null
    if (node.tilemap.editorPreview) {
      node.tilemap.editorPreview.map.dispose()
      node.tilemap.editorPreview = null
    }
  }
}

/**
 * Bring the view's stamp preview up to date with `scene`: the host shows the stamps laid on it and each stamp is
 * drawn there rather than as a map of its own. `last` is the signature the preview was built for; the new one is
 * returned, and nothing is rebuilt while it is unchanged (a paint stroke, a moved copy or an edited template
 * changes it).
 */
export function syncStampPreview(scene: Scene, tabRootId: string | null, last: string): string {
  const { host, stamps } = findTileStamps(scene, tabRootId)
  if (!host || stamps.length === 0) {
    if (last !== '') clearStampPreview(scene)
    return ''
  }
  const sig = stampSignature(host, stamps)
  if (sig === last) return last
  clearStampPreview(scene)
  const { map, keys, anchors } = buildStampPreview(host, stamps)
  host.tilemap.editorPreview = { map, keys }
  stamps.forEach((s, i) => { s.editorStamp = { host, anchor: anchors[i] } })
  return sig
}

/** A number per map object: a copy rebuilt from its template has a new map whose version may read the same. */
const serials = new WeakMap<Tilemap, number>()
let nextSerial = 1
const serialOf = (map: Tilemap): number => {
  let n = serials.get(map)
  if (n === undefined) { n = nextSerial++; serials.set(map, n) }
  return n
}

function stampSignature(host: TilemapNode, stamps: readonly TilemapNode[]): string {
  const part = (n: TilemapNode) => {
    const p = n.worldPosition
    return `${n.id}:${serialOf(n.tilemap)}:${n.tilemap.version}:${p[0]},${p[1]}`
  }
  // The dimming of the layers not being painted is built into the meshes: the stamped chunks follow it too.
  const alpha = host.tilemap.layers.map(l => l.editorAlpha).join(',')
  return [part(host), alpha, ...stamps.map(part)].join('|')
}
