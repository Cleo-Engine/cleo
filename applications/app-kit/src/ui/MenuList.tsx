import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cn } from './cn';
import { placeAnchored } from './anchoredPosition';

// The one menu Studio and Cleo Creator draw: rows of items, separators and submenus with an icon column, a
// shortcut column and a submenu chevron, walked by the keyboard. The menu bar (AppMenuBar) drops it below a title;
// a right-click menu (ContextMenu) opens it at the pointer. Both read the same `MenuEntry[]`, so an action can be
// offered in either without being written twice. Submenus nest to any depth.

/** One row of a menu. */
export type MenuEntry =
  | {
      kind: 'item';
      label: React.ReactNode;
      /** A 14-15 px glyph, drawn in the row's icon column. */
      icon?: React.ReactNode;
      /** The keys that do the same thing, shown right-aligned (display only: the app binds them itself). */
      shortcut?: string;
      disabled?: boolean;
      /** The row's tooltip; on a disabled row, say why it is off. */
      title?: string;
      /** A radio-style choice: checked rows show a dot in the icon column instead of the icon. */
      checked?: boolean;
      /** Drawn in the warning colour: an action that removes something. */
      danger?: boolean;
      onSelect: () => void;
    }
  | { kind: 'separator' }
  | { kind: 'submenu'; label: React.ReactNode; icon?: React.ReactNode; disabled?: boolean; title?: string; items: MenuEntry[] }
  /**
   * A row that shows `items` in its place when chosen, the menu staying open: a short menu with the rest a click
   * away. Drawn as "More options" with how many rows it holds. (A context menu expands it; see `expandMore`.)
   */
  | { kind: 'more'; label?: React.ReactNode; disabled?: boolean; title?: string; items: MenuEntry[] };

/** Whether a row can be pointed at and chosen (not a separator, not disabled). */
export function isSelectable(entry: MenuEntry | undefined): boolean {
  return !!entry && entry.kind !== 'separator' && !entry.disabled;
}

/**
 * The next selectable row from `from` in direction `dir` (1 down, -1 up), wrapping round the menu, or -1
 * when nothing in it can be chosen. `from` -1 with `dir` 1 finds the first, with `dir` -1 the last.
 */
export function nextSelectable(items: readonly MenuEntry[], from: number, dir: 1 | -1): number {
  const n = items.length;
  if (n === 0) return -1;
  let i = from;
  for (let step = 0; step < n; step++) {
    i = from < 0 && step === 0 ? (dir === 1 ? 0 : n - 1) : (i + dir + n) % n;
    if (isSelectable(items[i])) return i;
  }
  return -1;
}

/**
 * A menu's entries with the separators tidied: none first, none last, never two in a row. A list built from rules
 * (rows that only some selections show) leaves them where their neighbours dropped out.
 */
export function tidyMenu(items: readonly MenuEntry[]): MenuEntry[] {
  const out: MenuEntry[] = [];
  for (const entry of items) {
    if (entry.kind === 'separator' && (out.length === 0 || out[out.length - 1].kind === 'separator')) continue;
    if (entry.kind === 'submenu' || entry.kind === 'more') {
      const sub = tidyMenu(entry.items);
      if (sub.length === 0) continue;
      out.push({ ...entry, items: sub });
      continue;
    }
    out.push(entry);
  }
  while (out.length && out[out.length - 1].kind === 'separator') out.pop();
  return out;
}

/** The rows with each `more` row replaced by a separator and its rows when `expanded`; as they are when not. */
export function expandMore(items: readonly MenuEntry[], expanded: boolean): MenuEntry[] {
  if (!expanded) return items.slice();
  return items.flatMap(e => (e.kind === 'more' ? [{ kind: 'separator' } as MenuEntry, ...e.items] : [e]));
}

/** How many rows a `more` row holds (separators left out, a submenu counted once). */
export function moreRowCount(items: readonly MenuEntry[]): number {
  return items.reduce((n, e) => n + (e.kind === 'separator' ? 0 : e.kind === 'more' ? moreRowCount(e.items) : 1), 0);
}

const ROW = 'flex w-full items-center gap-2 rounded px-2 h-[24px] text-left text-ui whitespace-nowrap outline-none';

/** The icon column: the glyph, a radio dot, or nothing (the column keeps every label aligned). */
function IconCell({ entry }: { entry: Extract<MenuEntry, { kind: 'item' | 'submenu' | 'more' }> }) {
  if (entry.kind === 'more') {
    return <span className='flex w-4 shrink-0 items-center justify-center'>
      <svg viewBox='0 0 24 24' className='h-[14px] w-[14px]' fill='none' stroke='currentColor' strokeWidth='2'
           strokeLinecap='round' strokeLinejoin='round' aria-hidden><path d='m6 9 6 6 6-6' /></svg>
    </span>;
  }
  if (entry.kind === 'item' && entry.checked !== undefined) {
    return <span className='flex w-4 shrink-0 items-center justify-center'>
      {entry.checked && <span className='h-1.5 w-1.5 rounded-full bg-current' />}
    </span>;
  }
  return <span className='flex w-4 shrink-0 items-center justify-center [&>svg]:h-[14px] [&>svg]:w-[14px]'>{entry.icon}</span>;
}

/** One open level of a menu: its rows, the row pointed at, and the submenu open under it (to any depth). */
export interface MenuLevelProps {
  items: MenuEntry[];
  active: number;
  onActive: (index: number) => void;
  onChoose: (entry: MenuEntry, index: number) => void;
  /** Where a submenu row is on screen, so its submenu can open beside it. */
  onRowRect: (index: number, rect: DOMRect) => void;
  /** The submenu open under row `active`, if any, placed against its row once that row has been measured. */
  sub: (MenuLevelProps & { anchor: DOMRect | null }) | null;
}

export interface MenuPanelProps extends MenuLevelProps {
  anchor: DOMRect;
  /** 'below' a title or a pointer (flipped and clamped to fit), or 'right' of a submenu row. */
  placement: 'below' | 'right';
  /** The top panel's element: its submenus are inside it, so one `contains` tells a click in the menu from one outside. */
  panelRef?: (el: HTMLDivElement | null) => void;
  label: string;
}

/** The menu panel itself, fixed-positioned against `anchor`, with its open submenus inside it. Portal it into `document.body`. */
export function MenuPanel({ items, anchor, placement, active, onActive, onChoose, sub, onRowRect, panelRef, label }: MenuPanelProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (placement === 'below') {
      // Flipped above when only that side has room; when neither has, slid up until its bottom fits (a menu is
      // never taller than the window: it scrolls past that).
      const at = placeAnchored(anchor, rect, 'left', 'below');
      setPos({ left: at.left, top: Math.max(8, Math.min(at.top, window.innerHeight - rect.height - 8)) });
    } else {
      // Beside the row, flipped to its left when the screen ends first.
      const fitsRight = anchor.right + rect.width <= window.innerWidth - 8;
      const left = fitsRight ? anchor.right - 2 : Math.max(8, anchor.left - rect.width + 2);
      const top = Math.min(anchor.top - 4, Math.max(8, window.innerHeight - rect.height - 8));
      setPos({ top, left });
    }
  }, [anchor, placement, items.length]);

  // Where the pointed-at submenu row is, for its submenu to open beside it: reported when the row pointed at, the
  // panel's place or the rows change, never from the row's ref. A ref callback written inline runs on every commit,
  // and its report (a state update in useMenuState) made the next one: a hover and a click landing together kept
  // the menu re-rendering until React gave up ("Maximum update depth exceeded"), taking the project down with it.
  const rowEls = useRef(new Map<number, HTMLButtonElement>());
  const onRowRectRef = useRef(onRowRect);
  onRowRectRef.current = onRowRect;
  useLayoutEffect(() => {
    if (items[active]?.kind !== 'submenu') return;
    const el = rowEls.current.get(active);
    if (el) onRowRectRef.current(active, el.getBoundingClientRect());
    // A submenu opened from the keyboard has no place yet: opening it is a change too.
  }, [active, pos, items, !!sub, !!sub?.anchor]);

  return (
    <div
      ref={el => { ref.current = el; panelRef?.(el); }}
      role='menu'
      aria-label={label}
      data-cleo-overlay
      style={{ position: 'fixed', top: pos?.top ?? 0, left: pos?.left ?? 0, visibility: pos ? 'visible' : 'hidden' }}
      className='z-[1000] min-w-[220px] max-h-[calc(100vh-16px)] overflow-y-auto rounded-md border border-control-hover bg-surface-raised p-1 text-fg shadow-lg'
      onMouseDown={e => e.preventDefault()}
      onContextMenu={e => e.preventDefault()}
    >
      {items.map((entry, i) => {
        if (entry.kind === 'separator') return <div key={i} role='separator' className='my-1 h-px bg-border-subtle' />;
        const enabled = !entry.disabled;
        const isActive = i === active && enabled;
        return (
          <button
            key={i}
            type='button'
            role={entry.kind === 'item' && entry.checked !== undefined ? 'menuitemradio' : 'menuitem'}
            aria-checked={entry.kind === 'item' && entry.checked !== undefined ? entry.checked : undefined}
            aria-haspopup={entry.kind === 'submenu' ? 'menu' : undefined}
            aria-expanded={entry.kind === 'more' ? false : undefined}
            aria-disabled={!enabled || undefined}
            // Not `disabled`: a disabled button shows no tooltip, and a disabled row's tooltip says why it is off.
            title={entry.title}
            ref={el => { if (el) rowEls.current.set(i, el); else rowEls.current.delete(i); }}
            onMouseEnter={e => { if (enabled) { onActive(i); if (entry.kind === 'submenu') onRowRect(i, e.currentTarget.getBoundingClientRect()); } }}
            onClick={() => { if (enabled) onChoose(entry, i); }}
            className={cn(ROW, enabled ? 'cursor-pointer' : 'cursor-default text-dim',
              enabled && entry.kind === 'item' && entry.danger && 'text-danger-fg', isActive && 'bg-control')}
          >
            <IconCell entry={entry} />
            <span className={cn('min-w-0 flex-1 truncate', entry.kind === 'more' && 'text-muted')}>
              {entry.kind === 'more' ? entry.label ?? 'More options' : entry.label}
            </span>
            {entry.kind === 'item' && entry.shortcut && <span className='pl-6 text-ui-xs text-muted'>{entry.shortcut}</span>}
            {entry.kind === 'more' && <span className='pl-6 text-ui-xs text-muted'>{moreRowCount(entry.items)}</span>}
            {entry.kind === 'submenu' && (
              <svg viewBox='0 0 24 24' className='h-3 w-3 text-muted' fill='none' stroke='currentColor' strokeWidth='2'
                   strokeLinecap='round' strokeLinejoin='round' aria-hidden><path d='m9 6 6 6-6 6' /></svg>
            )}
          </button>
        );
      })}
      {sub && sub.anchor && <MenuPanel {...sub} anchor={sub.anchor} placement='right' label={label} />}
    </div>
  );
}

export interface MenuStateOptions {
  /** Close the menu: Escape at its top level, or after a choice. */
  onClose: () => void;
  /** Left / Right at the top level with no submenu to go into or out of: the menu bar walks its titles. */
  onEdge?: (dir: 1 | -1) => void;
  /** A `more` row chosen (row `index` of the top level): show its rows. The menu stays open. */
  onMore?: (entry: Extract<MenuEntry, { kind: 'more' }>, index: number) => void;
}

/** One open level: the row pointed at, and where the row that opened it is (null for the top, or before it is measured). */
type Level = { active: number; anchor: DOMRect | null };

/** The rows of level `k` of `list` under `levels`, or null when the row that would open it is not an open submenu. */
export function rowsAtLevel(list: readonly MenuEntry[], levels: readonly { active: number }[], k: number): MenuEntry[] | null {
  let rows = list as MenuEntry[];
  for (let j = 0; j < k; j++) {
    const e = rows[levels[j]?.active ?? -1];
    if (!e || e.kind !== 'submenu' || e.disabled) return null;
    rows = e.items;
  }
  return rows;
}

/**
 * The state and keyboard of one open menu (`items` non-null while it is open): which row is pointed at at each open
 * level, and the submenus open under them, to any depth. Keys act on the deepest open level, in the capture phase
 * while the menu is open, so nothing under it (a tree's arrow keys, a viewport's shortcuts) acts on them too.
 *
 * Choosing closes first, then runs the row, in the same event: a file picker opened from a menu keeps the user's
 * activation.
 */
export function useMenuState(items: MenuEntry[] | null, opts: MenuStateOptions) {
  const [levels, setLevels] = useState<Level[]>([{ active: -1, anchor: null }]);
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const list = items ?? [];
  const listRef = useRef(list);
  listRef.current = list;

  /** Point at nothing (or at the first row, for a menu opened from the keyboard), no submenu open. */
  const reset = useCallback((next: MenuEntry[] | null, focusFirst: boolean) => {
    setLevels([{ active: focusFirst && next ? nextSelectable(next, -1, 1) : -1, anchor: null }]);
  }, []);

  /** Point at row `i` of level `k`: deeper levels close, and a submenu row opens its submenu (nothing pointed at in it). */
  const pointAt = useCallback((k: number, i: number) => {
    setLevels(lv => {
      const e = rowsAtLevel(listRef.current, lv, k)?.[i];
      if (lv[k]?.active === i && (e?.kind !== 'submenu' || lv.length > k + 1)) return lv;
      const out = lv.slice(0, k + 1);
      out[k] = { ...out[k], active: i };
      if (e?.kind === 'submenu' && !e.disabled) out.push({ active: -1, anchor: null });
      return out;
    });
  }, []);

  const choose = useCallback((k: number, entry: MenuEntry, i: number) => {
    if (entry.kind === 'more') {
      if (!entry.disabled) optsRef.current.onMore?.(entry, i);
      return;
    }
    if (entry.kind === 'submenu') {
      if (entry.disabled) return;
      // Open it with its first row pointed at (the keyboard's way in; a click lands there too).
      setLevels(lv => [...lv.slice(0, k), { ...lv[k], active: i },
        { active: nextSelectable(entry.items, -1, 1), anchor: lv[k]?.active === i ? lv[k + 1]?.anchor ?? null : null }]);
      return;
    }
    if (entry.kind !== 'item' || entry.disabled) return;
    optsRef.current.onClose();
    entry.onSelect();
  }, []);

  /** Where the submenu row `i` of level `k` is: the anchor its open submenu is placed against. */
  const rowRect = useCallback((k: number, i: number, rect: DOMRect) => {
    setLevels(lv => {
      if (lv[k]?.active !== i || !lv[k + 1]) return lv;
      const prev = lv[k + 1].anchor;
      // Within half a pixel is the same place: a row re-measured on a fractional position must not re-render the menu.
      if (prev && Math.abs(prev.top - rect.top) < 0.5 && Math.abs(prev.left - rect.left) < 0.5) return lv;
      const out = lv.slice();
      out[k + 1] = { ...out[k + 1], anchor: rect };
      return out;
    });
  }, []);

  useEffect(() => {
    if (!items) return;
    const onKey = (e: KeyboardEvent) => {
      // The deepest level whose rows are known.
      let k = levels.length - 1;
      while (k > 0 && !rowsAtLevel(items, levels, k)) k--;
      const rows = rowsAtLevel(items, levels, k) ?? [];
      const idx = levels[k]?.active ?? -1;
      let handled = true;
      switch (e.key) {
        case 'Escape':
          if (k > 0) setLevels(lv => lv.slice(0, k)); else optsRef.current.onClose();
          break;
        case 'ArrowDown':
        case 'ArrowUp': {
          const next = nextSelectable(rows, idx, e.key === 'ArrowDown' ? 1 : -1);
          setLevels(lv => { const out = lv.slice(0, k + 1); out[k] = { ...out[k], active: next }; return out; });
          break;
        }
        case 'ArrowRight': {
          const entry = rows[idx];
          if ((entry?.kind === 'submenu' || entry?.kind === 'more') && !entry.disabled) choose(k, entry, idx);
          else if (k === 0) optsRef.current.onEdge?.(1);
          break;
        }
        case 'ArrowLeft':
          if (k > 0) setLevels(lv => lv.slice(0, k));
          else optsRef.current.onEdge?.(-1);
          break;
        case 'Enter':
        case ' ': {
          const entry = rows[idx];
          if (entry) choose(k, entry, idx);
          break;
        }
        case 'Tab':
          break;
        default:
          handled = false;
      }
      if (handled) { e.preventDefault(); e.stopPropagation(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [items, levels, choose]);

  /** The props of level `k`'s panel, with its open submenu's inside. */
  const build = (k: number): MenuLevelProps | null => {
    const rows = rowsAtLevel(list, levels, k);
    if (!rows) return null;
    const deeper = k + 1 < levels.length ? build(k + 1) : null;
    return {
      items: rows,
      active: levels[k]?.active ?? -1,
      onActive: i => pointAt(k, i),
      onChoose: (entry, i) => choose(k, entry, i),
      onRowRect: (i, rect) => rowRect(k, i, rect),
      sub: deeper ? { ...deeper, anchor: levels[k + 1].anchor } : null,
    };
  };

  /** The props of the `MenuPanel` that draws this menu (add `anchor`, `placement`, `panelRef` and `label`). */
  const panelProps: MenuLevelProps = build(0) ?? {
    items: list, active: -1, onActive: () => {}, onChoose: () => {}, onRowRect: () => {}, sub: null,
  };

  /** Point at row `i` of the top level, every submenu closed (the rows changed under it: a `more` row expanded). */
  const point = useCallback((i: number) => setLevels([{ active: i, anchor: null }]), []);

  return { panelProps, reset, point, active: levels[0]?.active ?? -1 };
}
