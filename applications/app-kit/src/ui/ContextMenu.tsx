import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { placeAnchored } from './anchoredPosition';
import { cn } from './cn';
import { MenuPanel, expandMore, nextSelectable, tidyMenu, useMenuState, type MenuEntry } from './MenuList';

export interface ContextMenuProps {
  /** Where the menu opens (the pointer, in client coordinates), or null when it is closed. */
  at: { x: number; y: number } | null;
  onClose: () => void;
  /**
   * The menu's rows: the shared menu (MenuList.tsx) the menu bar draws too, with icons, shortcuts, separators,
   * submenus and the keyboard. Separators are tidied (none first, last or doubled).
   */
  items?: MenuEntry[];
  /** What the menu is about, for assistive tech ("Node", "Track"). */
  label?: string;
  /**
   * Free-form content instead of `items` (a small form in a menu, like a breakpoint's condition), or a function
   * given `close` for entries that must close the menu themselves. No keyboard walk.
   */
  children?: React.ReactNode | ((close: () => void) => React.ReactNode);
  className?: string;
}

/**
 * A right-click menu at the pointer, kept inside the window. Escape, a click outside, a resize or the window losing
 * focus closes it. A right-click outside closes it and lets that click open the menu of whatever it landed on, as a
 * desktop menu does (there is no full-screen catcher eating it).
 */
export function ContextMenu({ at, onClose, items, label = 'Menu', children, className }: ContextMenuProps) {
  const panelEl = useRef<HTMLDivElement | null>(null);
  // A `more` row shows its rows in its place once chosen, until the menu opens again.
  const [expanded, setExpanded] = useState(false);
  const pointAfter = useRef<number | null>(null);
  const rows = useMemo(() => (at && items ? tidyMenu(expandMore(items, expanded)) : null), [at, items, expanded]);
  const menu = useMenuState(rows, {
    onClose,
    onMore: (_entry, index) => { pointAfter.current = index; setExpanded(true); },
  });
  const { reset, point } = menu;

  // A new opening points at nothing until the mouse or the arrows move, and shows the short list.
  useLayoutEffect(() => { if (at) { setExpanded(false); reset(rows, false); } }, [at, reset]); // eslint-disable-line react-hooks/exhaustive-deps
  // Expanded: the first row that came in the `more` row's place is pointed at, for the keyboard to go on from.
  useLayoutEffect(() => {
    if (!rows || pointAfter.current === null) return;
    const from = pointAfter.current;
    pointAfter.current = null;
    // From the row before it: the separator it became may have merged into one above it.
    point(nextSelectable(rows, from - 1, 1));
  }, [rows, point]);

  // The point the menu opened at, as one object for as long as it is open. Built anew on every render, it re-ran the
  // panel's placement on each one, and a submenu row reports where it is on every commit (MenuPanel): the panel moved,
  // the row moved, its report re-rendered this, and a hover and a click landing together never settled ("Maximum
  // update depth exceeded" took the whole project down).
  const anchor = useMemo(() => (at ? new DOMRect(at.x, at.y, 0, 0) : null), [at]);

  const inside = useCallback((t: EventTarget | null) =>
    t instanceof Node && !!panelEl.current?.contains(t), []);

  useEffect(() => {
    if (!at) return;
    const onDown = (e: MouseEvent) => { if (!inside(e.target)) onClose(); };
    const onBlur = () => onClose();
    // Free-form content has no menu keyboard: Escape still closes it.
    const onKey = (e: KeyboardEvent) => { if (!rows && e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    document.addEventListener('mousedown', onDown, true);
    window.addEventListener('resize', onBlur);
    window.addEventListener('blur', onBlur);
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('resize', onBlur);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [at, onClose, inside, rows]);

  if (!at) return null;

  if (rows) {
    return createPortal(
      <MenuPanel
        {...menu.panelProps} anchor={anchor!} placement='below' label={label}
        panelRef={el => { panelEl.current = el; }}
      />,
      document.body,
    );
  }
  return createPortal(<FreeformPanel at={at} panelRef={el => { panelEl.current = el; }} className={className}>
    {typeof children === 'function' ? children(onClose) : children}
  </FreeformPanel>, document.body);
}

function FreeformPanel({ at, panelRef, className, children }: {
  at: { x: number; y: number }; panelRef: (el: HTMLDivElement | null) => void; className?: string; children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    const panel = ref.current;
    if (!panel) return;
    // A zero-size trigger at the pointer: the panel opens below-right of it, flipped and clamped to fit.
    setPos(placeAnchored(new DOMRect(at.x, at.y, 0, 0), panel.getBoundingClientRect(), 'left', 'below'));
  }, [at]);
  return (
    <div ref={el => { ref.current = el; panelRef(el); }} role='menu' data-cleo-overlay
      className={cn('fixed z-[1000] min-w-[160px] rounded border border-border bg-surface-raised p-1 shadow-panel', className)}
      style={{ top: pos?.top ?? at.y, left: pos?.left ?? at.x, visibility: pos ? 'visible' : 'hidden' }}
      onContextMenu={e => e.preventDefault()}>
      {children}
    </div>
  );
}

/**
 * A right-click menu's state: `open(event, items)` from an `onContextMenu` (it stops the browser's own menu), and
 * `element` to render somewhere in the tree.
 */
export function useContextMenu(label?: string) {
  const [state, setState] = useState<{ at: { x: number; y: number }; items: MenuEntry[] } | null>(null);
  const close = useCallback(() => setState(null), []);
  const open = useCallback((e: { clientX: number; clientY: number; preventDefault: () => void; stopPropagation?: () => void }, items: MenuEntry[]) => {
    e.preventDefault();
    e.stopPropagation?.();
    setState(items.length ? { at: { x: e.clientX, y: e.clientY }, items } : null);
  }, []);
  const element = <ContextMenu at={state?.at ?? null} items={state?.items} onClose={close} label={label} />;
  return { open, close, isOpen: state !== null, element };
}
