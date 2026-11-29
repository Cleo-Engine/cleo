import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cn } from './cn';
import { MenuPanel, useMenuState, type MenuEntry } from './MenuList';

// A desktop-style menu bar: File, Edit, View... titles that drop a menu each. The editor and Cleo Creator
// both draw theirs with it, so the two read the same. Click a title to open its menu; while one is open,
// pointing at another title switches to it, as a desktop menu bar does. Escape, a click outside or
// choosing an item closes it; the arrow keys walk the titles and the items, Enter or Space chooses.
// The menu itself is the shared one (MenuList.tsx), which a right-click menu (ContextMenu) opens too.

export type { MenuEntry } from './MenuList';
export { isSelectable, nextSelectable } from './MenuList';

export interface MenuSpec {
  id: string;
  label: string;
  items: MenuEntry[];
}

export interface AppMenuBarProps {
  menus: MenuSpec[];
  className?: string;
}

/** A row of menu titles, each dropping its menu. See the module comment. */
export function AppMenuBar({ menus, className }: AppMenuBarProps) {
  const [open, setOpen] = useState<number | null>(null);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);
  const titleRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const panelEl = useRef<HTMLDivElement | null>(null);

  const items = open !== null ? menus[open]?.items ?? [] : null;
  const close = useCallback(() => setOpen(null), []);

  const openRef = useRef<(index: number, focusFirst: boolean) => void>(() => {});
  const menu = useMenuState(items, {
    onClose: close,
    onEdge: dir => { if (open !== null) openRef.current((open + dir + menus.length) % menus.length, true); },
  });

  const openMenu = useCallback((index: number, focusFirst: boolean) => {
    const el = titleRefs.current[index];
    if (!el) return;
    setAnchor(el.getBoundingClientRect());
    setOpen(index);
    menu.reset(menus[index].items, focusFirst);
  }, [menus, menu.reset]);
  openRef.current = openMenu;

  // A click anywhere but the bar and its menus closes the open menu.
  useEffect(() => {
    if (open === null) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      // Submenus are inside the top panel.
      if (barRef.current?.contains(t) || panelEl.current?.contains(t)) return;
      close();
    };
    const onResize = () => close();
    document.addEventListener('mousedown', onDown, true);
    window.addEventListener('resize', onResize);
    window.addEventListener('blur', onResize);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('blur', onResize);
    };
  }, [open, close]);

  return (
    <div ref={barRef} role='menubar' className={cn('flex h-full items-center', className)}>
      {menus.map((m, i) => (
        <button
          key={m.id}
          ref={el => { titleRefs.current[i] = el; }}
          type='button'
          role='menuitem'
          aria-haspopup='menu'
          aria-expanded={open === i}
          onMouseDown={e => { e.preventDefault(); if (open === i) close(); else openMenu(i, false); }}
          onMouseEnter={() => { if (open !== null && open !== i) openMenu(i, false); }}
          onKeyDown={e => { if ((e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') && open === null) { e.preventDefault(); openMenu(i, true); } }}
          className={cn('h-[25px] rounded px-2 text-ui text-fg outline-none hover:bg-control/70 focus-visible:bg-control/70',
            open === i && 'bg-control')}
        >
          {m.label}
        </button>
      ))}
      {open !== null && anchor && createPortal(
        <MenuPanel
          {...menu.panelProps} anchor={anchor} placement='below'
          panelRef={el => { panelEl.current = el; }}
          label={menus[open].label}
        />,
        document.body,
      )}
    </div>
  );
}

export default AppMenuBar;
