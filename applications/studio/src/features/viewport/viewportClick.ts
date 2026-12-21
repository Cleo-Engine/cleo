import type { EditorMode } from '../engineContextTypes'

/**
 * What a plain click on the viewport's canvas does in each editor mode, and which modes show the transform gizmo's
 * toolbar. Kept apart from EngineViewport so the command palette (MenuBar) and tests can read the same rules.
 */

/**
 * Modes whose viewport is a brush surface, a settings preview or a DOM editor rather than a scene to arrange: no
 * Move/Rotate/Scale buttons, no W/E/R/X, no Gizmo commands in the palette. UI mode drags DOM boxes with its own
 * grips (UIEditorTools), so the 3D toolbar there had nothing to act on.
 */
export const GIZMO_HIDDEN_MODES: readonly EditorMode[] = ['landscape', 'tilemap', 'ui', 'options', 'material', 'terrainMaterial', 'particleSystem', 'spriteEffect', 'animOverview', 'animation', 'animationField']

/**
 * Modes where a click on the canvas does not pick a node: landscape and tilemap paint, options previews, material
 * mode keeps its preview sphere selected, animation and rig modes pick joints, and the particle tab's Properties is
 * the effect stack.
 */
const NO_PICK_MODES: readonly EditorMode[] = ['landscape', 'tilemap', 'options', 'material', 'terrainMaterial', 'stateMachine', 'animation', 'rig', 'animOverview', 'animationField', 'particleSystem', 'spriteEffect']

/**
 * What a click (not the end of a drag) that reached the canvas does in `mode`:
 * - `pick`: select the node under the pointer, or clear the selection on empty space;
 * - `deselect`: UI mode, whose elements take their own clicks above the canvas, so a click that got through
 *   missed them all and clears the selection;
 * - `none`: the mode does not select from the viewport.
 */
export function viewportClickAction(mode: EditorMode): 'pick' | 'deselect' | 'none' {
  if (mode === 'ui') return 'deselect'
  return NO_PICK_MODES.includes(mode) ? 'none' : 'pick'
}
