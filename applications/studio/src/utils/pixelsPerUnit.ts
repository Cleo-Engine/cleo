// The art pixel of a 2D scene: how many art pixels make a world unit. Studio's 2D view zooms by it (1:1 shows one
// art pixel on one screen pixel), the grid's fine lines and the pixel snap step by it, and a new tileset or Camera 2D
// starts from it.
//
// A scene with a Camera 2D says it itself (the application is drawn at that camera's pixels per unit); any other scene
// takes the project's (Options ▸ Project ▸ General ▸ 2D).

import type { ProjectTwoDSettings } from '../features/options/projectSettings'

/** The structural slice of a node this reads, so the module needs no `cleo` import (and stays testable). */
interface NodeLike { nodeType: string; pixelsPerUnit?: unknown; isEditorOwned?: boolean; name?: string }

/** The pixels per unit of the scene's Camera 2D, or 0 when it has none. */
export function cameraPixelsPerUnit(nodes: Iterable<NodeLike>): number {
  for (const node of nodes) {
    if (node.nodeType !== 'camera2D' || node.isEditorOwned || node.name?.startsWith('__editor__')) continue;
    const ppu = node.pixelsPerUnit;
    if (typeof ppu === 'number' && Number.isFinite(ppu) && ppu > 0) return ppu;
  }
  return 0;
}

/** The scene's art pixels per unit: its Camera 2D's, else the project's. */
export function scenePixelsPerUnit(nodes: Iterable<NodeLike> | null | undefined, twoD: ProjectTwoDSettings): number {
  return (nodes ? cameraPixelsPerUnit(nodes) : 0) || twoD.pixelsPerUnit;
}
