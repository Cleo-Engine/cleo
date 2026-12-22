import { createContext, useContext } from 'react';

/**
 * Per-category visibility of the viewport's debug/helper overlays, split into an independent EDITOR
 * channel (authoring) and RUNTIME channel (in-Studio Play). The state lives in EngineProvider; the
 * reconcilers read it via a ref, and toggling emits DEBUG_VISIBILITY_CHANGED so they re-run.
 * Every helper is an `__editor__`/`__debug__`-named node, which buildAppData strips from any build.
 */

export type DebugCategory =
  | 'colliders'
  | 'triggers'
  | 'icons'
  | 'boundingBoxes'
  | 'skeleton'
  | 'animation'
  | 'cameraPreview'
  | 'foliageColliders'
  | 'windField'
  | 'tileCollision'
  | 'lightOccluders'
  | 'particles'
  | 'ui'
  | 'grid';

export type DebugChannel = 'editor' | 'runtime';

/**
 * What the viewport's scene draws, for the menu: '2D' for a 2D scene drawn by the flat 2D frame, '3D'
 * otherwise -- a 3D scene, a staging scene, or a 2D scene on the Full 3D pipeline, which draws 3D content.
 * See `overlayDimensionOf` (utils/sceneDimension.ts).
 */
export type OverlayDimension = '2D' | '3D';

export interface DebugCategoryState { editor: boolean; runtime: boolean; }
export type DebugVisibility = Record<DebugCategory, DebugCategoryState>;

export interface DebugCategoryMeta {
  key: DebugCategory;
  label: string;
  /** False for editor-chrome that has no meaning in the running application (the reference grid). */
  runtimeAvailable: boolean;
  /**
   * The one kind of scene the row means something in; absent, both. A row that does not apply is left out
   * of the menu and treated as off (`effectiveDebugVisibility`), whatever its stored switches say.
   */
  only?: OverlayDimension;
  /** Means something only while the application runs (Play or Simulate): it has no Studio switch. See `switchesFor`. */
  whileRunning?: boolean;
}

/** Menu order + labels; grid last. */
export const DEBUG_CATEGORIES: DebugCategoryMeta[] = [
  { key: 'colliders', label: 'Collision wireframes', runtimeAvailable: true },
  { key: 'triggers', label: 'Trigger volumes', runtimeAvailable: true },
  // Every marker Studio draws for a node that has no look of its own: the billboards of lights,
  // sounds (and a selected spatial sound's falloff sphere), light probes, exposure volumes, decals,
  // particle systems, force fields and navmeshes, the camera bodies, and a 2D world's room outlines and
  // Camera 2D frames. Only the icons: a selected decal's or volume's box is drawn regardless, like the
  // navmesh bake volume, since selecting the node is the request to see it. (A 2D body's box is a
  // collision wireframe and an Area 2D's a trigger volume, under the two rows above.)
  { key: 'icons', label: 'Studio icons', runtimeAvailable: true },
  { key: 'boundingBoxes', label: 'Bounding boxes', runtimeAvailable: true },
  { key: 'skeleton', label: 'Skeletons', runtimeAvailable: true, only: '3D' },
  // A card over each model playing an animation (AnimationCardsOverlay.tsx): what it plays, and its blend while a
  // blend space plays. Animations play only while the application runs, so only its Runtime switch does anything; it
  // can be set beforehand.
  { key: 'animation', label: 'Animation cards', runtimeAvailable: true, only: '3D', whileRunning: true },
  // A card beside the selected camera (in the view's corner for a Camera 2D) showing what it shows, as the application
  // will draw it (CameraPreviewOverlay.tsx, Renderer.setCameraPreview). On by default in Studio; its Runtime switch is Simulate's, where the view is Studio's
  // camera too (in Play the viewport already looks through the application's).
  { key: 'cameraPreview', label: 'Camera preview', runtimeAvailable: true },
  // The colliders foliage props get in Play, drawn on the scattered instances near the camera — the same
  // disc and cap the physics uses — so a trunk collider can be checked against the trunks it stands on.
  { key: 'foliageColliders', label: 'Foliage colliders', runtimeAvailable: true, only: '3D' },
  // The scene's wind field (utils/windFieldOverlay.ts): arrows of the air round the camera, tracers carried
  // by it, and the Force Fields that move it. Off by default, and shown anyway while the Wind node or such a
  // field is selected. Only in a scene with a Wind node (debugCategoryShown).
  { key: 'windField', label: 'Wind field', runtimeAvailable: true, only: '3D' },
  // A 2D scene's tilemaps as the 2D physics reads them: the outline of their solid regions, one-way platforms' tops and
  // slopes' floor lines (utils/editorHelpers.ts ensureTileCollision). Off by default: over a painted level it is a lot
  // of lines, wanted while laying out collision rather than all the time.
  { key: 'tileCollision', label: 'Tile collision', runtimeAvailable: true, only: '2D' },
  // The Light Occluder 2Ds' outlines (editorHelpers ensureCollider2DOutline, lilac): they draw nothing in the
  // application, so this is how they are seen, placed and picked. On by default, as the collision wireframes are.
  { key: 'lightOccluders', label: 'Light occluders', runtimeAvailable: true, only: '2D' },
  // Not an overlay: whether particle systems SIMULATE while authoring.
  // Editor only — a playing application always simulates them.
  { key: 'particles', label: 'Preview particles', runtimeAvailable: false },
  // The application's UI nodes over the viewport. Off while authoring the scene, where a HUD only hides the world
  // being edited; always on in UI mode (the subject there) and in Play (the application draws its own UI).
  { key: 'ui', label: 'UI', runtimeAvailable: false },
  // Runtime-capable even though the grid is renderer chrome rather than a scene node: EngineContext's
  // reconcile asserts `setGridVisible` from whichever channel is in force, so Play honours this switch.
  { key: 'grid', label: 'Reference grid', runtimeAvailable: true },
];

const META = new Map(DEBUG_CATEGORIES.map(m => [m.key, m]));

/** Which of a row's switches can be changed: the Studio one unless the row means something only while the application runs. */
export function switchesFor(meta: DebugCategoryMeta): { editor: boolean; runtime: boolean } {
  return { editor: !meta.whileRunning, runtime: meta.runtimeAvailable };
}

/**
 * Whether the menu lists a row for `scene`, drawn as `dim`: one that applies to that kind of scene, and the Wind field
 * only when the scene has a Wind node (there is no wind field without one).
 */
export function debugCategoryShown(key: DebugCategory, dim: OverlayDimension, scene: { wind?: unknown } | null | undefined): boolean {
  if (!debugCategoryApplies(key, dim)) return false;
  if (key === 'windField') return !!scene?.wind;
  return true;
}

/** Whether a row means something in a scene that draws as `dim`: shown in the menu, and drawn. */
export function debugCategoryApplies(key: DebugCategory, dim: OverlayDimension): boolean {
  const only = META.get(key)?.only;
  return !only || only === dim;
}

/**
 * The switches in force for a scene that draws as `dim`: the stored ones, with every row that does not
 * apply off in both channels. The stored settings are untouched, so a 3D scene gets them back; and a row
 * the menu does not show cannot be stuck on (a navmesh left in a scene switched to 2D draws nothing).
 */
export function effectiveDebugVisibility(v: DebugVisibility, dim: OverlayDimension): DebugVisibility {
  let out: DebugVisibility | null = null;
  for (const { key } of DEBUG_CATEGORIES) {
    if (debugCategoryApplies(key, dim) || (!v[key].editor && !v[key].runtime)) continue;
    out ??= { ...v };
    out[key] = { editor: false, runtime: false };
  }
  return out ?? v;
}

// These categories default to Editor-on; every other overlay defaults off and is opted into. Runtime is
// off for all.
const EDITOR_ON_BY_DEFAULT = new Set<DebugCategory>(['colliders', 'triggers', 'icons', 'cameraPreview', 'foliageColliders', 'lightOccluders', 'particles', 'grid']);

/**
 * The rows `icons` replaced, one per kind of marker. A blob saved before it has these instead: the one
 * switch is on in a channel if any of them was.
 */
const ICON_ROWS_BEFORE = ['lights', 'cameras', 'probes', 'exposureVolumes', 'decals', 'sounds', 'effects'] as const;

export function defaultDebugVisibility(): DebugVisibility {
  const out = {} as DebugVisibility;
  for (const { key } of DEBUG_CATEGORIES) out[key] = { editor: EDITOR_ON_BY_DEFAULT.has(key), runtime: false };
  return out;
}

const STORAGE_KEY = 'cleo_debug_visibility_v1';

/** Load persisted settings, filling in any category added since the blob was written. */
export function loadDebugVisibility(): DebugVisibility {
  const base = defaultDebugVisibility();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const saved = JSON.parse(raw);
    for (const { key } of DEBUG_CATEGORIES) {
      const s = saved?.[key];
      if (s && typeof s === 'object') {
        if (typeof s.editor === 'boolean') base[key].editor = s.editor;
        if (typeof s.runtime === 'boolean') base[key].runtime = s.runtime;
      }
    }
    if (saved && typeof saved === 'object' && !saved.icons) {
      const old = ICON_ROWS_BEFORE.map(k => saved[k]).filter(s => s && typeof s === 'object');
      if (old.length) {
        base.icons.editor = old.some(s => s.editor === true);
        base.icons.runtime = old.some(s => s.runtime === true);
      }
    }
  } catch { /* corrupt blob → defaults */ }
  return base;
}

export function saveDebugVisibility(v: DebugVisibility): void {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(v)); } catch { /* quota/private-mode: skip */ }
}

export interface DebugVisibilityContextValue {
  visibility: DebugVisibility;
  setCategory: (key: DebugCategory, channel: DebugChannel, value: boolean) => void;
}

export const DebugVisibilityContext = createContext<DebugVisibilityContextValue | null>(null);

/** Read the debug-overlay visibility slice. Provided by EngineProvider. */
export function useDebugVisibility(): DebugVisibilityContextValue {
  const ctx = useContext(DebugVisibilityContext);
  if (!ctx) throw new Error('useDebugVisibility must be used within an EngineProvider');
  return ctx;
}
