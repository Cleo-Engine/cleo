// What Studio's 2D view tells the app-kit's 2D camera each frame (View2DContext): the view's height, where the
// cursor is in it, and the pixel the wheel zooms by. The camera keeps the scene under the cursor with them.

import { InputSystem, type CleoEngine, type Node, type Scene } from 'cleo'
import type { View2DContext } from '@cleo/app-kit/engine/viewCamera'
import { scenePixelsPerUnit } from '../../utils/pixelsPerUnit'
import { findGridMap, gridSpacingFor2D, sameGridSpacing, type GridNodeLike, type GridSpacing2D } from '../../utils/grid2D'
import type { ProjectTwoDSettings } from '../options/projectSettings'

// A scene's Camera 2D is found by walking its nodes; read every frame by the view, so remembered for a moment.
const ppuCache = new WeakMap<Scene, { at: number; ppu: number; project: number }>()
const PPU_CACHE_MS = 500

/** The scene's art pixels per unit (its Camera 2D's, else the project's), looked up at most twice a second. */
export function sceneArtPpu(scene: Scene | null | undefined, twoD: ProjectTwoDSettings, now: number = performance.now()): number {
  if (!scene) return twoD.pixelsPerUnit
  const hit = ppuCache.get(scene)
  if (hit && now - hit.at < PPU_CACHE_MS && hit.project === twoD.pixelsPerUnit) return hit.ppu
  const ppu = scenePixelsPerUnit(scene.nodes as Iterable<any>, twoD)
  ppuCache.set(scene, { at: now, ppu, project: twoD.pixelsPerUnit })
  return ppu
}

/**
 * The cursor in normalized device coordinates of the rectangle `view` (client pixels), from a point in client
 * pixels; null when the point is outside it.
 */
export function cursorNdc(clientX: number, clientY: number, view: { left: number; top: number; width: number; height: number }): [number, number] | null {
  if (!(view.width > 0 && view.height > 0)) return null;
  const nx = ((clientX - view.left) / view.width) * 2 - 1;
  const ny = 1 - ((clientY - view.top) / view.height) * 2;
  return nx >= -1 && nx <= 1 && ny >= -1 && ny <= 1 ? [nx, ny] : null;
}

// The map the grid falls back on (the scene's first visible one) is found by walking the nodes, so remembered for a
// moment; its position is read live, so the lines follow a map being dragged.
const gridMapCache = new WeakMap<Scene, { at: number; node: Node | null }>()
// What each engine's grid was last spaced to, so the renderer only hears about a change.
const appliedSpacing = new WeakMap<CleoEngine, GridSpacing2D | null>()
// The map that spacing came from (null: the world's unit grid), for what a 2D drag snaps to (snap2D.ts).
const appliedMap = new WeakMap<CleoEngine, Node | null>()

/**
 * Space the 2D grid this frame: on the first of `preferIds` that is a square-celled tilemap (the map being painted,
 * then the selection), else the scene's first visible one, with the art pixel `ppu` as the fine step.
 */
export function apply2DGrid(instance: CleoEngine, preferIds: readonly (string | null | undefined)[], ppu: number, now: number = performance.now()): void {
  const scene = instance.scene
  if (!scene) return
  const preferred = preferIds.map(id => (id ? scene.getNodeById(id) ?? null : null))
  let map = findGridMap(preferred as (GridNodeLike | null)[], [])
  if (!map) {
    const hit = gridMapCache.get(scene)
    if (hit && now - hit.at < PPU_CACHE_MS) map = hit.node as GridNodeLike | null
    else {
      const found = findGridMap([], scene.nodes as Iterable<any>) as Node | null
      gridMapCache.set(scene, { at: now, node: found })
      map = found as GridNodeLike | null
    }
  }
  const spacing = gridSpacingFor2D(map, ppu)
  appliedMap.set(instance, map as Node | null)
  if (sameGridSpacing(appliedSpacing.get(instance) ?? null, spacing)) return
  appliedSpacing.set(instance, spacing)
  instance.renderer.setGridSpacing(spacing)
}

/** Put the grid back to its 3D spacing (1 unit squares, 0.1 fine, 10 coarse), without Tilemap mode's hover glow. */
export function reset2DGrid(instance: CleoEngine): void {
  appliedSpacing.set(instance, null)
  appliedMap.set(instance, null)
  instance.renderer.setGridSpacing()
  instance.renderer.setGridHover(null)
}

/** The grid the 2D view shows now and the map it is on, or nulls in 3D (or before the first 2D frame). */
export function current2DGrid(instance: CleoEngine): { spacing: GridSpacing2D | null; map: Node | null } {
  return { spacing: appliedSpacing.get(instance) ?? null, map: appliedMap.get(instance) ?? null }
}

/** The 2D view's context this frame; `pixelZoomPpu` 0 zooms smoothly. */
export function view2DContext(instance: CleoEngine, pixelZoomPpu: number): View2DContext {
  const rect = instance.viewRect();
  const snapshot = InputSystem.instance.deviceSnapshot;
  const canvas = InputSystem.instance.canvas;
  let cursor: [number, number] | null = null;
  if (snapshot && canvas) {
    // The pointer's position is canvas pixels (from the canvas's own box); the view is in client pixels.
    const box = canvas.getBoundingClientRect();
    cursor = cursorNdc(box.left + snapshot.pointer.px, box.top + snapshot.pointer.py, rect);
  }
  return { heightPx: rect.height, cursor, pixelZoomPpu };
}
