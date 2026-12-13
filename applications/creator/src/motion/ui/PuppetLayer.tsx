import { useEffect, useMemo, useRef, useState, type MutableRefObject, type RefObject } from 'react';
import { mat4, vec3 } from 'gl-matrix';
import { Raycaster, type CleoEngine } from 'cleo';
import { projectToScreen } from 'cleo/core/uiLayout';
import { fitOverlayToView, viewRectOf } from '@cleo/app-kit/engine/viewRect';
import { solvedPoseLocals } from '../bakeMotion';
import type { Limb, MotionPose } from '../motionDoc';
import { modelPose, type MotionRig } from '../motionRig';
import { dragJoint } from '../poseDrag';
import { handlePoint, puppetDrag, type HipsFeet, type PuppetHandle } from '../puppet';
import { rigAxes } from '../jointLimits';
import type { MotionStage } from './motionStage';

// The figure's handles, drawn over everything -- the reference video included -- so posing against the video
// is posing the figure you see. Each frame the stage's joints are projected into the viewport and the
// stick figure and its handles are moved there (straight into the SVG, no React render per frame).
//
//   press a handle and drag     the figure follows (puppet.ts): the frame under the playhead is posed -- its
//                               key, or a key made there (the workspace's `onBegin`)
//   Alt while dragging          only the bone above the joint turns (with the viewport's Rotate on, a drag
//                               turns it and Alt pulls instead)
//   click                       selects the handle (the Pose tab, the rotate rings, P to pin)
//   double-click                resets what the handle moves to the previous key's pose (or rest)
//   Esc while dragging          the pose goes back as it was
//
// Picking is in 2D, on what is drawn: the handle nearest the pointer within reach, the selected one (then
// the nearer one) when two overlap. A drag that cannot reach the pointer -- an arm at full stretch -- draws
// a dashed line to it, so a stop reads as the figure's limit, not a stuck tool.
//
// In Show me the figure (`mapping`) every joint is offered, and a click names it instead.

/** A press that moves no further than this is a click. */
const CLICK_PX = 4;
/** How near the pointer a handle must be to be picked, px. */
const PICK_PX = 16;

const SIDE_COLOR = { L: '#5fa8e8', R: '#ee7d6e', C: '#e9e6df' };
const ACCENT = 'rgb(var(--accent))';

export interface DragEnd {
  cancelled: boolean;
  handle: PuppetHandle;
  start: MotionPose;
  target: vec3;
}

export interface PuppetOptions {
  limits: boolean;
  hipsFeet: HipsFeet;
  keepLengths: boolean;
  chain: number;
}

/**
 * The pose with `handle` dragged to `target` (model space) from `start`: the puppet's solve, or the old
 * free drag when Advanced asks for stretch or a fixed chain. `turn`: only the bone above the joint turns.
 */
export function solvePuppet(rig: MotionRig, start: MotionPose, handle: PuppetHandle, target: vec3, o: PuppetOptions, turn: boolean): MotionPose {
  if (!o.keepLengths || o.chain > 0) return dragJoint(rig, start, handle.bone, target, { chain: o.chain, keepLengths: o.keepLengths });
  return puppetDrag(rig, start, handle, target, { limits: o.limits, hipsFeet: o.hipsFeet, alt: turn });
}

interface Props {
  instance: CleoEngine | null;
  bus: { emit(event: string, ...a: any[]): unknown };
  viewportRef: RefObject<HTMLDivElement>;
  stage: MutableRefObject<MotionStage | null>;
  rig: MotionRig | null;
  handles: PuppetHandle[];
  /** Draw (and take presses): off with the Skeleton switch, or while a clip of the character's plays. */
  visible: boolean;
  details: boolean;
  selected: string | null;
  setSelected: (id: string | null) => void;
  /** Handles whose hand or foot is pinned on the frame shown. */
  pinned: ReadonlySet<string>;
  /** The motion plays: the handles fade, and a press stops it first. */
  playing: boolean;
  options: PuppetOptions;
  /** The viewport's Rotate mode: a drag turns the bone above the joint, as Alt does in Move (and Alt pulls). */
  turn: boolean;
  /** A drag starts: the pose of the frame at the playhead, ready to edit (null: nothing to pose). */
  onBegin: () => MotionPose | null;
  /** The pose as dragged, every move (show it now). */
  onPreview: (pose: MotionPose) => void;
  /** The pose as dragged, once a frame (write it). */
  onCommit: (pose: MotionPose) => void;
  onEnd: (end: DragEnd) => void;
  /** Double-click: what the handle moves goes back to the previous key's pose (or rest). */
  onReset: (handle: PuppetHandle) => void;
  /** Show me the figure: the joint the user is asked for, and where the click goes. */
  mapping: { prompt: string; onPick: (bone: number) => void } | null;
  /** Map mode: the handles linked to the video, ringed in their link's colour (handle id → colour). */
  rings?: ReadonlyMap<string, string>;
  /** Each frame, once the joints are projected: where they are on screen (Map mode's lines to the video). */
  onFrame?: (screen: PuppetScreen) => void;
}

/** Where the joints are drawn this frame, viewport px, by bone index (`ok`: in front of the camera). */
export interface PuppetScreen {
  x: Float32Array;
  y: Float32Array;
  d: Float32Array;
  ok: Uint8Array;
  /** The top of the head (the head handle's point), when drawn. */
  headTop: [number, number, number] | null;
}

/** A handle's point on screen this frame, or null. */
export function handleOnScreen(sc: PuppetScreen, h: PuppetHandle): [number, number] | null {
  if (h.kind === 'head') return sc.headTop ? [sc.headTop[0], sc.headTop[1]] : null;
  return sc.ok[h.bone] ? [sc.x[h.bone], sc.y[h.bone]] : null;
}

export function PuppetLayer(props: Props) {
  const { rig, handles, visible, details, mapping } = props;
  const live = useRef(props);
  live.current = props;
  const svgRef = useRef<SVGSVGElement>(null);
  // The drawing sits over the pane being edited (a split viewport's), which the handles are projected into.
  const rootRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ label: string; x: number; y: number } | null>(null);

  // --- What is drawn: the bones between joints, the handles, the head's top ---
  const shape = useMemo(() => {
    if (!rig) return null;
    const shownHandles = mapping
      ? rig.bones.map((b, i) => ({ id: b.name, bone: i, kind: 'generic' as const, label: b.name.replace(/^.*[:|]/, ''), detail: false })).filter(h => rig.bones[h.bone].joint)
      : handles.filter(h => details || !h.detail);
    // Without Details, the small joints' bones go too: a detail handle's whole branch, unless a main handle
    // hangs below it (a spine bone between the hips and the chest stays drawn).
    const hidden = new Set<number>();
    if (!mapping && !details) {
      const main = new Set(handles.filter(h => !h.detail).map(h => h.bone));
      for (const h of handles) {
        if (!h.detail) continue;
        const branch = new Set<number>();
        markSubtree(rig, h.bone, branch);
        if (![...branch].some(i => main.has(i))) for (const i of branch) hidden.add(i);
      }
    }
    // Each joint and the nearest joint above it.
    const lines: [number, number][] = [];
    rig.bones.forEach((b, i) => {
      if (!b.joint || hidden.has(i)) return;
      let p = b.parent;
      while (p >= 0 && !rig.bones[p].joint) p = rig.bones[p].parent;
      if (p >= 0 && !hidden.has(p)) lines.push([i, p]);
    });
    const head = handles.find(h => h.kind === 'head');
    // Each joint's side, from where it sits across the body (whatever its name says).
    const axes = rigAxes(rig);
    const centre = rig.hips >= 0 ? rig.restModel.pos[rig.hips] : vec3.create();
    const side = rig.bones.map((_, i): 'L' | 'R' | 'C' => {
      const across = vec3.dot(vec3.sub(vec3.create(), rig.restModel.pos[i], centre), axes.left);
      return Math.abs(across) < rig.height * 0.02 ? 'C' : across > 0 ? 'L' : 'R';
    });
    return { shownHandles, lines, side, head: head ? headTip(rig, head.bone) : null, headBone: head?.bone ?? -1 };
  }, [rig, handles, details, mapping]);
  const shapeRef = useRef(shape);
  shapeRef.current = shape;

  /** Screen points this frame (viewport px) by bone index, and depth, for picking. */
  const screen = useRef<PuppetScreen>({
    x: new Float32Array(0), y: new Float32Array(0), d: new Float32Array(0), ok: new Uint8Array(0), headTop: null,
  });
  const drag = useRef<{
    handle: PuppetHandle; start: MotionPose | null; plane: { point: vec3; normal: vec3 } | null; down: { x: number; y: number };
    moved: boolean; pending: MotionPose | null; raf: number; target: vec3; band: [number, number, number, number] | null;
  } | null>(null);

  // Every frame: project the joints, move the drawing.
  useEffect(() => {
    let raf = 0;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const { instance, stage, viewportRef, playing, selected, pinned } = live.current;
      const svg = svgRef.current, s = stage.current, el = viewportRef.current, sh = shapeRef.current;
      const cam = instance?.scene?.activeCamera?.camera;
      if (!svg || !s || !el || !sh || !cam || !rig || !live.current.visible) { if (svg) svg.style.display = 'none'; return; }
      svg.style.display = '';
      const rect = viewRectOf(instance, el)!;
      if (rootRef.current) fitOverlayToView(rootRef.current, el, rect);
      const viewProj = mat4.multiply(TMP_VP, cam.projectionMatrix, cam.viewMatrix);
      const world = s.jointWorld();
      const n = rig.bones.length;
      const sc = screen.current;
      if (sc.x.length !== n) { sc.x = new Float32Array(n); sc.y = new Float32Array(n); sc.d = new Float32Array(n); sc.ok = new Uint8Array(n); }
      for (let i = 0; i < n; i++) {
        const w = world.get(rig.bones[i].name);
        const p = w ? projectToScreen(viewProj, w, rect.width, rect.height) : null;
        sc.ok[i] = p && p.inFront ? 1 : 0;
        if (p) { sc.x[i] = p.x; sc.y[i] = p.y; sc.d[i] = p.distance; }
      }
      // The head's top: its end joint, or as far again past the head as the neck is below it.
      sc.headTop = null;
      if (sh.head && sh.headBone >= 0 && sc.ok[sh.headBone]) {
        if (sh.head.child >= 0 && sc.ok[sh.head.child]) sc.headTop = [sc.x[sh.head.child], sc.y[sh.head.child], sc.d[sh.head.child]];
        else if (sh.head.neck >= 0 && sc.ok[sh.head.neck]) {
          const hx = sc.x[sh.headBone], hy = sc.y[sh.headBone];
          sc.headTop = [hx + (hx - sc.x[sh.head.neck]) * 0.9, hy + (hy - sc.y[sh.head.neck]) * 0.9, sc.d[sh.headBone]];
        }
      }
      svg.style.opacity = playing && !drag.current ? '0.45' : '1';
      // Bones.
      const lineEls = svg.querySelectorAll<SVGLineElement>('line[data-b]');
      lineEls.forEach(l => {
        const a = Number(l.dataset.b), b = Number(l.dataset.p);
        const on = sc.ok[a] && sc.ok[b];
        l.style.display = on ? '' : 'none';
        if (!on) return;
        l.setAttribute('x1', String(sc.x[a])); l.setAttribute('y1', String(sc.y[a]));
        l.setAttribute('x2', String(sc.x[b])); l.setAttribute('y2', String(sc.y[b]));
      });
      const neckLine = svg.querySelector<SVGLineElement>('line[data-headtop]');
      if (neckLine) {
        const ht = sc.headTop;
        neckLine.style.display = ht ? '' : 'none';
        if (ht) { neckLine.setAttribute('x1', String(sc.x[sh.headBone])); neckLine.setAttribute('y1', String(sc.y[sh.headBone])); neckLine.setAttribute('x2', String(ht[0])); neckLine.setAttribute('y2', String(ht[1])); }
      }
      // Handles.
      svg.querySelectorAll<SVGGElement>('g[data-h]').forEach(g => {
        const id = g.dataset.h!, bone = Number(g.dataset.bone), kind = g.dataset.kind;
        const at = kind === 'head' ? sc.headTop : sc.ok[bone] ? [sc.x[bone], sc.y[bone]] : null;
        g.style.display = at ? '' : 'none';
        if (!at) return;
        g.setAttribute('transform', `translate(${at[0]} ${at[1]})`);
        const sel = id === selected;
        const mark = g.querySelector<SVGElement>('[data-mark]');
        if (mark) {
          mark.setAttribute('fill', sel ? ACCENT : mark.dataset.color!);
          mark.setAttribute('stroke', sel ? 'white' : 'rgba(0,0,0,0.65)');
        }
        const pin = g.querySelector<SVGElement>('[data-pin]');
        if (pin) pin.style.display = pinned.has(id) ? '' : 'none';
        const ring = g.querySelector<SVGElement>('[data-ring]');
        const ringColor = live.current.rings?.get(id);
        if (ring) { ring.style.display = ringColor ? '' : 'none'; if (ringColor) ring.setAttribute('stroke', ringColor); }
      });
      // The dashed line to a pointer the figure cannot reach.
      const band = svg.querySelector<SVGLineElement>('line[data-band]');
      const d = drag.current;
      if (band) {
        band.style.display = d?.band ? '' : 'none';
        if (d?.band) { band.setAttribute('x1', String(d.band[0])); band.setAttribute('y1', String(d.band[1])); band.setAttribute('x2', String(d.band[2])); band.setAttribute('y2', String(d.band[3])); }
      }
      live.current.onFrame?.(sc);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [rig]);

  // --- Pointer input: on the document, after the rotate rings' own (a press they took is defaultPrevented) ---
  useEffect(() => {
    const el = props.viewportRef.current;
    if (!el || !rig) return;
    const inViewport = (e: MouseEvent) => el.contains(e.target as globalThis.Node) && !(e.target as HTMLElement | null)?.closest?.('[data-cleo-overlay]');
    /** The handle under the pointer (viewport px), or null. */
    const pick = (e: MouseEvent): PuppetHandle | null => {
      const sh = shapeRef.current, sc = screen.current;
      if (!sh || !live.current.visible || !sc.ok.length) return null;
      const rect = viewRectOf(live.current.instance, el)!;
      const px = e.clientX - rect.left, py = e.clientY - rect.top;
      let best: { h: PuppetHandle; d: number; depth: number } | null = null;
      for (const h of sh.shownHandles) {
        const at = h.kind === 'head' ? sc.headTop : sc.ok[h.bone] ? [sc.x[h.bone], sc.y[h.bone], sc.d[h.bone]] : null;
        if (!at) continue;
        const dist = Math.hypot(at[0] - px, at[1] - py);
        if (dist > PICK_PX) continue;
        const sel = h.id === live.current.selected;
        const score = dist - (sel ? 3 : 0);
        if (!best || score < best.d - 2 || (Math.abs(score - best.d) <= 2 && at[2] < best.depth)) best = { h, d: score, depth: at[2] };
      }
      return best?.h ?? null;
    };
    const ray = (e: MouseEvent) => {
      const cam = live.current.instance?.scene?.activeCamera?.camera;
      if (!cam) return null;
      const rect = viewRectOf(live.current.instance, el)!;
      return Raycaster.screenToRay(e.clientX - rect.left, e.clientY - rect.top, rect.width, rect.height, cam);
    };
    const solve = (start: MotionPose, h: PuppetHandle, target: vec3, alt: boolean): MotionPose =>
      solvePuppet(rig, start, h, target, live.current.options, alt !== live.current.turn);
    const finish = (cancel: boolean) => {
      const d = drag.current;
      if (!d) return;
      if (d.raf) cancelAnimationFrame(d.raf);
      drag.current = null;
      el.style.cursor = '';
      if (!d.moved || !d.start) return;
      if (!cancel && d.pending) live.current.onCommit(d.pending);
      live.current.bus.emit('GIZMO_DRAG_END');
      live.current.onEnd({ cancelled: cancel, handle: d.handle, start: d.start, target: d.target });
    };

    const onDown = (e: MouseEvent) => {
      if (e.button !== 0 || e.defaultPrevented || !inViewport(e)) return;
      const h = pick(e);
      if (!h) return;
      e.preventDefault();
      const m = live.current.mapping;
      if (m) { m.onPick(h.bone); return; }
      drag.current = { handle: h, start: null, plane: null, down: { x: e.clientX, y: e.clientY }, moved: false, pending: null, raf: 0, target: vec3.create(), band: null };
      // Hold the camera still from the press on: the left button is the orbit's too.
      live.current.bus.emit('GIZMO_DRAG_START', { joint: h.id });
      el.style.cursor = 'grabbing';
    };
    const onMove = (e: MouseEvent) => {
      const d = drag.current;
      if (!d) {
        if (!inViewport(e) || e.buttons) { setHover(null); return; }
        const h = pick(e);
        const rect = viewRectOf(live.current.instance, el)!;
        setHover(h ? { label: h.label, x: e.clientX - rect.left, y: e.clientY - rect.top } : null);
        el.style.cursor = h ? (live.current.mapping ? 'crosshair' : 'grab') : '';
        return;
      }
      if (!d.moved) {
        if (Math.hypot(e.clientX - d.down.x, e.clientY - d.down.y) <= CLICK_PX) return;
        const start = live.current.onBegin();
        if (!start) { drag.current = null; live.current.bus.emit('GIZMO_DRAG_END'); return; }
        d.moved = true;
        d.start = start;
        live.current.setSelected(d.handle.id);
        setHover(null);
        // The plane the handle moves on: through it (as the pose has it), facing the camera.
        const s = live.current.stage.current, cam = live.current.instance?.scene?.activeCamera?.camera;
        const at = s ? s.worldOf(handlePoint(rig, modelPose(rig.bones, solvedPoseLocals(rig, start)), d.handle)) : vec3.create();
        const normal = vec3.sub(vec3.create(), cam ? (cam.position as vec3) : [0, 0, 1], at);
        vec3.normalize(normal, normal);
        d.plane = { point: at, normal };
      }
      const r = ray(e), s = live.current.stage.current;
      if (!r || !s || !d.plane || !d.start) return;
      const denom = vec3.dot(d.plane.normal, r.direction as vec3);
      if (Math.abs(denom) < 1e-6) return;
      const t = vec3.dot(vec3.sub(vec3.create(), d.plane.point, r.origin as vec3), d.plane.normal) / denom;
      const world = vec3.scaleAndAdd(vec3.create(), r.origin as vec3, r.direction as vec3, t);
      d.target = s.modelOf(world);
      const next = solve(d.start, d.handle, d.target, e.altKey);
      live.current.onPreview(next);
      // Out of reach: a dashed line from where the handle got to, to the pointer.
      const reached = s.worldOf(handlePoint(rig, modelPose(rig.bones, solvedPoseLocals(rig, next)), d.handle));
      const cam = live.current.instance?.scene?.activeCamera?.camera;
      d.band = null;
      if (cam) {
        const rect = viewRectOf(live.current.instance, el)!;
        const p = projectToScreen(mat4.multiply(TMP_VP, cam.projectionMatrix, cam.viewMatrix), reached, rect.width, rect.height);
        const px = e.clientX - rect.left, py = e.clientY - rect.top;
        if (p.inFront && Math.hypot(p.x - px, p.y - py) > 8) d.band = [p.x, p.y, px, py];
      }
      d.pending = next;
      if (!d.raf) d.raf = requestAnimationFrame(() => { d.raf = 0; if (d.pending && drag.current === d) live.current.onCommit(d.pending); });
    };
    const onUp = () => {
      const d = drag.current;
      if (!d) return;
      if (!d.moved) {
        // A click: select (a click on the selected handle keeps it).
        drag.current = null;
        el.style.cursor = '';
        live.current.bus.emit('GIZMO_DRAG_END');
        live.current.setSelected(d.handle.id);
        return;
      }
      finish(false);
    };
    const onDouble = (e: MouseEvent) => {
      if (!inViewport(e) || live.current.mapping) return;
      const h = pick(e);
      if (!h) return;
      e.preventDefault();
      live.current.onReset(h);
    };
    const onKey = (e: KeyboardEvent) => { if (drag.current?.moved && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(true); } };
    const onLeave = () => { if (!drag.current) { setHover(null); el.style.cursor = ''; } };

    document.addEventListener('mousedown', onDown);
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    document.addEventListener('dblclick', onDouble);
    document.addEventListener('keydown', onKey, true);
    el.addEventListener('mouseleave', onLeave);
    return () => {
      finish(true);
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.removeEventListener('dblclick', onDouble);
      document.removeEventListener('keydown', onKey, true);
      el.removeEventListener('mouseleave', onLeave);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rig, props.viewportRef]);

  if (!rig || !shape) return null;
  const sideOf = (bone: number): keyof typeof SIDE_COLOR => shape.side[bone];
  return (
    <>
      <div ref={rootRef} className='pointer-events-none absolute inset-0 z-10'>
      <svg ref={svgRef} className='pointer-events-none absolute inset-0 z-10 h-full w-full' style={{ display: 'none' }}>
        <g stroke='rgba(0,0,0,0.55)' strokeWidth={4} strokeLinecap='round'>
          {shape.lines.map(([a, b]) => <line key={`s${a}`} data-b={a} data-p={b} />)}
        </g>
        <g strokeWidth={2} strokeLinecap='round'>
          {shape.lines.map(([a, b]) => <line key={`l${a}`} data-b={a} data-p={b} stroke={SIDE_COLOR[sideOf(a)]} strokeOpacity={0.9} />)}
          {shape.head && <line data-headtop='1' stroke={SIDE_COLOR.C} strokeOpacity={0.9} />}
        </g>
        <line data-band='1' stroke='white' strokeWidth={1.5} strokeDasharray='4 4' strokeOpacity={0.85} style={{ display: 'none' }} />
        {shape.shownHandles.map(h => {
          const r = mapping ? 4.5 : radiusOf(h);
          const color = SIDE_COLOR[sideOf(h.bone)];
          return (
            <g key={h.id} data-h={h.id} data-bone={h.bone} data-kind={h.kind}>
              <circle data-ring='1' r={r + 4} fill='none' strokeWidth={2.5} style={{ display: 'none' }} />
              {h.kind === 'root' && !mapping
                ? <rect data-mark='1' data-color={color} x={-r} y={-r} width={r * 2} height={r * 2} rx={2} strokeWidth={1.5} />
                : <circle data-mark='1' data-color={color} r={r} strokeWidth={1.5} />}
              {(h.kind === 'tip') && (
                <g data-pin='1' style={{ display: 'none' }} transform={`translate(${r + 2} ${-r - 8})`}>
                  <path d='M3 0h6l-1 4 2 3H2l2-3z M6 7v5' fill='white' stroke='rgba(0,0,0,0.7)' strokeWidth={1} />
                </g>
              )}
            </g>
          );
        })}
      </svg>
      {hover && (
        <div className='pointer-events-none absolute z-20 rounded bg-surface/90 px-1.5 py-0.5 text-ui-xs text-fg shadow'
             style={{ left: hover.x + 14, top: hover.y - 10 }}>
          {hover.label}
        </div>
      )}
      </div>
      {mapping && (
        <div data-cleo-overlay className='absolute left-1/2 top-12 z-20 -translate-x-1/2 rounded bg-surface-raised/95 px-3 py-2 text-ui-sm text-fg shadow'>
          {mapping.prompt}
        </div>
      )}
    </>
  );
}

const TMP_VP = mat4.create();

function radiusOf(h: PuppetHandle): number {
  if (h.detail) return 3.5;
  switch (h.kind) {
    case 'root': return 7;
    case 'tip': case 'head': return 7;
    case 'spine': return 6;
    case 'mid': return 5.5;
    default: return 4.5;
  }
}

/** The head's end joint (its child furthest at rest), or the neck below it to project the top from. */
function headTip(rig: MotionRig, head: number): { child: number; neck: number } {
  let child = -1, far = 0;
  rig.bones.forEach((b, i) => {
    if (b.parent !== head || !b.joint) return;
    const d = vec3.distance(rig.restModel.pos[i], rig.restModel.pos[head]);
    if (d > far) { far = d; child = i; }
  });
  if (far < rig.height * 0.03) child = -1;
  let neck = rig.bones[head].parent;
  while (neck >= 0 && !rig.bones[neck].joint) neck = rig.bones[neck].parent;
  return { child, neck };
}

function markSubtree(rig: MotionRig, root: number, out: Set<number>): void {
  out.add(root);
  rig.bones.forEach((b, i) => { if (b.parent === root) markSubtree(rig, i, out); });
}

/** The limbs pinned in a pose, as the handle ids of their hands and feet. */
export function pinnedHandles(rig: MotionRig | null, handles: PuppetHandle[], pose: MotionPose | null): Set<string> {
  const out = new Set<string>();
  if (!rig || !pose?.ik) return out;
  for (const h of handles) if (h.kind === 'tip' && h.limb && pose.ik[h.limb as Limb]) out.add(h.id);
  return out;
}
