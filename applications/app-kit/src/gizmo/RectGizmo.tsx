import { useEffect, useRef } from 'react';
import { mat4 } from 'gl-matrix';
import { Raycaster, uiProjectToScreen, type CleoEngine, type Node } from 'cleo';
import { FineCursor, beginAltGuard, endAltGuard, isFine, isSnap } from './gizmoKeys';
import GizmoDragOverlay, { type GizmoOverlayHandle } from './GizmoDragOverlay';
import type { GizmoOverlayModel } from './gizmoDrag';
import type { GizmoBus } from './TransformGizmo';
import {
  GRIPS, SNAP_PX, fromFrame, gripPoint, rectReadout, solveRectDrag, toFrame,
  type Grip, type Rect2, type RectSnapGrid,
} from './rectGizmoMath';
import { fitOverlayToView, viewRectOf } from '../engine/viewRect';

/**
 * Grips on a node's rectangles in the 2D view: a room's, a collider's, a trigger's, a camera's frame and dead zone,
 * a sprite's quad. The 2D twin of the box handles (BoxVolumeGizmo), and UI mode's grips (the same GRIPS and guide
 * snapping, rectGizmoMath) put on the world's XY plane.
 *
 * Dragging a grip moves its edges and keeps the opposite ones; the target turns the new rect into the node's own
 * fields (a size, an offset, a scale, a zoom). The gizmo keys hold as everywhere: **Shift** grows both sides about
 * the centre, **Alt** snaps (to the grid the host gives, and to the other rects' edges and centres), **Ctrl** is
 * fine, and **Escape** puts the rect back. The node's move gizmo stays up alongside.
 *
 * Nothing here records undo itself: it edits through the targets and calls `onEdited`; the drag's GIZMO_DRAG_START /
 * GIZMO_DRAG_END on `bus` bracket one undo step and pause the view's camera.
 */

/** One rectangle a node shows grips on. */
export interface RectTarget {
  /** What its grips' tooltips call it ("Room", "Dead zone"). */
  label: string;
  /** Its colour: the grips' border and its outline. */
  color: string;
  /** The rect now, in its frame (world XY turned by -`angle`). */
  rect: () => Rect2;
  /** How far its frame is turned about Z, radians; 0 or absent: the world's axes. */
  angle?: () => number;
  /** The world Z its plane lies at. */
  z: () => number;
  /** Take what a drag will change; the function returned puts it back (Escape). */
  capture: () => () => void;
  /** Write the rect the drag has reached; `start` is the rect as the drag began. */
  apply: (next: Rect2, start: Rect2) => void;
  /** The smallest width and height. */
  minSize?: [number, number];
  /** Keep the rect's shape: on the corner grips, or on every grip (a camera's frame). */
  keepAspect?: 'corners' | 'always';
  /** Always about its centre, Shift or not (a rect centred on its node by definition). */
  centred?: boolean;
  /** Draw its outline dashed (a rect nothing else draws, like a dead zone); absent draws it solid. */
  dashed?: boolean;
  /** Faint outlines that go with it (a camera's look-ahead), in the same frame. */
  ghosts?: () => Rect2[];
}

export interface RectGizmoViewProps {
  instance: CleoEngine | null;
  bus: GizmoBus;
  /** The node the rects belong to; null shows nothing. */
  node: Node | null;
  targets: RectTarget[];
  /** False hides everything (read-only, Play, another view). */
  active: boolean;
  /** After every change a grip makes. */
  onEdited?: (node: Node) => void;
  /** The grid a dragged edge snaps to, given whether Alt is held; null: none. */
  snapGrid?: (alt: boolean) => RectSnapGrid | null;
  /** Other rects' edges and centres, read once as a drag begins; taken while snapping. */
  guides?: () => { x: number[]; y: number[] };
  viewportRef: React.RefObject<HTMLDivElement>;
}

interface RectDrag {
  node: Node;
  target: RectTarget;
  grip: Grip;
  start: Rect2;
  angle: number;
  z: number;
  /** The pointer's point on the plane as the drag began, in the rect's frame. */
  grab: [number, number];
  restore: () => void;
  guides: { x: number[]; y: number[] } | null;
  pointerId: number;
  element: HTMLElement;
  cancelled: boolean;
  cursor: FineCursor;
  /** The guides the edges sit on now, for the overlay. */
  guideX: number | null;
  guideY: number | null;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
/** Below this many screen pixels on a side, a rect shows no grips: they would pile onto the move gizmo's centre. */
const MIN_GRIP_SPAN_PX = 28;
/** Below this many on a side, that side's middle grips stay hidden: the corners are enough, and not crowded. */
const MIN_EDGE_GRIP_SPAN_PX = 56;
/** How far past a rect a guide line is drawn, world units. */
const GUIDE_OVERRUN = 1.5;

const gripKey = (t: number, g: Grip) => `${t}:${g.key}`;

export default function RectGizmoView({ instance, bus, node, targets, active: enabled, onEdited, snapGrid, guides, viewportRef }: RectGizmoViewProps) {
  const active = enabled && !!node && targets.length > 0;
  const nodeRef = useRef(node); nodeRef.current = node;
  const targetsRef = useRef(targets); targetsRef.current = targets;
  const activeRef = useRef(active); activeRef.current = active;
  const editedRef = useRef(onEdited); editedRef.current = onEdited;
  const snapRef = useRef(snapGrid); snapRef.current = snapGrid;
  const guidesRef = useRef(guides); guidesRef.current = guides;
  const rootRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const outlines = useRef<SVGPolygonElement[]>([]);
  const gripRefs = useRef(new Map<string, HTMLButtonElement>());
  const overlayRef = useRef<GizmoOverlayHandle>(null);
  const dragRef = useRef<RectDrag | null>(null);

  // The rectangle the active camera draws into: the editing pane of a split viewport, else the viewport.
  const view = () => {
    const cam = instance?.scene?.activeCamera?.camera;
    const rect = viewRectOf(instance, viewportRef.current);
    if (!cam || !rect) return null;
    return { cam, rect, viewProj: mat4.multiply(mat4.create(), cam.projectionMatrix, cam.viewMatrix) };
  };
  /** Where the pointer at (clientX, clientY) meets the plane z, in world XY. */
  const planeAt = (clientX: number, clientY: number, z: number): [number, number] | null => {
    const v = view();
    if (!v) return null;
    const ray = Raycaster.screenToRay(clientX - v.rect.left, clientY - v.rect.top, v.rect.width, v.rect.height, v.cam);
    if (Math.abs(ray.direction[2]) < 1e-6) return null;
    const t = (z - ray.origin[2]) / ray.direction[2];
    return [ray.origin[0] + ray.direction[0] * t, ray.origin[1] + ray.direction[1] * t];
  };

  // The per-frame loop: place the grips, draw the outlines, and the drag's readout and guides.
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const root = rootRef.current, svg = svgRef.current;
      const n = nodeRef.current;
      const v = view();
      if (!root || !svg) return;
      if (!n || !activeRef.current || !v) {
        root.style.display = 'none';
        overlayRef.current?.draw(null, null);
        return;
      }
      root.style.display = '';
      fitOverlayToView(root, viewportRef.current, v.rect);
      const project = (p: [number, number], z: number) => uiProjectToScreen(v.viewProj, [p[0], p[1], z] as never, v.rect.width, v.rect.height);

      let used = 0;
      const polygon = (rect: Rect2, angle: number, z: number, color: string, dashed: boolean, opacity: number) => {
        const corners: [number, number][] = [[rect.min[0], rect.min[1]], [rect.max[0], rect.min[1]], [rect.max[0], rect.max[1]], [rect.min[0], rect.max[1]]];
        const pts: string[] = [];
        for (const c of corners) {
          const s = project(fromFrame(c, angle), z);
          if (!s.inFront) return;
          pts.push(`${s.x.toFixed(1)},${s.y.toFixed(1)}`);
        }
        const el = polygonAt(svg, outlines.current, used++);
        el.setAttribute('points', pts.join(' '));
        el.setAttribute('stroke', color);
        el.setAttribute('stroke-dasharray', dashed ? '5 4' : 'none');
        el.style.opacity = String(opacity);
        el.style.display = '';
      };

      const list = targetsRef.current;
      list.forEach((t, ti) => {
        const rect = t.rect(), angle = t.angle?.() ?? 0, z = t.z();
        polygon(rect, angle, z, t.color, !!t.dashed, 0.9);
        for (const g of t.ghosts?.() ?? []) polygon(g, angle, z, t.color, true, 0.4);
        // Small on screen: the corners only, or no grips at all, rather than a pile over the move gizmo's centre. The
        // rect being dragged keeps its grips whatever its size.
        const o = project(fromFrame(rect.min, angle), z);
        const across = project(fromFrame([rect.max[0], rect.min[1]], angle), z);
        const up = project(fromFrame([rect.min[0], rect.max[1]], angle), z);
        const spanX = Math.hypot(across.x - o.x, across.y - o.y), spanY = Math.hypot(up.x - o.x, up.y - o.y);
        const dragging = dragRef.current?.target === t;
        for (const g of GRIPS) {
          const el = gripRefs.current.get(gripKey(ti, g));
          if (!el) continue;
          const s = project(fromFrame(gripPoint(rect, g), angle), z);
          const hidden = !dragging && (Math.min(spanX, spanY) < MIN_GRIP_SPAN_PX
            || (!g.x && spanX < MIN_EDGE_GRIP_SPAN_PX) || (!g.y && spanY < MIN_EDGE_GRIP_SPAN_PX));
          if (!s.inFront || hidden) { el.style.display = 'none'; continue; }
          el.style.display = '';
          el.style.cursor = angle ? 'grab' : g.cursor;
          el.style.transform = `translate(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px) translate(-50%, -50%)`;
        }
      });
      for (let i = used; i < outlines.current.length; i++) outlines.current[i].style.display = 'none';

      const drag = dragRef.current;
      if (drag && !drag.cancelled) {
        const rect = drag.target.rect();
        const model: GizmoOverlayModel = { lines: [], labels: [] };
        const w = (p: [number, number]) => { const q = fromFrame(p, drag.angle); return [q[0], q[1], drag.z] as never; };
        if (drag.guideX !== null) model.lines.push({ points: [w([drag.guideX, rect.min[1] - GUIDE_OVERRUN]), w([drag.guideX, rect.max[1] + GUIDE_OVERRUN])], color: 'neutral', dashed: true });
        if (drag.guideY !== null) model.lines.push({ points: [w([rect.min[0] - GUIDE_OVERRUN, drag.guideY]), w([rect.max[0] + GUIDE_OVERRUN, drag.guideY])], color: 'neutral', dashed: true });
        model.labels.push({ at: w(gripPoint(rect, drag.grip)), text: rectReadout(rect), color: 'neutral' });
        const host = viewportRef.current?.getBoundingClientRect();
        overlayRef.current?.draw(model, { viewProj: v.viewProj, width: v.rect.width, height: v.rect.height,
                                          left: host ? v.rect.left - host.left : 0, top: host ? v.rect.top - host.top : 0 });
      } else {
        overlayRef.current?.draw(null, null);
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
    // Closes the history interaction (one undo step), re-enables the camera, and swallows the release click.
    bus.emit('GIZMO_DRAG_END', { axis: 'rect', nodeId: drag.node.id });
  };

  const beginDrag = (event: React.PointerEvent<HTMLButtonElement>, target: RectTarget, grip: Grip) => {
    const n = nodeRef.current;
    if (event.button !== 0 || !n || dragRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    const angle = target.angle?.() ?? 0, z = target.z();
    const at = planeAt(event.clientX, event.clientY, z);
    if (!at) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      node: n, target, grip, start: target.rect(), angle, z, grab: toFrame(at, angle),
      restore: target.capture(), guides: angle ? null : guidesRef.current?.() ?? null,
      pointerId: event.pointerId, element: event.currentTarget, cancelled: false,
      cursor: new FineCursor(event.clientX, event.clientY), guideX: null, guideY: null,
    };
    beginAltGuard();
    bus.emit('GIZMO_DRAG_START', { axis: 'rect', nodeId: n.id });
  };

  const moveDrag = (event: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag || drag.cancelled || event.pointerId !== drag.pointerId) return;
    const pos = drag.cursor.moveTo(event.clientX, event.clientY, isFine(event));
    const at = planeAt(pos.x, pos.y, drag.z);
    const v = view();
    if (!at || !v) return;
    const p = toFrame(at, drag.angle);
    const alt = isSnap(event);
    // Snapping only on the world's axes: a turned rect's edges are on no grid line.
    const grid = drag.angle ? null : snapRef.current?.(alt) ?? null;
    const snapping = alt || !!grid;
    // The guides' reach: SNAP_PX screen pixels, in world units at the view's zoom.
    const a = uiProjectToScreen(v.viewProj, [0, 0, drag.z] as never, v.rect.width, v.rect.height);
    const b = uiProjectToScreen(v.viewProj, [1, 0, drag.z] as never, v.rect.width, v.rect.height);
    const pxPerUnit = Math.max(1e-6, Math.hypot(b.x - a.x, b.y - a.y));
    const result = solveRectDrag(drag.start, drag.grip, [p[0] - drag.grab[0], p[1] - drag.grab[1]], {
      symmetric: drag.target.centred || event.shiftKey,
      keepAspect: drag.target.keepAspect ?? false,
      snap: grid,
      guidesX: snapping ? drag.guides?.x : undefined,
      guidesY: snapping ? drag.guides?.y : undefined,
      tolerance: SNAP_PX / pxPerUnit,
      minSize: drag.target.minSize,
    });
    drag.guideX = result.guideX;
    drag.guideY = result.guideY;
    drag.target.apply(result.rect, drag.start);
    editedRef.current?.(drag.node);
  };

  // Escape stops a drag following and puts the rect back; the drag still ends on the release, so the click it makes
  // is not sent to whatever is under the cursor. Losing the window or unmounting cancels too.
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

  const setRef = (key: string) => (el: HTMLButtonElement | null) => {
    if (el) gripRefs.current.set(key, el); else gripRefs.current.delete(key);
  };

  return <>
    {/* Hidden (display: none) until the loop has placed it, so nothing flashes at the top-left. */}
    <div ref={rootRef} data-cleo-overlay className='pointer-events-none absolute inset-0 z-10 overflow-hidden' style={{ display: 'none' }}>
      <svg ref={svgRef} className='absolute inset-0 h-full w-full' />
      {active && targets.map((t, ti) => GRIPS.map(g => (
        <button key={gripKey(ti, g)} ref={setRef(gripKey(ti, g))} type='button'
          aria-label={`${t.label}: ${gripTitle(g)}`} title={`${t.label}: ${gripTitle(g)}`}
          className='pointer-events-auto absolute left-0 top-0 h-2.5 w-2.5 border-2 bg-surface-raised transition-[width,height] hover:h-3.5 hover:w-3.5'
          style={{ borderColor: t.color, display: 'none' }}
          onPointerDown={(event) => beginDrag(event, t, g)}
          onPointerMove={moveDrag}
          onPointerUp={() => endDrag(true)}
          onLostPointerCapture={() => endDrag(true)} />
      )))}
    </div>
    <GizmoDragOverlay ref={overlayRef} />
  </>;
}

/** A grip's tooltip: what it drags, and the keys. */
function gripTitle(g: Grip): string {
  const what = g.x && g.y ? 'drag the corner' : 'drag the edge';
  return `${what} (Shift: both sides, Alt: snap, Ctrl: fine, Esc: put back)`;
}

function polygonAt(svg: SVGSVGElement, pool: SVGPolygonElement[], index: number): SVGPolygonElement {
  let el = pool[index];
  if (!el) {
    el = document.createElementNS(SVG_NS, 'polygon');
    el.setAttribute('fill', 'none');
    el.setAttribute('stroke-width', '1.25');
    el.setAttribute('vector-effect', 'non-scaling-stroke');
    svg.appendChild(el);
    pool[index] = el;
  }
  return el;
}
