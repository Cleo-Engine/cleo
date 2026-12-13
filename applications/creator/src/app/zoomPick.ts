import { Raycaster, type CleoEngine, type Scene } from 'cleo';
import type { CursorZoomContext, Vec3 } from '@cleo/app-kit/engine/cursorZoom';
import { viewCursorNdc } from '@cleo/app-kit/engine/viewCursor';

// What the Creator's wheel zooms to, in every tool (app-kit cursorZoom.ts): the first landscape or mesh under the
// cursor on the stage (the World's terrain, a plant, the floor, a figure's box). The context is built every frame but
// read only on a frame with a wheel reading, so the cursor and the raycast cost nothing otherwise.

/** A ray that misses the terrain stops being followed this far out, metres (a world is at most 16 km across). */
const TERRAIN_REACH = 20000;

/** The first point a ray meets on the stage's landscapes or meshes, or null. */
export function stagePointAlong(scene: Scene, origin: Vec3, direction: Vec3): Vec3 | null {
  let best: Vec3 | null = null;
  let bestDistance = Infinity;
  for (const landscape of scene.landscapes) {
    if (!landscape.visible) continue;
    const p = landscape.terrain?.raycast(origin, direction, TERRAIN_REACH);
    if (!p) continue;
    const d = Math.hypot(p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]);
    if (d < bestDistance) { bestDistance = d; best = [p[0], p[1], p[2]]; }
  }
  const hit = Raycaster.raycast({ origin, direction }, [...scene.modelsExceptTerrain], bestDistance)[0];
  if (hit && hit.distance < bestDistance) best = [hit.point[0], hit.point[1], hit.point[2]];
  return best;
}

/** The zoom context of the Creator's view; `fallback` picks when the stage has nothing under the cursor. */
export function creatorZoomContext(instance: CleoEngine, scene: Scene, fallback?: (origin: Vec3, direction: Vec3) => Vec3 | null): CursorZoomContext {
  return {
    get cursor() { return viewCursorNdc(instance); },
    pick: (origin, direction) => stagePointAlong(scene, origin, direction) ?? fallback?.(origin, direction) ?? null,
  };
}
