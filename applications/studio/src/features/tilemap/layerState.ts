import type { TilemapLayer } from 'cleo'
import type { TilemapBrushSettings } from './tilemapBrushStore'

// What stands between a layer and the brush: a pure module, so the toolbar's chip, the brush's refusal and the tests
// read one rule.

/**
 * Why the brush will not paint `layer` now, or null when it will: a locked layer is left alone, a hidden one (by hand,
 * or another soloed) is not painted blind, and a layer with no tileset has nothing to paint with (the eraser, the
 * picker and Select excepted, which need none). The Room tool draws no tiles, so nothing refuses it.
 */
export function paintRefusal(layer: TilemapLayer, b: Pick<TilemapBrushSettings, 'tool' | 'hiddenLayerIds' | 'soloLayerId'>): string | null {
  if (b.tool === 'room') return null
  if (layer.cfg.locked) return `“${layer.cfg.name}” is locked: unlock it in Tilemap Layers to paint it.`
  const hidden = b.soloLayerId ? b.soloLayerId !== layer.cfg.id : b.hiddenLayerIds.includes(layer.cfg.id)
  if (hidden) return `“${layer.cfg.name}” is hidden in the view: show it in Tilemap Layers to paint it.`
  if (!layer.cfg.tilesetId && b.tool !== 'eraser' && b.tool !== 'eyedropper' && b.tool !== 'select')
    return `“${layer.cfg.name}” has no tileset: pick one in Tilemap Tools.`
  return null
}

/** The minimum of a Tilemap the layer order works on. */
export interface LayerStack<L extends { cfg: { order: number } }> {
  readonly layers: readonly L[]
  moveLayer(from: number, to: number): void
}

/**
 * The layers as the panel lists them: the one drawn on top first. By draw band (`order`), then by place in the stack,
 * which is how the renderer breaks a tie.
 */
export function layersTopFirst<L extends { cfg: { order: number } }>(map: LayerStack<L>): L[] {
  return map.layers.map((layer, i) => ({ layer, i }))
    .sort((a, b) => (b.layer.cfg.order - a.layer.cfg.order) || (b.i - a.i))
    .map(e => e.layer)
}

/**
 * Move the layer at `from` in the panel's list (top first) to `to`, and make the map draw them in the new order: the
 * stack takes the list's order (bottom first), and the layers trade their draw bands, so the set of bands is kept (a
 * layer pushed to band 5 to draw over another map stays a band 5 layer's place) while the order follows the list.
 */
export function reorderLayers<L extends { cfg: { order: number } }>(map: LayerStack<L>, from: number, to: number): boolean {
  const list = layersTopFirst(map)
  if (from === to || from < 0 || from >= list.length) return false
  const [moved] = list.splice(from, 1)
  list.splice(Math.max(0, Math.min(list.length, to)), 0, moved)
  const bottomFirst = list.reverse()
  const bands = map.layers.map(l => l.cfg.order).sort((a, b) => a - b)
  bottomFirst.forEach((layer, i) => { layer.cfg.order = bands[i] })
  bottomFirst.forEach((layer, i) => {
    const at = map.layers.indexOf(layer)
    if (at !== i) map.moveLayer(at, i)
  })
  return true
}
