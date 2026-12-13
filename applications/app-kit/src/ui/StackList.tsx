import React, { createContext, useContext, useRef, useState } from 'react';
import { cn } from './cn';
import { Toggle } from './Toggle';
import { Popover } from './Popover';
import { MenuItem } from './MenuItem';
import { startPointerDrag } from '../timeline/pointerDrag';

// An ordered stack of cards: an effect rack, a bus's inserts, a particle system's modules, a camera's post chain. Each
// card has a drag handle, an icon and a title, an on/off switch, a collapse chevron and a remove button; the stack
// reorders by dragging a handle, with a line where the card will land. ORDER IS THE POINT of every such list (an
// effect rack is a signal path), which is why this is a list and not a set of sections.

/** `items` with the one at `from` moved to `to` (an index in the list as it is after removing it). */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const next = items.slice();
  if (from < 0 || from >= next.length) return next;
  const [item] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(next.length, to)), 0, item);
  return next;
}

/**
 * Where a card dragged from `from` lands with the pointer at `y`, given each card's top and bottom: the gap whose
 * midpoints bracket the pointer, as an index for {@link moveItem}. Also the gap to draw the line in (0..n).
 */
export function dropIndex(spans: readonly { top: number; bottom: number }[], y: number, from: number): { to: number; gap: number } {
  let gap = spans.length;
  for (let i = 0; i < spans.length; i++) {
    if (y < (spans[i].top + spans[i].bottom) / 2) { gap = i; break; }
  }
  return { gap, to: gap > from ? gap - 1 : gap };
}

const DragContext = createContext<((e: React.PointerEvent) => void) | null>(null);

export interface StackListProps<T> {
  items: readonly T[];
  keyOf: (item: T, index: number) => string;
  /** A card for each item (a StackCard, whose handle starts the drag). */
  render: (item: T, index: number) => React.ReactNode;
  /** Dropped a card at a new place; absent: no reordering. */
  onReorder?: (from: number, to: number) => void;
  /** Shown with no items. */
  empty?: React.ReactNode;
  /** After the cards: an add button (StackAddMenu). */
  footer?: React.ReactNode;
  className?: string;
}

export function StackList<T>({ items, keyOf, render, onReorder, empty, footer, className }: StackListProps<T>) {
  const rows = useRef<(HTMLDivElement | null)[]>([]);
  const [drag, setDrag] = useState<{ from: number; gap: number; dy: number } | null>(null);

  const begin = (index: number) => (e: React.PointerEvent) => {
    if (!onReorder || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const spans = rows.current.slice(0, items.length).map(el => {
      const r = el?.getBoundingClientRect();
      return { top: r?.top ?? 0, bottom: r?.bottom ?? 0 };
    });
    let last = { to: index, gap: index };
    startPointerDrag(e, {
      threshold: 2,
      onMove: (_dx, dy, ev) => {
        last = dropIndex(spans, ev.clientY, index);
        setDrag({ from: index, gap: last.gap, dy });
      },
      onEnd: moved => {
        setDrag(null);
        if (moved && last.to !== index) onReorder(index, last.to);
      },
    });
  };

  return (
    <div className={cn('flex flex-col gap-1', className)}>
      {items.length === 0 && empty}
      {items.map((item, i) => (
        <div key={keyOf(item, i)} ref={el => { rows.current[i] = el; }} className='relative'
          style={drag?.from === i ? { transform: `translateY(${drag.dy}px)`, zIndex: 20, opacity: 0.85 } : undefined}>
          {drag && drag.gap === i && drag.from !== i && drag.from !== i - 1 && (
            <div className='pointer-events-none absolute -top-[3px] left-0 right-0 h-0.5 rounded bg-highlight' />
          )}
          <DragContext.Provider value={begin(i)}>{render(item, i)}</DragContext.Provider>
          {drag && i === items.length - 1 && drag.gap === items.length && drag.from !== i && (
            <div className='pointer-events-none absolute -bottom-[3px] left-0 right-0 h-0.5 rounded bg-highlight' />
          )}
        </div>
      ))}
      {footer}
    </div>
  );
}

const Chevron = ({ open }: { open: boolean }) => (
  <svg viewBox='0 0 24 24' className={cn('h-3 w-3 transition-transform', open ? 'rotate-90' : '')} fill='none' stroke='currentColor' strokeWidth='2.2'
    strokeLinecap='round' strokeLinejoin='round' aria-hidden><path d='M9 6l6 6-6 6' /></svg>
);
const Grip = () => (
  <svg viewBox='0 0 24 24' className='h-3.5 w-3.5' fill='currentColor' aria-hidden>
    {[7, 12, 17].map(y => [9, 15].map(x => <circle key={`${x}${y}`} cx={x} cy={y} r='1.6' />))}
  </svg>
);
const Power = () => (
  <svg viewBox='0 0 24 24' className='h-3 w-3' fill='none' stroke='currentColor' strokeWidth='2.2' strokeLinecap='round' aria-hidden>
    <path d='M12 3v8' /><path d='M7 6.5a7 7 0 1 0 10 0' />
  </svg>
);
const Cross = () => (
  <svg viewBox='0 0 24 24' className='h-3 w-3' fill='none' stroke='currentColor' strokeWidth='2.2' strokeLinecap='round' aria-hidden>
    <path d='M6 6l12 12M18 6L6 18' />
  </svg>
);

export interface StackCardProps {
  title: React.ReactNode;
  /** A 14 px glyph before the title. */
  icon?: React.ReactNode;
  /** The on/off switch; absent `onEnabledChange`: none. */
  enabled?: boolean;
  onEnabledChange?: (enabled: boolean) => void;
  /** Collapsed cards show only their header; absent `onCollapsedChange`: always open. */
  collapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
  onRemove?: () => void;
  /** Icon buttons in the header, before the switch. */
  actions?: React.ReactNode;
  /** Tooltip for the switch, e.g. 'Bypass this insert'. */
  enabledTitle?: string;
  removeTitle?: string;
  selected?: boolean;
  /** Compact: a smaller header and no body padding (a mixer strip's inserts). */
  dense?: boolean;
  className?: string;
  children?: React.ReactNode;
}

/** One card of a {@link StackList}: handle, icon, title, actions, switch, remove, then the body (dimmed while off). */
export function StackCard({
  title, icon, enabled = true, onEnabledChange, collapsed = false, onCollapsedChange, onRemove, actions, enabledTitle,
  removeTitle = 'Remove', selected, dense, className, children,
}: StackCardProps) {
  const startDrag = useContext(DragContext);
  const open = !collapsed && !!children;
  return (
    <div className={cn('rounded border bg-surface-raised', selected ? 'border-highlight' : 'border-border', className)}>
      <div className={cn('flex items-center gap-1', dense ? 'px-1 py-0.5' : 'px-1.5 py-1')}>
        {startDrag && (
          <span className={cn('cursor-grab text-dim hover:text-fg', dense ? '-ml-1' : '-ml-0.5')} title='Drag to reorder' onPointerDown={startDrag}><Grip /></span>
        )}
        {onCollapsedChange && children && (
          <button type='button' className='text-dim hover:text-fg' title={collapsed ? 'Show its settings' : 'Hide its settings'}
            onClick={() => onCollapsedChange(!collapsed)}><Chevron open={!collapsed} /></button>
        )}
        {icon && !dense && <span className={cn('h-3.5 w-3.5 shrink-0', enabled ? 'text-highlight' : 'text-dim')}>{icon}</span>}
        <span className={cn('min-w-0 flex-1 truncate', dense ? 'text-ui-xs' : 'text-ui-sm', !enabled && 'text-dim')}>{title}</span>
        {actions}
        {onEnabledChange && (dense ? (
          // A narrow card (a mixer strip) has no room for a switch: a power glyph, lit while on.
          <button type='button' aria-pressed={enabled} title={enabledTitle} onClick={() => onEnabledChange(!enabled)}
            className={cn('rounded p-0.5', enabled ? 'text-highlight' : 'text-dim hover:text-fg')}><Power /></button>
        ) : <Toggle checked={enabled} onChange={onEnabledChange} title={enabledTitle} />)}
        {onRemove && (
          <button type='button' className='rounded p-0.5 text-dim hover:bg-control-hover hover:text-danger-fg' title={removeTitle} onClick={onRemove}><Cross /></button>
        )}
      </div>
      {open && <div className={cn(dense ? 'px-1 pb-1' : 'px-1.5 pb-1.5', !enabled && 'opacity-45')}>{children}</div>}
    </div>
  );
}

export interface StackAddMenuProps {
  /** The kinds that can be added. */
  options: readonly { value: string; label: string; icon?: React.ReactNode; title?: string }[];
  onAdd: (value: string) => void;
  /** The trigger's tooltip, e.g. 'Add an effect'. */
  title: string;
  className?: string;
}

/** A "+" that opens the kinds a stack can add. */
export function StackAddMenu({ options, onAdd, title, className }: StackAddMenuProps) {
  return (
    <Popover title={title} triggerClassName={cn('self-start rounded border border-dashed border-border px-2 py-0.5 text-dim hover:text-fg', className)}
      trigger={<svg viewBox='0 0 24 24' className='h-3.5 w-3.5' fill='none' stroke='currentColor' strokeWidth='2.2' strokeLinecap='round' aria-hidden><path d='M12 5v14M5 12h14' /></svg>}>
      {close => (
        <div className='min-w-[140px]'>
          {options.map(o => (
            <MenuItem key={o.value} title={o.title} icon={o.icon && <span className='block h-3.5 w-3.5 text-highlight'>{o.icon}</span>}
              onClick={() => { close(); onAdd(o.value); }}>
              {o.label}
            </MenuItem>
          ))}
        </div>
      )}
    </Popover>
  );
}
