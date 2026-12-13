import { useEffect, type RefObject } from 'react';
import { isTextEntryTarget } from 'cleo';
import type { EngineHostBus } from './EngineHost';
import { captureViewport, isViewportCaptured, releaseViewport } from '../utils/pointerCapture';

/**
 * A camera drag in the viewport captures the mouse, as Studio's viewport does (EngineViewport): any button,
 * once the press has moved 5 px (so a plain click never hides the cursor), and never under a gizmo drag
 * (GIZMO_DRAG_START to GIZMO_DRAG_END on `bus`), which owns the mouse itself. The capture ends when the last
 * button comes up, wherever it does. A right-click in the viewport never opens the browser's menu (a field
 * still gets its own).
 *
 * A press on an overlay (`data-cleo-overlay`) is not the viewport's and is left alone. The lock is granted a moment
 * after it is asked for, so a drag let go before then gives it back as soon as it arrives.
 */
export function useViewportDragCapture(viewportRef: RefObject<HTMLElement>, bus: EngineHostBus | null): void {
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    let down: { x: number; y: number } | null = null;
    let captured = false;
    /** Asked for, but the drag ended before the browser granted it. */
    let late = false;
    let gizmo = false;
    // A gizmo takes the lock itself: a late one is no longer this drag's to give back.
    const onGizmoStart = () => { gizmo = true; late = false; };
    const onGizmoEnd = () => { gizmo = false; };
    const release = () => {
      down = null;
      if (!captured) return;
      captured = false;
      if (isViewportCaptured()) releaseViewport();
      else late = true;
    };
    const onLockChange = () => {
      if (!late) return;
      late = false;
      if (isViewportCaptured() && !captured && !gizmo) releaseViewport();
    };
    const onLockError = () => { late = false; };
    const onDown = (e: MouseEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.('[data-cleo-overlay]')) return;
      if (!down) down = { x: e.clientX, y: e.clientY };
    };
    const onMove = (e: MouseEvent) => {
      if (!down || captured || gizmo || !e.buttons) return;
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) <= 5) return;
      captured = true;
      late = false;
      captureViewport(null);
    };
    const onUp = (e: MouseEvent) => { if (!e.buttons) release(); };
    const onMenu = (e: MouseEvent) => { if (!isTextEntryTarget(e.target)) e.preventDefault(); };
    el.addEventListener('mousedown', onDown);
    el.addEventListener('contextmenu', onMenu);
    document.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('blur', release);
    document.addEventListener('pointerlockchange', onLockChange);
    document.addEventListener('pointerlockerror', onLockError);
    bus?.on('GIZMO_DRAG_START', onGizmoStart);
    bus?.on('GIZMO_DRAG_END', onGizmoEnd);
    return () => {
      el.removeEventListener('mousedown', onDown);
      el.removeEventListener('contextmenu', onMenu);
      document.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('blur', release);
      document.removeEventListener('pointerlockchange', onLockChange);
      document.removeEventListener('pointerlockerror', onLockError);
      bus?.off('GIZMO_DRAG_START', onGizmoStart);
      bus?.off('GIZMO_DRAG_END', onGizmoEnd);
      release();
    };
  }, [viewportRef, bus]);
}
