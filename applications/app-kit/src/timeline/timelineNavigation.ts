import { useEffect, useRef } from 'react';
import { passedDragThreshold } from './timelineMath';

// The navigation every timeline shares, in Studio and the Creator alike: the wheel zooms about the pointer (a sideways
// wheel or a trackpad's sideways swipe pans), a right-button drag pans the view like a hand, and a right-click that
// does not move still opens the menu of what is under it. And the selection rule they share: a click selects one
// item, Ctrl (Cmd on a Mac) + click adds it to the selection or takes it out.

export interface TimelineNavigation {
  /** The wheel over the timeline: zoom about the pointer at `clientX` (a negative `deltaY` zooms in). */
  zoom: (deltaY: number, clientX: number) => void;
  /** Move the view by `dx` pixels: positive shows later in time. */
  pan: (dx: number) => void;
}

/**
 * Wheel-to-zoom and right-drag-to-pan on `ref`'s element, while `enabled`. Native listeners: React's wheel handler
 * is passive and could not stop the page scrolling or zooming. The handlers are read on every event, so they may
 * close over the view's latest zoom and scroll without re-binding.
 */
export function useTimelineNavigation(ref: React.RefObject<HTMLElement | null>, nav: TimelineNavigation, enabled = true): void {
  const navRef = useRef(nav);
  navRef.current = nav;
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    const onWheel = (e: WheelEvent) => {
      // A sideways wheel (or Shift + wheel, which the browser turns sideways) pans; up and down zooms.
      const sideways = Math.abs(e.deltaX) > Math.abs(e.deltaY);
      if (sideways || e.shiftKey) {
        const d = sideways ? e.deltaX : e.deltaY;
        if (d === 0) return;
        e.preventDefault();
        navRef.current.pan(d);
        return;
      }
      if (e.deltaY === 0) return;
      e.preventDefault();
      navRef.current.zoom(e.deltaY, e.clientX);
    };
    // A right-button drag pans; once it has moved, the menu its release would open is swallowed.
    let swallowMenu = false;
    const onDown = (e: PointerEvent) => {
      if (e.button !== 2) return;
      const x0 = e.clientX, y0 = e.clientY;
      let last = e.clientX, moved = false;
      swallowMenu = false;
      const move = (ev: PointerEvent) => {
        if (!(ev.buttons & 2)) return;
        if (!moved && !passedDragThreshold(ev.clientX - x0, ev.clientY - y0, 4)) return;
        moved = true;
        swallowMenu = true;
        navRef.current.pan(last - ev.clientX);
        last = ev.clientX;
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        // The menu comes on release (Windows) or on press (macOS, Linux): a drag's is swallowed whichever it is.
        if (moved) setTimeout(() => { swallowMenu = false; }, 400);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    };
    const onMenu = (e: MouseEvent) => {
      if (!swallowMenu) return;
      e.preventDefault();
      e.stopPropagation();
      swallowMenu = false;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('pointerdown', onDown);
    // Capture: before an item's own menu handler under the pointer.
    el.addEventListener('contextmenu', onMenu, true);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('contextmenu', onMenu, true);
    };
  }, [ref, enabled]);
}

/** Whether a click adds to (or takes from) the selection rather than replacing it: Ctrl, or Cmd on a Mac. */
export const isAdditive = (e: { ctrlKey: boolean; metaKey: boolean }): boolean => e.ctrlKey || e.metaKey;

/**
 * The selection after a click on `item`: `item` alone, or with Ctrl / Cmd (`additive`) the selection with `item` added,
 * or taken out when it was in. `same` says when two items are the same one (default: `===`).
 */
export function clickSelection<T>(current: readonly T[], item: T, additive: boolean, same: (a: T, b: T) => boolean = (a, b) => a === b): T[] {
  if (!additive) return [item];
  return current.some(x => same(x, item)) ? current.filter(x => !same(x, item)) : [...current, item];
}

/**
 * The selection while a press on `item` starts a drag: a selected item drags the whole selection with it, an
 * unselected one is selected (alone, or added with Ctrl / Cmd) first.
 */
export function pressSelection<T>(current: readonly T[], item: T, additive: boolean, same: (a: T, b: T) => boolean = (a, b) => a === b): T[] {
  if (!additive && current.some(x => same(x, item))) return [...current];
  return clickSelection(current, item, additive, same);
}
