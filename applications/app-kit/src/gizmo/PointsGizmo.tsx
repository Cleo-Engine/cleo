import { useEffect, useRef } from 'react';
import { mat4 } from 'gl-matrix';
import { Raycaster, uiProjectToScreen, type CleoEngine, type Node } from 'cleo';
import { FineCursor, beginAltGuard, endAltGuard, isFine, isSnap } from './gizmoKeys';
import type { GizmoBus } from './TransformGizmo';
import type { RectSnapGrid } from './rectGizmoMath';
import { fitOverlayToView, viewRectOf } from '../engine/viewRect';

/**
 * Grips on an outline's corners in the 2D view: a polygon Collider 2D's. The world twin of the tileset's outline
 * editor, and its keys: **drag** a corner to move it, **click the dot halfway along an edge** to add a corner there and
 * drag it on, **right-click** a corner to remove it (an outline keeps `minPoints`). **Alt** (or the host's grid) snaps
 * the corner, **Ctrl** drags finely, **Escape** puts the outline back. Each change is one undo step: GIZMO_DRAG_START
 * and GIZMO_DRAG_END on `bus` bracket it, as RectGizmo's drags.
 */

/** An outline whose corners have grips. */
export interface PointsTarget {
  /** What the grips' tooltips call it. */
  label: string;
  /** Its colour: the grips' border and its outline. */
  color: string;
  /** Its corners in the world, flat xy pairs, in order round it. */
  points: () => number[];
  /** Write its corners, given in the world. */
  setPoints: (world: number[]) => void;
  /** The world Z its plane lies at. */
  z: () => number;
  /** Take what an edit changes; the function returned puts it back (Escape). */
  capture: () => () => void;
  /** The fewest corners it keeps. */
  minPoints: number;
  /** Whether the outline as it stands folds inward: drawn in the warning colour. */
  folded?: () => boolean;
}

export interface PointsGizmoViewProps {
  instance: CleoEngine | null;
  bus: GizmoBus;
  node: Node | null;
  target: PointsTarget | null;
  /** False hides everything (read-only, Play, another view). */
  active: boolean;
  onEdited?: (node: Node) => void;
  /** The grid a dragged corner snaps to, given whether Alt is held; null: none. */
  snapGrid?: (alt: boolean) => RectSnapGrid | null;
  viewportRef: React.RefObject<HTMLDivElement>;
}

interface CornerDrag {
  node: Node;
  index: number;
  start: number[];
  /** The pointer's offset from the corner as the drag began, world units. */
  grab: [number, number];
  z: number;
  restore: () => void;
  pointerId: number;
  element: HTMLElement;
  cancelled: boolean;
  cursor: FineCursor;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
/** The warning colour an outline that folds inward is drawn in. */
const FOLDED_COLOR = '#f59e0b';
/** Most corners an outline shows grips for: past it, a stray point list would flood the view with buttons. */
const MAX_CORNERS = 64;

/** `v` on the grid `snap` (an axis's step from its origin). */
const onGrid = (v: number, step: number, origin: number) => step > 0 ? origin + Math.round((v - origin) / step) * step : v;

export default function PointsGizmoView({ instance, bus, node, target, active: enabled, onEdited, snapGrid, viewportRef }: PointsGizmoViewProps) {
  const active = enabled && !!node && !!target;
  const nodeRef = useRef(node); nodeRef.current = node;
  const targetRef = useRef(target); targetRef.current = target;
  const activeRef = useRef(active); activeRef.current = active;
  const editedRef = useRef(onEdited); editedRef.current = onEdited;
  const snapRef = useRef(snapGrid); snapRef.current = snapGrid;
  const rootRef = useRef<HTMLDivElement>(null);
  const outlineRef = useRef<SVGPolygonElement>(null);
  const corners = useRef<HTMLButtonElement[]>([]);
  const middles = useRef<HTMLButtonElement[]>([]);
  const dragRef = useRef<CornerDrag | null>(null);

  const view = () => {
    const cam = instance?.scene?.activeCamera?.camera;
    const rect = viewRectOf(instance, viewportRef.current);
    if (!cam || !rect) return null;
    return { cam, rect, viewProj: mat4.multiply(mat4.create(), cam.projectionMatrix, cam.viewMatrix) };
  };
  const planeAt = (clientX: number, clientY: number, z: number): [number, number] | null => {
    const v = view();
    if (!v) return null;
    const ray = Raycaster.screenToRay(clientX - v.rect.left, clientY - v.rect.top, v.rect.width, v.rect.height, v.cam);
    if (Math.abs(ray.direction[2]) < 1e-6) return null;
    const t = (z - ray.origin[2]) / ray.direction[2];
    return [ray.origin[0] + ray.direction[0] * t, ray.origin[1] + ray.direction[1] * t];
  };

  // The per-frame loop: the outline, and the grips on its corners and edges' middles.
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const root = rootRef.current, outline = outlineRef.current;
      const t = targetRef.current, v = view();
      if (!root || !outline) return;
      if (!activeRef.current || !t || !v) { root.style.display = 'none'; return; }
      root.style.display = '';
      fitOverlayToView(root, viewportRef.current, v.rect);
      const pts = t.points(), z = t.z();
      const n = Math.min(MAX_CORNERS, Math.floor(pts.length / 2));
      const screen: { x: number, y: number, inFront: boolean }[] = [];
      for (let i = 0; i < n; i++) screen.push(uiProjectToScreen(v.viewProj, [pts[i * 2], pts[i * 2 + 1], z] as never, v.rect.width, v.rect.height));
      const visible = screen.every(s => s.inFront);
      outline.setAttribute('points', visible ? screen.map(s => `${s.x.toFixed(1)},${s.y.toFixed(1)}`).join(' ') : '');
      outline.setAttribute('stroke', t.folded?.() ? FOLDED_COLOR : t.color);
      const place = (el: HTMLButtonElement | undefined, x: number, y: number, show: boolean) => {
        if (!el) return;
        el.style.display = show ? '' : 'none';
        if (show) el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
      };
      const dragging = dragRef.current;
      for (let i = 0; i < MAX_CORNERS; i++) {
        place(corners.current[i], screen[i]?.x ?? 0, screen[i]?.y ?? 0, visible && i < n);
        const j = (i + 1) % n;
        // No middle grips while a corner moves: the one being dragged would sit among them.
        place(middles.current[i], ((screen[i]?.x ?? 0) + (screen[j]?.x ?? 0)) / 2, ((screen[i]?.y ?? 0) + (screen[j]?.y ?? 0)) / 2,
          visible && i < n && !dragging);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [instance]);

  const endDrag = (commit: boolean) => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    endAltGuard();
    try { drag.element.releasePointerCapture(drag.pointerId); } catch { /* already released */ }
    if (!commit && !drag.cancelled) { drag.restore(); editedRef.current?.(drag.node); }
    bus.emit('GIZMO_DRAG_END', { axis: 'points', nodeId: drag.node.id });
  };

  /** Start dragging corner `index` of `points` (written first when a corner was just added). */
  const beginDrag = (event: React.PointerEvent<HTMLButtonElement>, index: number, insertAfter: number | null) => {
    const n = nodeRef.current, t = targetRef.current;
    if (event.button !== 0 || !n || !t || dragRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    const z = t.z();
    const at = planeAt(event.clientX, event.clientY, z);
    if (!at) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const restore = t.capture();
    bus.emit('GIZMO_DRAG_START', { axis: 'points', nodeId: n.id });
    beginAltGuard();
    let pts = t.points();
    if (insertAfter !== null) {
      // A new corner halfway along the edge, dragged on from there.
      const a = insertAfter, b = (insertAfter + 1) % (pts.length / 2);
      const mid = [(pts[a * 2] + pts[b * 2]) / 2, (pts[a * 2 + 1] + pts[b * 2 + 1]) / 2];
      pts = [...pts.slice(0, (a + 1) * 2), ...mid, ...pts.slice((a + 1) * 2)];
      t.setPoints(pts);
      editedRef.current?.(n);
      index = a + 1;
    }
    dragRef.current = {
      node: n, index, start: pts, z, restore,
      grab: [at[0] - pts[index * 2], at[1] - pts[index * 2 + 1]],
      pointerId: event.pointerId, element: event.currentTarget, cancelled: false,
      cursor: new FineCursor(event.clientX, event.clientY),
    };
  };

  const moveDrag = (event: React.PointerEvent) => {
    const drag = dragRef.current, t = targetRef.current;
    if (!drag || !t || drag.cancelled || event.pointerId !== drag.pointerId) return;
    const pos = drag.cursor.moveTo(event.clientX, event.clientY, isFine(event));
    const at = planeAt(pos.x, pos.y, drag.z);
    if (!at) return;
    let x = at[0] - drag.grab[0], y = at[1] - drag.grab[1];
    const grid = snapRef.current?.(isSnap(event)) ?? null;
    if (grid) { x = onGrid(x, grid.step[0], grid.origin[0]); y = onGrid(y, grid.step[1], grid.origin[1]); }
    const pts = [...drag.start];
    pts[drag.index * 2] = x;
    pts[drag.index * 2 + 1] = y;
    t.setPoints(pts);
    editedRef.current?.(drag.node);
  };

  /** Right-click a corner: take it out, one undo step, while more than `minPoints` remain. */
  const removeCorner = (event: React.MouseEvent, index: number) => {
    event.preventDefault();
    event.stopPropagation();
    const n = nodeRef.current, t = targetRef.current;
    if (!n || !t || dragRef.current) return;
    const pts = t.points();
    if (pts.length / 2 <= t.minPoints) return;
    bus.emit('GIZMO_DRAG_START', { axis: 'points', nodeId: n.id });
    t.capture();
    t.setPoints([...pts.slice(0, index * 2), ...pts.slice(index * 2 + 2)]);
    editedRef.current?.(n);
    bus.emit('GIZMO_DRAG_END', { axis: 'points', nodeId: n.id });
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const drag = dragRef.current;
      if (event.key !== 'Escape' || !drag || drag.cancelled) return;
      drag.cancelled = true;
      drag.restore();
      editedRef.current?.(drag.node);
    };
    const onBlur = () => endDrag(false);
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', onBlur);
      endDrag(false);
    };
  }, [bus]);

  const label = target?.label ?? '';
  const color = target?.color ?? '#fff';
  const pool = (list: React.MutableRefObject<HTMLButtonElement[]>, i: number) => (el: HTMLButtonElement | null) => { if (el) list.current[i] = el; };
  return (
    <div ref={rootRef} data-cleo-overlay className='pointer-events-none absolute inset-0 z-10 overflow-hidden' style={{ display: 'none' }}>
      <svg className='absolute inset-0 h-full w-full'>
        <polygon ref={outlineRef} fill='none' strokeWidth={1.25} vectorEffect='non-scaling-stroke' />
      </svg>
      {active && Array.from({ length: MAX_CORNERS }, (_, i) => (
        <button key={`m${i}`} ref={pool(middles, i)} type='button'
          aria-label={`${label}: add a corner here`} title={`${label}: click to add a corner here, then drag it`}
          className='pointer-events-auto absolute left-0 top-0 h-2 w-2 rounded-full border bg-surface-raised opacity-70 hover:opacity-100'
          style={{ borderColor: color, display: 'none' }}
          onPointerDown={(event) => beginDrag(event, 0, i)}
          onPointerMove={moveDrag}
          onPointerUp={() => endDrag(true)}
          onLostPointerCapture={() => endDrag(true)} />
      ))}
      {active && Array.from({ length: MAX_CORNERS }, (_, i) => (
        <button key={`c${i}`} ref={pool(corners, i)} type='button'
          aria-label={`${label}: corner ${i + 1}`}
          title={`${label}: drag the corner (Alt: snap, Ctrl: fine, Esc: put back); right-click to remove it`}
          className='pointer-events-auto absolute left-0 top-0 h-2.5 w-2.5 rounded-full border-2 bg-surface-raised transition-[width,height] hover:h-3.5 hover:w-3.5'
          style={{ borderColor: color, display: 'none' }}
          onPointerDown={(event) => beginDrag(event, i, null)}
          onPointerMove={moveDrag}
          onPointerUp={() => endDrag(true)}
          onLostPointerCapture={() => endDrag(true)}
          onContextMenu={(event) => removeCorner(event, i)} />
      ))}
    </div>
  );
}
