import { useEffect, useRef, useState, type RefObject } from 'react';
import { mat4, vec3 } from 'gl-matrix';
import { Raycaster, type CleoEngine } from 'cleo';
import { projectToScreen } from 'cleo/core/uiLayout';
import { fitOverlayToView, viewRectOf } from '@cleo/app-kit/engine/viewRect';
import { centreAlong, pickInside, type MeshQuery } from '../../rig/meshQuery';
import { MARKERS, type MarkerId, type RigBone, type Vec3 } from '../../rig/rigDoc';

// Rig mode's drawing over the viewport: the markers a humanoid is fitted to, then the skeleton, drawn through the
// model (an x-ray: a joint inside the arm is still seen and picked). The character is at rest and in metres, so
// a bone's head in the rig is where it is in the scene.
//
//   Markers   a click on the model places the next marker, in the middle of the limb under the pointer; a
//             placed marker is dragged to move it
//   Bones     click a joint to pick it; drag it to move it (Shift: what hangs from it moves too); Ctrl-drag from
//             it grows a new bone to where it is let go. With Centre on, a joint let go goes to the middle of
//             the limb along the view.
//
// Positions are moved straight into the SVG each frame, as the puppet layer does; a drag previews here and is
// written once, as it ends (one undo step).

const CLICK_PX = 4;
const PICK_PX = 14;
const SIDE_COLOR = { L: '#5fa8e8', R: '#ee7d6e', C: '#e9e6df' };
const ACCENT = 'rgb(var(--accent))';

export const MARKER_LABEL: Record<MarkerId, string> = {
  chin: 'Chin', groin: 'Groin', 'wrist.L': 'Left wrist', 'elbow.L': 'Left elbow', 'knee.L': 'Left knee',
  'wrist.R': 'Right wrist', 'elbow.R': 'Right elbow', 'knee.R': 'Right knee',
};

export type RigTool = 'markers' | 'bones' | 'weights' | 'off';

interface Props {
  instance: CleoEngine | null;
  bus: { emit(event: string, ...a: unknown[]): unknown };
  viewportRef: RefObject<HTMLDivElement>;
  tool: RigTool;
  query: MeshQuery | null;
  bones: RigBone[];
  markers: Partial<Record<MarkerId, Vec3>>;
  /** The marker the next click places, or null. */
  placing: MarkerId | null;
  selected: string | null;
  setSelected: (id: string | null) => void;
  /** Joints let go go to the middle of the limb along the view. */
  centre: boolean;
  onPlace: (id: MarkerId, at: Vec3) => void;
  onMove: (id: string, head: Vec3, subtree: boolean) => void;
  onGrow: (parent: string, head: Vec3) => void;
  onMissed: () => void;
}

type Drag = {
  kind: 'joint' | 'marker' | 'grow';
  id: string;
  subtree: boolean;
  down: { x: number; y: number };
  moved: boolean;
  plane: { point: vec3; normal: vec3 };
  target: Vec3;
};

const TMP_VP = mat4.create();

export function RigLayer(props: Props) {
  const live = useRef(props);
  live.current = props;
  const svgRef = useRef<SVGSVGElement>(null);
  // The drawing sits over the pane being edited (a split viewport's), which the bones are projected into.
  const rootRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [hover, setHover] = useState<{ label: string; x: number; y: number } | null>(null);
  /** Screen points this frame, by bone index and by marker. */
  const screen = useRef<{ bones: ([number, number] | null)[]; markers: Map<MarkerId, [number, number]> }>({ bones: [], markers: new Map() });

  const { bones, tool, markers } = props;
  const centreX = bones.find(b => b.parent === null)?.head[0] ?? 0;
  const sideOf = (b: RigBone): keyof typeof SIDE_COLOR => {
    const d = b.head[0] - centreX;
    return Math.abs(d) < 0.02 ? 'C' : d > 0 ? 'L' : 'R';
  };

  // Every frame: project the joints and markers, move the drawing.
  useEffect(() => {
    let raf = 0;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const { instance, viewportRef, bones: bs, markers: ms, selected, tool: t } = live.current;
      const svg = svgRef.current, el = viewportRef.current;
      const cam = instance?.scene?.activeCamera?.camera;
      if (!svg || !el || !cam || t === 'off' || t === 'weights') { if (svg) svg.style.display = 'none'; return; }
      svg.style.display = '';
      const rect = viewRectOf(instance, el)!;
      if (rootRef.current) fitOverlayToView(rootRef.current, el, rect);
      const vp = mat4.multiply(TMP_VP, cam.projectionMatrix, cam.viewMatrix);
      const d = drag.current;
      const headOf = (b: RigBone, i: number): Vec3 => {
        if (d?.moved && d.kind === 'joint') {
          const moving = d.id === b.id || (d.subtree && isBelow(bs, b, d.id));
          if (moving) {
            const at = bs.find(x => x.id === d.id)!.head;
            return [b.head[0] + d.target[0] - at[0], b.head[1] + d.target[1] - at[1], b.head[2] + d.target[2] - at[2]];
          }
        }
        void i;
        return b.head;
      };
      const proj = (p: ArrayLike<number>): [number, number] | null => {
        const s = projectToScreen(vp, vec3.fromValues(p[0], p[1], p[2]), rect.width, rect.height);
        return s.inFront ? [s.x, s.y] : null;
      };
      const pts = bs.map((b, i) => proj(headOf(b, i)));
      screen.current.bones = pts;
      const index = new Map(bs.map((b, i) => [b.id, i]));
      svg.querySelectorAll<SVGLineElement>('line[data-bone]').forEach(l => {
        const i = Number(l.dataset.bone), b = bs[i];
        const p = b?.parent === null || !b ? -1 : index.get(b.parent) ?? -1;
        const a = pts[i], c = p >= 0 ? pts[p] : null;
        const on = t === 'bones' && !!a && !!c;
        l.style.display = on ? '' : 'none';
        if (!on) return;
        l.setAttribute('x1', String(c![0])); l.setAttribute('y1', String(c![1]));
        l.setAttribute('x2', String(a![0])); l.setAttribute('y2', String(a![1]));
      });
      svg.querySelectorAll<SVGCircleElement>('circle[data-joint]').forEach(c => {
        const i = Number(c.dataset.joint), a = pts[i];
        const on = t === 'bones' && !!a;
        c.style.display = on ? '' : 'none';
        if (!on) return;
        c.setAttribute('cx', String(a![0])); c.setAttribute('cy', String(a![1]));
        const sel = bs[i]?.id === selected;
        c.setAttribute('fill', sel ? ACCENT : c.dataset.color!);
        c.setAttribute('stroke', sel ? 'white' : 'rgba(0,0,0,0.7)');
        c.setAttribute('r', sel ? '6' : '4.5');
      });
      const grow = svg.querySelector<SVGLineElement>('line[data-grow]');
      if (grow) {
        const from = d?.kind === 'grow' && d.moved ? pts[index.get(d.id) ?? -1] : null, to = d?.kind === 'grow' ? proj(d.target) : null;
        grow.style.display = from && to ? '' : 'none';
        if (from && to) { grow.setAttribute('x1', String(from[0])); grow.setAttribute('y1', String(from[1])); grow.setAttribute('x2', String(to[0])); grow.setAttribute('y2', String(to[1])); }
      }
      screen.current.markers.clear();
      svg.querySelectorAll<SVGGElement>('g[data-marker]').forEach(g => {
        const id = g.dataset.marker as MarkerId;
        const at = d?.kind === 'marker' && d.moved && d.id === id ? d.target : ms[id];
        const p = t === 'markers' && at ? proj(at) : null;
        g.style.display = p ? '' : 'none';
        if (!p) return;
        screen.current.markers.set(id, p);
        g.setAttribute('transform', `translate(${p[0]} ${p[1]})`);
      });
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  // Pointer input, on the document (after the gizmo's own).
  useEffect(() => {
    const el = props.viewportRef.current;
    if (!el) return;
    const inViewport = (e: MouseEvent) => el.contains(e.target as globalThis.Node) && !(e.target as HTMLElement | null)?.closest?.('[data-cleo-overlay]');
    const local = (e: MouseEvent) => { const r = viewRectOf(live.current.instance, el)!; return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height }; };
    const ray = (e: MouseEvent) => {
      const cam = live.current.instance?.scene?.activeCamera?.camera;
      if (!cam) return null;
      const l = local(e);
      return Raycaster.screenToRay(l.x, l.y, l.w, l.h, cam);
    };
    const pickJoint = (e: MouseEvent): number => {
      const l = local(e);
      let best = -1, bestD = PICK_PX;
      screen.current.bones.forEach((p, i) => { if (!p) return; const dd = Math.hypot(p[0] - l.x, p[1] - l.y); if (dd < bestD) { bestD = dd; best = i; } });
      return best;
    };
    const pickMarker = (e: MouseEvent): MarkerId | null => {
      const l = local(e);
      let best: MarkerId | null = null, bestD = PICK_PX;
      for (const [id, p] of screen.current.markers) { const dd = Math.hypot(p[0] - l.x, p[1] - l.y); if (dd < bestD) { bestD = dd; best = id; } }
      return best;
    };
    const planeThrough = (at: Vec3) => {
      const cam = live.current.instance?.scene?.activeCamera?.camera;
      const point = vec3.fromValues(at[0], at[1], at[2]);
      const normal = vec3.normalize(vec3.create(), vec3.sub(vec3.create(), cam ? (cam.position as vec3) : vec3.fromValues(0, 0, 10), point));
      return { point, normal };
    };
    const onPlane = (e: MouseEvent, plane: Drag['plane']): Vec3 | null => {
      const r = ray(e);
      if (!r) return null;
      const denom = vec3.dot(plane.normal, r.direction as vec3);
      if (Math.abs(denom) < 1e-6) return null;
      const t = vec3.dot(vec3.sub(vec3.create(), plane.point, r.origin as vec3), plane.normal) / denom;
      const w = vec3.scaleAndAdd(vec3.create(), r.origin as vec3, r.direction as vec3, t);
      return [w[0], w[1], w[2]];
    };
    /** A point let go, moved to the middle of the limb along the view (when Centre is on). */
    const settle = (p: Vec3): Vec3 => {
      const { query, centre, instance } = live.current;
      const cam = instance?.scene?.activeCamera?.camera;
      if (!centre || !query || !cam) return p;
      const dir = vec3.sub(vec3.create(), vec3.fromValues(p[0], p[1], p[2]), cam.position as vec3);
      return centreAlong(query, p, dir, query.height * 0.3);
    };
    const end = () => { if (drag.current) { drag.current = null; live.current.bus.emit('GIZMO_DRAG_END'); el.style.cursor = ''; } };

    const onDown = (e: MouseEvent) => {
      const p = live.current;
      if (e.button !== 0 || e.defaultPrevented || !inViewport(e) || p.tool === 'off') return;
      if (p.tool === 'markers') {
        const m = pickMarker(e);
        if (m && p.markers[m]) {
          e.preventDefault();
          drag.current = { kind: 'marker', id: m, subtree: false, down: { x: e.clientX, y: e.clientY }, moved: false, plane: planeThrough(p.markers[m]!), target: p.markers[m]! };
          p.bus.emit('GIZMO_DRAG_START', { rig: m });
        }
        return;
      }
      if (p.tool !== 'bones') return;
      const i = pickJoint(e);
      if (i < 0) return;
      e.preventDefault();
      const b = p.bones[i];
      drag.current = { kind: e.ctrlKey ? 'grow' : 'joint', id: b.id, subtree: e.shiftKey, down: { x: e.clientX, y: e.clientY }, moved: false, plane: planeThrough(b.head), target: b.head };
      p.bus.emit('GIZMO_DRAG_START', { rig: b.id });
      el.style.cursor = 'grabbing';
    };
    const onMove = (e: MouseEvent) => {
      const d = drag.current;
      if (!d) {
        if (!inViewport(e) || e.buttons) { setHover(null); return; }
        const p = live.current;
        const l = local(e);
        if (p.tool === 'bones') {
          const i = pickJoint(e);
          setHover(i >= 0 ? { label: p.bones[i].name.replace(/^.*[:|]/, ''), x: l.x, y: l.y } : null);
          el.style.cursor = i >= 0 ? 'grab' : '';
        } else if (p.tool === 'markers') {
          const m = pickMarker(e);
          setHover(m ? { label: MARKER_LABEL[m], x: l.x, y: l.y } : null);
          el.style.cursor = m ? 'grab' : p.placing ? 'crosshair' : '';
        }
        return;
      }
      if (!d.moved && Math.hypot(e.clientX - d.down.x, e.clientY - d.down.y) <= CLICK_PX) return;
      d.moved = true;
      setHover(null);
      const t = onPlane(e, d.plane);
      if (t) d.target = t;
    };
    const onUp = (e: MouseEvent) => {
      const p = live.current;
      const d = drag.current;
      if (!d) {
        // A click on the model places the next marker.
        if (p.tool !== 'markers' || !p.placing || e.button !== 0 || !inViewport(e) || !p.query) return;
        if (Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > CLICK_PX) return;
        const r = ray(e);
        const hit = r ? pickInside(p.query, r.origin as vec3, r.direction as vec3) : null;
        if (hit) p.onPlace(p.placing, hit.inside); else p.onMissed();
        return;
      }
      end();
      if (!d.moved) { if (d.kind !== 'marker') p.setSelected(d.id); return; }
      if (d.kind === 'marker') { p.onPlace(d.id as MarkerId, settle(d.target)); return; }
      if (d.kind === 'grow') { p.onGrow(d.id, settle(d.target)); return; }
      p.setSelected(d.id);
      p.onMove(d.id, settle(d.target), d.subtree);
    };
    const downAt = { x: 0, y: 0 };
    const onAnyDown = (e: MouseEvent) => { downAt.x = e.clientX; downAt.y = e.clientY; };
    const onKey = (e: KeyboardEvent) => { if (drag.current && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(); } };
    document.addEventListener('mousedown', onAnyDown, true);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    document.addEventListener('keydown', onKey, true);
    return () => {
      end();
      document.removeEventListener('mousedown', onAnyDown, true);
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [props.viewportRef]);

  if (tool === 'off' || tool === 'weights') return null;
  return (
    <>
      <div ref={rootRef} className='pointer-events-none absolute inset-0 z-10'>
      <svg ref={svgRef} className='pointer-events-none absolute inset-0 z-10 h-full w-full' style={{ display: 'none' }}>
        <g strokeLinecap='round'>
          {bones.map((b, i) => <line key={`s${b.id}`} data-bone={i} stroke='rgba(0,0,0,0.55)' strokeWidth={4} />)}
          {bones.map((b, i) => <line key={`l${b.id}`} data-bone={i} stroke={SIDE_COLOR[sideOf(b)]} strokeWidth={2} strokeOpacity={0.95} />)}
        </g>
        <line data-grow='1' stroke='white' strokeWidth={2} strokeDasharray='5 4' style={{ display: 'none' }} />
        {bones.map((b, i) => <circle key={`j${b.id}`} data-joint={i} data-color={SIDE_COLOR[sideOf(b)]} r={4.5} strokeWidth={1.5} />)}
        {MARKERS.map(m => (
          <g key={m} data-marker={m} style={{ display: 'none' }}>
            <path d='M0 -7 L7 0 L0 7 L-7 0 Z' fill={markers[m] ? ACCENT : 'none'} stroke='white' strokeWidth={1.5} />
            <text x={10} y={4} fontSize={11} fill='white' stroke='rgba(0,0,0,0.75)' strokeWidth={3} paintOrder='stroke'>{MARKER_LABEL[m]}</text>
          </g>
        ))}
      </svg>
      {hover && (
        <div className='pointer-events-none absolute z-20 rounded bg-surface/90 px-1.5 py-0.5 text-ui-xs text-fg shadow' style={{ left: hover.x + 14, top: hover.y - 10 }}>
          {hover.label}
        </div>
      )}
      </div>
      {tool === 'markers' && props.placing && (
        <div data-cleo-overlay className='pointer-events-none absolute left-1/2 top-12 z-20 -translate-x-1/2 rounded bg-surface-raised/95 px-3 py-2 text-ui-sm text-fg shadow'>
          Click the {MARKER_LABEL[props.placing].toLowerCase()}{props.placing.endsWith('.L') ? ' (on your right, in the front view)' : props.placing.endsWith('.R') ? ' (on your left, in the front view)' : ''}
        </div>
      )}
    </>
  );
}

function isBelow(bones: RigBone[], b: RigBone, ancestor: string): boolean {
  const byId = new Map(bones.map(x => [x.id, x]));
  let p = b.parent;
  for (let n = 0; p !== null && n < 200; n++) { if (p === ancestor) return true; p = byId.get(p)?.parent ?? null; }
  return false;
}
