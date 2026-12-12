import { InputSystem, type CleoEngine } from 'cleo';

/**
 * The pointer in normalized device coordinates (-1..1, +y up) of `instance`'s view -- the editing pane of a split
 * viewport -- or null when it is outside the view, or locked by a look drag (its position then stops moving).
 */
export function viewCursorNdc(instance: CleoEngine): [number, number] | null {
  const snapshot = InputSystem.instance.deviceSnapshot;
  const canvas = InputSystem.instance.canvas;
  if (!snapshot || !canvas || !instance.viewport) return null;
  if (typeof document !== 'undefined' && document.pointerLockElement) return null;
  // The pointer's position is in canvas pixels (from the canvas's own box); the view rect is in client pixels.
  const box = canvas.getBoundingClientRect();
  const view = instance.viewRect();
  if (!(view.width > 0 && view.height > 0)) return null;
  const nx = ((box.left + snapshot.pointer.px - view.left) / view.width) * 2 - 1;
  const ny = 1 - ((box.top + snapshot.pointer.py - view.top) / view.height) * 2;
  return nx >= -1 && nx <= 1 && ny >= -1 && ny <= 1 ? [nx, ny] : null;
}
