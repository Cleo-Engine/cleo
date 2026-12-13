import { LandscapeNode, TilemapNode, type Node, type Scene } from 'cleo'
import type { EditorMode } from '../engineContextTypes'
import { getTilemapBrush, setTilemapBrush } from '../tilemap/tilemapBrushStore'

// The scene's edit modes as one pair, whatever the dimension: Scene and the mode that paints the ground, which is
// Tilemap in a 2D scene and Landscape in a 3D one (the same slot of the mode switch).
//
// - Tab (Options ▸ Studio ▸ Keyboard's `toggleEditMode`), in the viewport, goes from one to the other.
// - Entering the painting mode, or selecting while in it, paints the selected map: the selected tilemap or landscape,
//   or the nearest one above the selected node. Otherwise the mode keeps the map it painted last.

/** The mode Tab goes to from `mode`, or null where it does nothing. */
export function editModeToggle(opts: {
  mode: EditorMode
  tabKind: string
  isPlayMode: boolean
  dimension: '2D' | '3D'
  featureOn: (mode: EditorMode) => boolean
}): EditorMode | null {
  const { mode, tabKind, isPlayMode, dimension, featureOn } = opts
  // Landscape and Tilemap are the scene's, never a template's (ModeSelector offers them only there).
  if (isPlayMode || tabKind !== 'scene') return null
  const paint: EditorMode = dimension === '2D' ? 'tilemap' : 'landscape'
  if (mode === paint) return 'scene'
  if (mode !== 'scene' || !featureOn(paint)) return null
  return paint
}

/** `node` or its nearest ancestor that `is` accepts. */
export function nearestOf<T extends Node>(node: Node | null | undefined, is: (n: Node) => n is T): T | null {
  for (let n = node ?? null; n; n = n.parent) if (is(n)) return n
  return null
}

const isTilemap = (n: Node): n is TilemapNode => n instanceof TilemapNode
const isLandscape = (n: Node): n is LandscapeNode => n instanceof LandscapeNode

/** Point the painting mode at the map the selection belongs to, if it belongs to one. True when the target moved. */
export function targetSelectedMap(scene: Scene, selectedId: string | null, mode: EditorMode,
  landscape: { current: { activeLandscapeId: string | null } }, emit: (event: string) => void): boolean {
  const selected = selectedId ? scene.getNodeById(selectedId) : null
  if (mode === 'tilemap') {
    const map = nearestOf(selected, isTilemap)
    if (!map || map.markForRemoval || getTilemapBrush().activeTilemapId === map.id) return false
    setTilemapBrush({ activeTilemapId: map.id })
    return true
  }
  if (mode === 'landscape') {
    const land = nearestOf(selected, isLandscape)
    if (!land || landscape.current.activeLandscapeId === land.id) return false
    landscape.current.activeLandscapeId = land.id
    emit('TERRAIN_BRUSH_CHANGED')
    return true
  }
  return false
}
