import { InputSystem } from 'cleo';
import type { CleoEngine } from 'cleo';

/**
 * Mouse capture for viewport drags (camera orbit/pan, gizmo handles).
 *
 * These three names are kept, but the lock itself is no longer taken here: `InputSystem` is the single
 * owner of `requestPointerLock`/`exitPointerLock` in the whole app, and these delegate to it. Two
 * callers racing for the lock is not a theoretical problem — a browser REJECTS a re-lock issued too soon
 * after an exit, so a gizmo drag and a click-to-capture firing together used to leave the viewport
 * uncaptured with nothing to say why.
 *
 * The lock still targets the CANVAS, inside InputSystem: it flips `pointerLocked` only when
 * `document.pointerLockElement` is the canvas it bound to, and that flag is what turns pointer bindings
 * into relative motion. Locking the viewport div would leave the camera on a frozen cursor.
 *
 * Callers must not assume the lock succeeded.
 */
export function captureViewport(_instance: CleoEngine | null): void {
  InputSystem.instance.requestPointerLock();
}

export function releaseViewport(): void {
  InputSystem.instance.releasePointerLock();
}

export const isViewportCaptured = (): boolean => !!document.pointerLockElement;

// The mouse's pointer id, from its last press: `setPointerCapture` needs one and a mousemove does not carry it.
let mousePointerId: number | null = null;
let watching = false;
function watchMousePointer(): void {
  if (watching || typeof window === 'undefined') return;
  watching = true;
  window.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse') mousePointerId = e.pointerId; }, true);
}
watchMousePointer();

/**
 * Pointer capture for a 2D view's drag: the cursor stays visible and keeps its position (a grab pan needs both),
 * and the canvas still gets every move while the cursor is outside it, which is what the lock gave a 3D orbit.
 */
export function capturePointer2D(instance: CleoEngine | null): void {
  const canvas = InputSystem.instance.canvas ?? instance?.renderer?.canvas ?? null;
  if (!canvas || mousePointerId === null) return;
  try { canvas.setPointerCapture(mousePointerId); } catch { /* the press already ended */ }
}

export function releasePointer2D(instance: CleoEngine | null): void {
  const canvas = InputSystem.instance.canvas ?? instance?.renderer?.canvas ?? null;
  if (!canvas || mousePointerId === null) return;
  try { if (canvas.hasPointerCapture(mousePointerId)) canvas.releasePointerCapture(mousePointerId); } catch { /* ignore */ }
}
