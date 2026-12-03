import { useEffect, useRef, useState, type CSSProperties, type DragEvent as ReactDragEvent } from 'react';
import { createPortal } from 'react-dom';
import type { DockviewApi, DockviewGroupPanel } from 'dockview-react';
import { cn } from '../ui/cn';
import {
  compassFor, dockTo, guideButtons, hitGuide, previewRect, sameTarget,
  type DockSource, type DockTarget, type GuideButton, type Rect,
} from './dockGuidesModel';

/**
 * Docking guides: while a panel is on the move, targets to drop it on, like an IDE's dock guides.
 *
 * They show while a tab or a group's header is dragged (dockview's HTML5 drag) and while a floating window is moved by
 * its header (dockview's pointer drag, which on its own offers no drop at all: before these, a float went back into
 * the layout only by Shift+dragging it or dragging each of its tabs). Four sit at the middle of the workspace's edges and
 * dock along that whole side; a compass of five on the group under the pointer docks beside it or into it as a tab.
 * Hovering one draws the area it would take, letting go on it docks there (dockGuidesModel.dockTo), and letting go
 * anywhere else does what it always did: dockview's own drop zones keep working around the guides, and a floating
 * window just stays where it was put.
 *
 * Drawn in a fixed layer on the body, above the floating windows. During an HTML5 drag the guides take the drag events
 * themselves (they lie outside dockview's DOM, so its drop zones under them stand down); during a float's move the
 * pointer is captured by the window's header, so the guide under it is found from the geometry instead.
 */

type Mode = 'drag' | 'float';

interface View {
  mode: Mode;
  root: Rect;
  buttons: GuideButton[];
  hovered: DockTarget | null;
  preview: Rect | null;
  /** The compass's group and where it is, so a re-render happens only when something visible changes. */
  compassKey: string;
}

/** How far a floating window's header must travel before its move counts as a drag (and the guides show). */
const FLOAT_SLOP = 4;

const rectOf = (el: Element): Rect => {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
};

const inside = (r: Rect, x: number, y: number) => x >= r.left && x <= r.left + r.width && y >= r.top && y <= r.top + r.height;

const boxStyle = (r: Rect): CSSProperties => ({ left: r.left, top: r.top, width: r.width, height: r.height });

export function DockGuides({ api }: { api: DockviewApi | null }) {
  const [view, setView] = useState<View | null>(null);
  // The drop handler reads the live session, not the render that drew the guide.
  const live = useRef<{ end: () => void; drop: (x: number, y: number) => void } | null>(null);

  useEffect(() => {
    if (!api) return;
    let session: { mode: Mode; source: DockSource; moving: string | null } | null = null;
    let current: View | null = null;
    let pending: { group: DockviewGroupPanel; x: number; y: number } | null = null;
    let showFrame = 0;
    let last: { x: number; y: number } | null = null;
    // Set from a drop on a guide until the drag has ended: dockview drops on dragend into the last zone it showed (its
    // shared overlay outlives the pointer leaving for a guide), which would move the panel a second time.
    let swallowDrops = false;
    let swallowTimer = 0;

    // While a guide is hovered, dockview's own preview (left on the zone the pointer came from) is hidden, so only one
    // preview shows (styles/dockview.css).
    const markHover = (on: boolean) => {
      const root = document.documentElement;
      if (on) root.dataset.cleoDockGuide = 'hover';
      else delete root.dataset.cleoDockGuide;
    };

    // The workspace: the grid's element, which the floating windows are laid over.
    const rootRect = (): Rect | null => {
      const grid = api.groups.find(g => g.api.location.type === 'grid');
      const el = grid?.element.closest('.dv-dockview');
      return el ? rectOf(el) : null;
    };

    // The group under the point: a floating window before the grid under it, never the window being moved.
    const groupAt = (x: number, y: number): { group: DockviewGroupPanel; rect: Rect } | null => {
      const groups = api.groups.filter(g => g.id !== session?.moving && g.element.isConnected);
      const order = [...groups.filter(g => g.api.location.type === 'floating'), ...groups.filter(g => g.api.location.type === 'grid')];
      for (const group of order) {
        const rect = rectOf(group.element);
        if (rect.width > 0 && rect.height > 0 && inside(rect, x, y)) return { group, rect };
      }
      return null;
    };

    const update = (x: number, y: number) => {
      if (!session) return;
      last = { x, y };
      const root = rootRect();
      if (!root) return;
      const under = groupAt(x, y);
      const compass = under ? compassFor(under.group, under.rect, session.source) : null;
      const buttons = guideButtons(root, compass);
      const hovered = hitGuide(buttons, x, y);
      const preview = hovered ? previewRect(hovered, root, compass?.rect ?? null) : null;
      const compassKey = compass ? `${compass.id}:${compass.rect.left},${compass.rect.top},${compass.rect.width},${compass.rect.height}` : '';
      const next: View = { mode: session.mode, root, buttons, hovered, preview, compassKey };
      if (current && current.mode === next.mode && current.compassKey === next.compassKey && sameTarget(current.hovered, next.hovered)
        && current.root.width === root.width && current.root.height === root.height) return;
      current = next;
      markHover(next.mode === 'drag' && !!next.hovered);
      setView(next);
    };

    const end = () => {
      session = null;
      pending = null;
      last = null;
      cancelAnimationFrame(showFrame);
      markHover(false);
      if (current) { current = null; setView(null); }
    };

    const begin = (mode: Mode, source: DockSource, moving: string | null, x?: number, y?: number) => {
      session = { mode, source, moving };
      cancelAnimationFrame(showFrame);
      // A frame later: changing the page inside dragstart can cancel the drag it belongs to.
      showFrame = requestAnimationFrame(() => {
        const at = last ?? (x !== undefined && y !== undefined ? { x, y } : null);
        if (at) update(at.x, at.y);
      });
    };

    // A drop on a guide is carried out once the drag has ended, not inside the drop: moving the panel there would take
    // the dragged tab out of the page, and its dragend (which clears dockview's preview) would never reach dockview.
    let landing: { source: DockSource; target: DockTarget } | null = null;
    const land = () => {
      clearTimeout(swallowTimer);
      const next = landing;
      landing = null;
      if (next) dockTo(api, next.source, next.target);
      swallowDrops = false;
    };

    /** Dock what is dragged on the guide at (x, y), if there is one. */
    const drop = (x: number, y: number) => {
      const s = session;
      if (!s) return;
      update(x, y);
      const target = current?.hovered ?? null;
      end();
      if (!target) return;
      landing = { source: s.source, target };
      swallowDrops = true;
      // dragend follows at once; should it never come, land anyway.
      clearTimeout(swallowTimer);
      swallowTimer = window.setTimeout(land, 400);
    };
    live.current = { end, drop };

    const pointOf = (e: { nativeEvent: unknown }): { x: number; y: number } | undefined => {
      const n = e.nativeEvent as { clientX?: number; clientY?: number };
      return typeof n.clientX === 'number' && typeof n.clientY === 'number' ? { x: n.clientX, y: n.clientY! } : undefined;
    };
    const isHtml5 = (e: { nativeEvent: unknown }) => typeof DragEvent !== 'undefined' && e.nativeEvent instanceof DragEvent;

    const subs = [
      api.onWillDragPanel(e => {
        if (!isHtml5(e)) return;
        const at = pointOf(e);
        begin('drag', { groupId: e.panel.group.id, panelId: e.panel.id }, null, at?.x, at?.y);
      }),
      api.onWillDragGroup(e => {
        if (!isHtml5(e)) return;
        const at = pointOf(e);
        begin('drag', { groupId: e.group.id, panelId: null }, null, at?.x, at?.y);
      }),
      api.onWillDrop(e => { if (swallowDrops) e.preventDefault(); }),
    ];

    const onDragOver = (e: DragEvent) => { if (session?.mode === 'drag') update(e.clientX, e.clientY); };
    // The drag is over: on a guide its own drop handler has docked already. A drop that moved the dragged tab can
    // leave dragend firing on a node no longer in the page, so a drop anywhere ends the guides too (after the guide's
    // own handler has run: this listener is in the capture phase).
    const onDragEnd = () => {
      if (session?.mode === 'drag') end();
      // Land once dockview's own dragend handlers have run (bubble phase, after this capture-phase listener): they
      // clear its preview and offer its last zone the drop, which swallowDrops refuses.
      if (landing || swallowDrops) { clearTimeout(swallowTimer); swallowTimer = window.setTimeout(land, 0); }
    };
    const onAnyDrop = () => { if (session?.mode === 'drag') setTimeout(() => { if (session?.mode === 'drag') end(); }, 0); };

    // A floating window's header pressed: a move may follow. Shift+drag is dockview's own redock drag (HTML5), and
    // the content area moves the window only with Shift, so neither is a move here.
    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 || e.shiftKey) return;
      const target = e.target as HTMLElement | null;
      const frame = target?.closest?.('.dv-resize-container');
      if (!frame) return;
      const handle = target!.closest('.dv-floating-titlebar')
        ?? (frame.classList.contains('dv-resize-container-with-titlebar') ? null : target!.closest('.dv-void-container'));
      if (!handle) return;
      const group = api.groups.find(g => g.api.location.type === 'floating' && frame.contains(g.element));
      if (group) pending = { group, x: e.clientX, y: e.clientY };
    };
    const onPointerMove = (e: PointerEvent) => {
      if (session?.mode === 'drag') {
        // Pointer events only come back once an HTML5 drag is over; if its end was missed, this clears the guides.
        if (e.buttons === 0) end();
        return;
      }
      if (pending && !session) {
        if (Math.hypot(e.clientX - pending.x, e.clientY - pending.y) < FLOAT_SLOP) return;
        if (e.buttons === 0) { pending = null; return; }
        begin('float', { groupId: pending.group.id, panelId: null }, pending.group.id, e.clientX, e.clientY);
        pending = null;
      }
      if (session?.mode === 'float') update(e.clientX, e.clientY);
    };
    const onPointerUp = (e: PointerEvent) => {
      pending = null;
      if (session?.mode !== 'float') return;
      const s = session;
      update(e.clientX, e.clientY);
      const target = current?.hovered ?? null;
      end();
      // After dockview has finished the window's move (its pointerup listener runs after this capture-phase one).
      if (target) setTimeout(() => dockTo(api, s.source, target), 0);
    };
    // A native drag starting fires pointercancel, so it ends only a float's move, never the drag that caused it.
    const onPointerCancel = () => { pending = null; if (session?.mode === 'float') end(); };
    const onKeyDown = (e: KeyboardEvent) => { if (e.key === 'Escape' && session) end(); };
    const onBlur = () => end();

    // dragenter as well: the first event on a newly entered element is a dragenter, its dragover comes a beat later.
    window.addEventListener('dragenter', onDragOver, true);
    window.addEventListener('dragover', onDragOver, true);
    window.addEventListener('dragend', onDragEnd, true);
    window.addEventListener('drop', onAnyDrop, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointermove', onPointerMove, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerCancel, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('blur', onBlur);
    return () => {
      for (const s of subs) s.dispose();
      window.removeEventListener('dragenter', onDragOver, true);
      window.removeEventListener('dragover', onDragOver, true);
      window.removeEventListener('dragend', onDragEnd, true);
      window.removeEventListener('drop', onAnyDrop, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerCancel, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('blur', onBlur);
      cancelAnimationFrame(showFrame);
      clearTimeout(swallowTimer);
      markHover(false);
      live.current = null;
      setView(null);
    };
  }, [api]);

  if (!view || typeof document === 'undefined') return null;

  // Only an HTML5 drag needs the guides to take events; a float's move has the pointer captured by its header.
  const takesDrops = view.mode === 'drag';
  const onDragOver = (e: ReactDragEvent) => {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
  };
  const onDrop = (e: ReactDragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    live.current?.drop(e.clientX, e.clientY);
  };

  return createPortal(
    <div className='cleo-dock-guides' aria-hidden='true'>
      {view.preview && <div className='cleo-dock-guides__preview' style={boxStyle(view.preview)} />}
      {view.buttons.map(b => {
        const hovered = sameTarget(b.target, view.hovered);
        return (
          <div
            key={b.target.kind === 'root' ? `root-${b.target.side}` : `group-${b.target.position}`}
            className={cn('cleo-dock-guide', b.target.kind === 'root' && 'cleo-dock-guide--root', hovered && 'cleo-dock-guide--hover')}
            style={{ ...boxStyle(b.rect), pointerEvents: takesDrops ? 'auto' : 'none' }}
            onDragOver={takesDrops ? onDragOver : undefined}
            onDragEnter={takesDrops ? onDragOver : undefined}
            onDrop={takesDrops ? onDrop : undefined}
          >
            <DockGlyph target={b.target} />
          </div>
        );
      })}
    </div>,
    document.body,
  );
}

/**
 * A guide's picture: a frame with the part a drop takes filled. A guide on the workspace's edge fills a bar flush with
 * that edge of the frame; one of the compass fills that half, or the whole inside for the centre (a tab).
 */
function DockGlyph({ target }: { target: DockTarget }) {
  const frame = { x: 2.5, y: 2.5, w: 15, h: 15 };
  let fill: { x: number; y: number; w: number; h: number };
  if (target.kind === 'root') {
    const t = 4;
    fill = target.side === 'left' ? { x: frame.x, y: frame.y, w: t, h: frame.h }
      : target.side === 'right' ? { x: frame.x + frame.w - t, y: frame.y, w: t, h: frame.h }
      : target.side === 'top' ? { x: frame.x, y: frame.y, w: frame.w, h: t }
      : { x: frame.x, y: frame.y + frame.h - t, w: frame.w, h: t };
  } else {
    const p = target.position;
    const half = 7.5;
    fill = p === 'left' ? { x: frame.x, y: frame.y, w: half, h: frame.h }
      : p === 'right' ? { x: frame.x + frame.w - half, y: frame.y, w: half, h: frame.h }
      : p === 'top' ? { x: frame.x, y: frame.y, w: frame.w, h: half }
      : p === 'bottom' ? { x: frame.x, y: frame.y + frame.h - half, w: frame.w, h: half }
      : { x: frame.x + 2.5, y: frame.y + 4.5, w: frame.w - 5, h: frame.h - 7 };
  }
  return (
    <svg viewBox='0 0 20 20' width='20' height='20' fill='none' aria-hidden='true'>
      <rect x={frame.x} y={frame.y} width={frame.w} height={frame.h} rx='1.5' stroke='currentColor' strokeWidth='1.2' />
      {target.kind === 'group' && target.position === 'center' && (
        <path d={`M${frame.x} ${frame.y + 3}H${frame.x + frame.w}`} stroke='currentColor' strokeWidth='1.2' />
      )}
      <rect x={fill.x} y={fill.y} width={fill.w} height={fill.h} rx='1' fill='currentColor' opacity='0.55' />
    </svg>
  );
}
