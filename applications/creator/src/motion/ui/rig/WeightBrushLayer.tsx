import { useEffect, useRef, useState, type RefObject } from 'react';
import { mat4, vec3 } from 'gl-matrix';
import { Raycaster, type CleoEngine } from 'cleo';
import { projectToScreen } from 'cleo/core/uiLayout';
import { viewRectOf } from '@cleo/app-kit/engine/viewRect';
import type { BrushMode } from '../../rig/brush';
import type { BrushSettings } from '../../rig/paintSession';
import type { Vec3 } from '../../rig/rigDoc';

// Rig mode's weight brush over the viewport: a ring where the brush would land on the model (as posed on
// screen), and the strokes. A press paints the picked bone's weight (Ctrl takes it away, Shift smooths), a drag
// keeps painting, a release ends the stroke (one undo step). Alt-click picks the bone that holds the most there.
// The camera holds still while a stroke runs (GIZMO_DRAG_START/END).

export interface BrushHost {
  /** Where the brush would land under a ray, or null off the model. */
  hover: (origin: vec3, dir: vec3) => Vec3 | null;
  /** A stroke starts; false: nothing to paint. */
  begin: () => boolean;
  /** One dab under a ray, seen from `eye`; returns where it landed. */
  paint: (origin: vec3, dir: vec3, eye: vec3, mode: BrushMode) => Vec3 | null;
  end: () => void;
  /** Pick the bone holding the most weight under a ray. */
  pickBone: (origin: vec3, dir: vec3) => void;
}

interface Props {
  instance: CleoEngine | null;
  bus: { emit(event: string, ...a: unknown[]): unknown };
  viewportRef: RefObject<HTMLDivElement>;
  active: boolean;
  brush: BrushSettings;
  /** The bone painted, for the cursor's label. */
  boneLabel: string | null;
  host: BrushHost;
}

const TMP = mat4.create();

export function WeightBrushLayer(props: Props) {
  const live = useRef(props);
  live.current = props;
  // In the editing pane's pixels (a split viewport's), with where that pane sits in the viewport.
  const [cursor, setCursor] = useState<{ x: number; y: number; r: number; left: number; top: number; w: number; h: number } | null>(null);

  useEffect(() => {
    const el = props.viewportRef.current;
    if (!el) return;
    const inViewport = (e: MouseEvent) => el.contains(e.target as globalThis.Node) && !(e.target as HTMLElement | null)?.closest?.('[data-cleo-overlay]');
    const cam = () => live.current.instance?.scene?.activeCamera?.camera ?? null;
    const ray = (e: MouseEvent) => {
      const c = cam();
      if (!c) return null;
      const r = viewRectOf(live.current.instance, el)!;
      return Raycaster.screenToRay(e.clientX - r.left, e.clientY - r.top, r.width, r.height, c);
    };
    /** The ring on screen for a brush landing at `p`: its centre and its radius in pixels. */
    const ring = (p: Vec3) => {
      const c = cam();
      if (!c) return null;
      const r = viewRectOf(live.current.instance, el)!;
      const vp = mat4.multiply(TMP, c.projectionMatrix, c.viewMatrix);
      const v = c.viewMatrix;
      const right = vec3.fromValues(v[0], v[4], v[8]);
      const at = projectToScreen(vp, vec3.fromValues(p[0], p[1], p[2]), r.width, r.height);
      const edge = projectToScreen(vp, vec3.scaleAndAdd(vec3.create(), vec3.fromValues(p[0], p[1], p[2]), right, live.current.brush.radius), r.width, r.height);
      const host = el.getBoundingClientRect();
      return at.inFront ? { x: at.x, y: at.y, r: Math.hypot(edge.x - at.x, edge.y - at.y), left: r.left - host.left, top: r.top - host.top, w: r.width, h: r.height } : null;
    };
    let painting = false;
    let mode: BrushMode = 'add';
    let pending: MouseEvent | null = null;
    let raf = 0;
    const dabAt = (e: MouseEvent) => {
      const rr = ray(e), c = cam();
      if (!rr || !c) return;
      const p = live.current.host.paint(rr.origin as vec3, rr.direction as vec3, c.position as vec3, mode);
      setCursor(p ? ring(p) : null);
    };
    const onDown = (e: MouseEvent) => {
      if (!live.current.active || e.button !== 0 || e.defaultPrevented || !inViewport(e)) return;
      const rr = ray(e);
      if (!rr) return;
      if (e.altKey) { e.preventDefault(); live.current.host.pickBone(rr.origin as vec3, rr.direction as vec3); return; }
      if (!live.current.host.hover(rr.origin as vec3, rr.direction as vec3)) return;
      if (!live.current.host.begin()) return;
      e.preventDefault();
      painting = true;
      mode = e.ctrlKey ? 'remove' : e.shiftKey ? 'smooth' : live.current.brush.mode;
      live.current.bus.emit('GIZMO_DRAG_START', { brush: true });
      dabAt(e);
    };
    const onMove = (e: MouseEvent) => {
      if (!live.current.active) { setCursor(null); return; }
      if (painting) {
        pending = e;
        if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (pending && painting) dabAt(pending); pending = null; });
        return;
      }
      if (!inViewport(e) || e.buttons) { setCursor(null); return; }
      const rr = ray(e);
      const p = rr ? live.current.host.hover(rr.origin as vec3, rr.direction as vec3) : null;
      setCursor(p ? ring(p) : null);
      el.style.cursor = p ? 'none' : '';
    };
    const onUp = () => {
      if (!painting) return;
      painting = false;
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      live.current.host.end();
      live.current.bus.emit('GIZMO_DRAG_END');
    };
    const onLeave = () => { if (!painting) { setCursor(null); el.style.cursor = ''; } };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    el.addEventListener('mouseleave', onLeave);
    return () => {
      onUp();
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      el.removeEventListener('mouseleave', onLeave);
      el.style.cursor = '';
    };
  }, [props.viewportRef]);

  if (!props.active || !cursor) return null;
  return (
    <svg className='pointer-events-none absolute z-10' style={{ left: cursor.left, top: cursor.top, width: cursor.w, height: cursor.h }}>
      <circle cx={cursor.x} cy={cursor.y} r={Math.max(3, cursor.r)} fill='none' stroke='white' strokeWidth={1.5} strokeOpacity={0.9} />
      <circle cx={cursor.x} cy={cursor.y} r={Math.max(3, cursor.r)} fill='none' stroke='black' strokeWidth={3} strokeOpacity={0.25} />
      <circle cx={cursor.x} cy={cursor.y} r={1.5} fill='white' />
      {props.boneLabel && (
        <text x={cursor.x + Math.max(3, cursor.r) + 6} y={cursor.y + 4} fontSize={11} fill='white' stroke='rgba(0,0,0,0.75)' strokeWidth={3} paintOrder='stroke'>
          {props.boneLabel}
        </text>
      )}
    </svg>
  );
}
