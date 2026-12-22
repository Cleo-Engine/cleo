import { useEffect, useRef, useState } from 'react';
import { mat4, vec3 } from 'gl-matrix';
import { Raycaster, uiProjectToScreen, type CleoEngine, type Node } from 'cleo';
import type { GizmoBus } from './TransformGizmo';
import { snapSteps } from './gizmoDrag';
import { FineCursor, beginAltGuard, endAltGuard, isFine, isSnap } from './gizmoKeys';
import { closestPointOnAxisToRay, intersectRayPlane, snapValue } from './gizmoMath';
import type { RectSnapGrid } from './rectGizmoMath';
import { fitOverlayToView, viewRectOf } from '../engine/viewRect';

/**
 * Handles on the points of a line in space (a Line node's points, a blade Trail's two ends), drawn as small HTML
 * buttons over the viewport, in the 2D view and the 3D one alike:
 *
 *  - **Drag** a point to move it: in the 2D view in its plane; in 3D over the ground plane at its height, **Shift**
 *    dragging it up and down. Seen from the side, where the ground is a line, it moves in the plane facing the view.
 *  - A **"+"** halfway between neighbours: press and drag to add a point there. One past each end lengthens the line.
 *  - **Delete** removes the selected point, **right-click** the one clicked, while more than `minPoints` remain.
 *
 * **Alt** snaps (a 2D view may always, to its grid), **Ctrl** drags finely, **Escape** puts the drag back.
 * GIZMO_DRAG_START / GIZMO_DRAG_END on `bus` bracket each edit: one undo step. Context-free: Studio hosts it through
 * features/ribbons/LineGizmo.tsx.
 */

/** A line whose points have handles. */
export interface LinePointsTarget {
  /** What the handles' tooltips call it. */
  label: string;
  color: string;
  /** Its points in the node's own space. */
  points: () => [number, number, number][];
  setPoints: (points: [number, number, number][]) => void;
  closed: () => boolean;
  /** Whether points are added and removed; false, there are always as many. */
  editable: boolean;
  /** The fewest points it keeps. */
  minPoints: number;
}

export interface LinePointsGizmoViewProps {
  instance: CleoEngine | null;
  bus: GizmoBus;
  node: Node | null;
  target: LinePointsTarget | null;
  active: boolean;
  /** The view is the 2D one: points move in the XY plane. */
  twoD: boolean;
  /** The 2D view's grid a point snaps to, given whether Alt is held; null: none. */
  snapGrid?: (alt: boolean) => RectSnapGrid | null;
  onEdited?: (node: Node) => void;
  viewportRef: React.RefObject<HTMLDivElement>;
}

type Point = [number, number, number];
interface Handle { key: string; kind: 'point' | 'insert'; index: number; at: vec3 }
interface Drag {
  node: Node;
  index: number;
  /** The points before the edit, and with an added one in place. */
  before: Point[];
  points: Point[];
  start: vec3;
  grab: vec3;
  pointerId: number;
  element: HTMLElement;
  cancelled: boolean;
  cursor: FineCursor;
}

const SELECTED = '#ff9933';
/** Most points a line shows handles for: a script's thousand-point graph would flood the view with buttons. */
export const MAX_LINE_HANDLES = 200;
/** How far past each end the "+" that lengthens a line sits, as a part of its last segment. */
const PAST_END = 0.35;

const toWorld = (node: Node, p: readonly number[]): vec3 =>
  vec3.transformMat4(vec3.create(), [p[0], p[1], p[2]], node.worldTransform);
const copy = (points: readonly Point[]): Point[] => points.map(p => [p[0], p[1], p[2]]);

/** The points of `target` between which, and past which, a point can be added: each "+", where it adds, in local space. */
export function insertPlaces(points: readonly Point[], closed: boolean): { index: number; at: Point }[] {
  const n = points.length, out: { index: number; at: Point }[] = [];
  const between = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  for (let i = 0; i + 1 < n; i++) out.push({ index: i + 1, at: between(points[i], points[i + 1], 0.5) });
  if (n < 2) return out;
  if (closed) out.push({ index: n, at: between(points[n - 1], points[0], 0.5) });
  else out.push({ index: 0, at: between(points[0], points[1], -PAST_END) }, { index: n, at: between(points[n - 1], points[n - 2], -PAST_END) });
  return out;
}

export default function LinePointsGizmoView({ instance, bus, node, target, active: enabled, twoD, snapGrid, onEdited, viewportRef }: LinePointsGizmoViewProps) {
  const active = enabled && !!node && !!target;
  const live = useRef({ node, target, active, twoD, snapGrid, onEdited });
  live.current = { node, target, active, twoD, snapGrid, onEdited };
  const [selected, setSelected] = useState(-1);
  const selectedRef = useRef(selected); selectedRef.current = selected;
  useEffect(() => setSelected(-1), [node]);
  const rootRef = useRef<HTMLDivElement>(null);
  const els = useRef(new Map<string, HTMLButtonElement>());
  const dragRef = useRef<Drag | null>(null);

  const view = () => {
    const cam = instance?.scene?.activeCamera?.camera;
    const rect = viewRectOf(instance, viewportRef.current);
    if (!cam || !rect) return null;
    return { cam, rect, viewProj: mat4.multiply(mat4.create(), cam.projectionMatrix, cam.viewMatrix) };
  };
  const handles = (): Handle[] => {
    const { node: n, target: t } = live.current;
    if (!n || !t) return [];
    const points = t.points().slice(0, MAX_LINE_HANDLES);
    const out: Handle[] = points.map((p, i) => ({ key: `p${i}`, kind: 'point', index: i, at: toWorld(n, p) }));
    if (t.editable && points.length < MAX_LINE_HANDLES)
      insertPlaces(points, t.closed()).forEach((h, i) => out.push({ key: `i${i}`, kind: 'insert', index: h.index, at: toWorld(n, h.at) }));
    return out;
  };

  // Placed every frame, so they follow the node, the inspector and undo without any bookkeeping.
  const keysRef = useRef('');
  const [, redraw] = useState(0);
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const root = rootRef.current;
      if (!root) return;
      const v = live.current.active ? view() : null;
      if (!v) { root.style.display = 'none'; return; }
      root.style.display = '';
      fitOverlayToView(root, viewportRef.current, v.rect);
      const hs = handles(), keys = hs.map(h => h.key).join('|');
      if (keys !== keysRef.current) { keysRef.current = keys; redraw(x => x + 1); return; }
      for (const h of hs) {
        const el = els.current.get(h.key);
        if (!el) continue;
        const s = uiProjectToScreen(v.viewProj, h.at, v.rect.width, v.rect.height);
        // No "+" while a point moves: the dragged one would sit among them.
        const shown = s.inFront && !(h.kind === 'insert' && dragRef.current);
        el.style.visibility = shown ? '' : 'hidden';
        if (!shown) continue;
        el.style.transform = `translate(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px) translate(-50%, -50%)`;
        el.style.borderColor = h.kind === 'point' && h.index === selectedRef.current ? SELECTED : live.current.target?.color ?? '';
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [instance]);

  /** Where the pointer puts a point that was at `start`, or null while the view cannot say. */
  const pointAt = (x: number, y: number, start: vec3, vertical: boolean): vec3 | null => {
    const v = view();
    if (!v) return null;
    const ray = Raycaster.screenToRay(x - v.rect.left, y - v.rect.top, v.rect.width, v.rect.height, v.cam);
    if (live.current.twoD) return intersectRayPlane(ray.origin, ray.direction, start, [0, 0, 1])?.point ?? null;
    if (vertical) {
      const hit = closestPointOnAxisToRay(start, [0, 1, 0], ray.origin, ray.direction);
      return hit.degenerate ? null : vec3.scaleAndAdd(vec3.create(), start, [0, 1, 0], hit.s);
    }
    // The view's own direction, not the ray's: the plane must not change as the pointer moves.
    const view3 = v.cam.viewMatrix, back: Point = [view3[2], view3[6], view3[10]];
    return intersectRayPlane(ray.origin, ray.direction, start, Math.abs(back[1]) > 0.2 ? [0, 1, 0] : back)?.point ?? null;
  };

  const write = (n: Node, points: Point[]) => { live.current.target?.setPoints(points); live.current.onEdited?.(n); };

  const endDrag = (commit: boolean) => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    endAltGuard();
    try { drag.element.releasePointerCapture(drag.pointerId); } catch { /* already released */ }
    if (!commit && !drag.cancelled) write(drag.node, drag.before);
    bus.emit('GIZMO_DRAG_END', { axis: 'points', nodeId: drag.node.id });
  };

  const beginDrag = (event: React.PointerEvent<HTMLButtonElement>, handle: Handle) => {
    const { node: n, target: t } = live.current;
    if (event.button !== 0 || !n || !t || dragRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    // Where it is now: the handles were drawn some frames ago.
    const now = handles().find(h => h.key === handle.key);
    if (!now) return;
    const at = pointAt(event.clientX, event.clientY, now.at, false) ?? now.at;
    event.currentTarget.setPointerCapture(event.pointerId);
    bus.emit('GIZMO_DRAG_START', { axis: 'points', nodeId: n.id });
    beginAltGuard();
    const before = copy(t.points()), points = copy(before);
    if (now.kind === 'insert') {
      const inverse = mat4.invert(mat4.create(), n.worldTransform);
      const local = inverse ? vec3.transformMat4(vec3.create(), now.at, inverse) : now.at;
      points.splice(now.index, 0, [local[0], local[1], local[2]]);
      write(n, copy(points));
    }
    setSelected(now.index);
    dragRef.current = {
      node: n, index: now.index, before, points, start: now.at, grab: vec3.subtract(vec3.create(), at, now.at),
      pointerId: event.pointerId, element: event.currentTarget, cancelled: false, cursor: new FineCursor(event.clientX, event.clientY),
    };
  };

  const moveDrag = (event: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag || drag.cancelled || event.pointerId !== drag.pointerId) return;
    const pos = drag.cursor.moveTo(event.clientX, event.clientY, isFine(event));
    const flat = live.current.twoD;
    const vertical = event.shiftKey && !flat;
    const world = pointAt(pos.x, pos.y, drag.start, vertical);
    const inverse = mat4.invert(mat4.create(), drag.node.worldTransform);
    if (!world || !inverse) return;
    if (!vertical) vec3.subtract(world, world, drag.grab);
    if (flat) {
      const grid = live.current.snapGrid?.(isSnap(event)) ?? null;
      if (grid) for (const k of [0, 1] as const)
        if (grid.step[k] > 0) world[k] = grid.origin[k] + Math.round((world[k] - grid.origin[k]) / grid.step[k]) * grid.step[k];
    } else if (isSnap(event)) for (const k of [0, 1, 2]) if (vertical === (k === 1)) world[k] = snapValue(world[k], snapSteps.translate);
    vec3.transformMat4(world, world, inverse);
    const points = copy(drag.points);
    // A plane dragged in keeps its depth exactly: no drift from the round trip.
    points[drag.index] = [world[0], world[1], flat && drag.node.worldTransform[2] === 0 && drag.node.worldTransform[6] === 0 ? drag.points[drag.index][2] : world[2]];
    write(drag.node, points);
  };

  const remove = (index: number): boolean => {
    const { node: n, target: t } = live.current;
    if (!n || !t || !t.editable || dragRef.current) return false;
    const points = copy(t.points());
    if (index < 0 || index >= points.length || points.length <= t.minPoints) return false;
    bus.emit('GIZMO_DRAG_START', { axis: 'points', nodeId: n.id });
    points.splice(index, 1);
    write(n, points);
    bus.emit('GIZMO_DRAG_END', { axis: 'points', nodeId: n.id });
    setSelected(-1);
    return true;
  };
  const removeRef = useRef(remove); removeRef.current = remove;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const drag = dragRef.current;
      if (event.key === 'Escape' && drag) {
        if (!drag.cancelled) { drag.cancelled = true; write(drag.node, drag.before); }
        return;
      }
      if ((event.key !== 'Delete' && event.key !== 'Backspace') || drag || !live.current.active || selectedRef.current < 0) return;
      const el = event.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      // A selected point takes the key, removed or not: it must not delete the node.
      removeRef.current(selectedRef.current);
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    // A press anywhere else lets go of the point, so Delete is the node's again.
    const onDown = (event: PointerEvent) => { if (!rootRef.current?.contains(event.target as globalThis.Node)) setSelected(-1); };
    const onBlur = () => endDrag(false);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('blur', onBlur);
      endDrag(false);
    };
  }, [bus]);

  const label = target?.label ?? '';
  const updown = twoD ? '' : ', Shift: up and down';
  return (
    <div ref={rootRef} data-cleo-overlay className='pointer-events-none absolute inset-0 z-10 overflow-hidden' style={{ display: 'none' }}>
      {active && handles().map(h => {
        const text = h.kind === 'insert' ? `${label}: drag to add a point here`
          : `${label}: point ${h.index + 1}. Drag to move it (Alt: snap, Ctrl: fine${updown}, Esc: put back)${target!.editable ? '; right-click to remove it' : ''}`;
        return (
          <button key={h.key} type='button' aria-label={text} title={text}
            ref={el => { if (el) els.current.set(h.key, el); else els.current.delete(h.key); }}
            className={'pointer-events-auto absolute left-0 top-0 flex items-center justify-center rounded-full border-2 bg-surface-raised text-[9px] leading-none '
              + (h.kind === 'insert' ? 'h-2.5 w-2.5 opacity-70 hover:opacity-100' : 'h-3 w-3')}
            style={{ borderColor: target!.color, cursor: 'grab', visibility: 'hidden' }}
            onPointerDown={event => beginDrag(event, h)}
            onPointerMove={moveDrag}
            onPointerUp={() => endDrag(true)}
            onLostPointerCapture={() => endDrag(true)}
            onContextMenu={event => { event.preventDefault(); event.stopPropagation(); if (h.kind === 'point') remove(h.index); }}>
            {h.kind === 'insert' ? '+' : null}
          </button>
        );
      })}
    </div>
  );
}
