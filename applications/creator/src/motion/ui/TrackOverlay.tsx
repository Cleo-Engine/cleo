import { useEffect, useRef, useState } from 'react';
import { videoToView, viewToVideo, type Rect } from '../reference/gate';
import type { ReferencePlayer, ShownFrame } from '../reference/referencePlayer';
import { frameIndexAt } from '../reference/referenceDoc';
import { partColor, trackPointAt, type TrackPart, type TracksState } from '../reference/tracks';
import type { Extremity } from '../reference/cv/silhouette';

// The links on the video: each track's point on the frame shown (its joint's colour, hollow on a frame set by
// hand), with a short trail of where it was and will be, and suggestions from the silhouette. Drag a point to
// put it right on this frame (a new seed); click one to pick its joint; Alt-click one to take back what was set
// on this frame; while placing, click the frame to put the point there.
//
// Over the 3D view (the Video tab's Show the tracks) and in Map mode's video pane alike: the gate says where
// the frame is drawn. Marked `data-cleo-overlay` so posing and orbiting ignore its handles.

export interface TrackOverlayProps {
  gate: Rect;
  videoW: number;
  videoH: number;
  player: ReferencePlayer | null;
  /** Every frame's video time (the seeds' frame numbers index these). */
  timestamps: Float64Array;
  state: TracksState;
  /** A click on the frame places a point (a joint waiting for its place). */
  placing: boolean;
  /** What the click places, said on the frame's tooltip. */
  placingLabel?: string;
  suggestions: Extremity[];
  onPlace: (frame: number, x: number, y: number) => void;
  /** A point dragged on a frame: `done` once the drag ends. */
  onSeed: (trackId: string, frame: number, x: number, y: number, done: boolean) => void;
  /** A point clicked (not dragged): its joint is picked. */
  onPick?: (trackId: string) => void;
  /** Alt-click on a point set by hand on this frame: the setting goes. */
  onUnseed?: (trackId: string, frame: number) => void;
  /** The frame on screen changed (for the panel's readouts). */
  onFrame?: (frame: number) => void;
  /** The picture is drawn mirrored (the Stage's Mirror): the points are too. */
  flip?: boolean;
  /** A link's joint by name. */
  labelOf: (part: TrackPart | undefined) => string;
  /** The track of the joint picked: drawn bold, its name always shown. */
  selected?: string | null;
  /** Names on every point (else only on the picked one and the one under the pointer). */
  allLabels?: boolean;
}

const TRAIL = 12;
const CLICK_PX = 3;

export function TrackOverlay(props: TrackOverlayProps) {
  const { gate, videoW, videoH, player, timestamps, state, placing, placingLabel, suggestions, onPlace, onFrame, flip, labelOf, selected, allLabels } = props;
  const root = useRef<SVGSVGElement>(null);
  const live = useRef(props);
  live.current = props;
  const [frame, setFrame] = useState(-1);
  const [hover, setHover] = useState<string | null>(null);
  useEffect(() => {
    if (!player) return;
    const at = (f: ShownFrame | null) => setFrame(f ? frameIndexAt(timestamps, f.timestamp) : -1);
    at(player.current);
    return player.subscribe(at);
  }, [player, timestamps]);
  const reportFrame = useRef(onFrame);
  reportFrame.current = onFrame;
  useEffect(() => { reportFrame.current?.(frame); }, [frame]);

  const toView = (x: number, y: number) => videoToView([(flip ? 1 - x : x) * videoW, y * videoH], gate, videoW, videoH);
  const toUnit = (clientX: number, clientY: number): [number, number] => {
    const r = root.current!.getBoundingClientRect();
    const v = viewToVideo([clientX - r.left, clientY - r.top], live.current.gate, videoW, videoH);
    const x = Math.min(1, Math.max(0, v[0] / videoW));
    return [live.current.flip ? 1 - x : x, Math.min(1, Math.max(0, v[1] / videoH))];
  };
  const pointAt = (id: string, i: number): [number, number] | null => {
    const t = state.tracks.find(x => x.id === id);
    if (!t || i < 0 || i >= timestamps.length) return null;
    return trackPointAt(state, t, i, timestamps[i]);
  };

  /** A press on a point: a click picks its joint, a drag sets it on this frame (once a frame while dragging). */
  const press = (e: React.PointerEvent, id: string) => {
    if (e.button !== 0) return;
    e.stopPropagation(); e.preventDefault();
    const f = frame;
    if (e.altKey) { if (live.current.state.tracks.find(t => t.id === id)?.seeds.some(s => s.frame === f)) live.current.onUnseed?.(id, f); return; }
    const down = { x: e.clientX, y: e.clientY };
    let moved = false, raf = 0, last: [number, number] | null = null;
    const flush = (done: boolean) => { raf = 0; if (last) live.current.onSeed(id, f, last[0], last[1], done); };
    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - down.x, ev.clientY - down.y) <= CLICK_PX) return;
      moved = true;
      last = toUnit(ev.clientX, ev.clientY);
      if (!raf) raf = requestAnimationFrame(() => flush(false));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (raf) cancelAnimationFrame(raf);
      if (moved) flush(true); else live.current.onPick?.(id);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <svg ref={root} data-cleo-overlay className='pointer-events-none absolute inset-0 h-full w-full overflow-visible'>
      {placing && frame >= 0 && (
        <rect x={gate.x} y={gate.y} width={gate.w} height={gate.h} fill='transparent' className='cursor-crosshair' style={{ pointerEvents: 'all' }}
              onPointerDown={e => { if (e.button !== 0) return; e.stopPropagation(); e.preventDefault(); const [x, y] = toUnit(e.clientX, e.clientY); onPlace(frame, x, y); }}>
          <title>{placingLabel ?? 'Click the point to track on this frame'}</title>
        </rect>
      )}
      {state.tracks.map(t => {
        const color = partColor(t.part);
        const picked = t.id === selected;
        // The trail, broken where the point was lost.
        let d = '', pen = false;
        for (let i = Math.max(0, frame - TRAIL); i <= frame + TRAIL; i++) {
          const p = pointAt(t.id, i);
          if (!p) { pen = false; continue; }
          const [vx, vy] = toView(p[0], p[1]);
          d += `${pen ? 'L' : 'M'}${vx.toFixed(1)} ${vy.toFixed(1)}`;
          pen = true;
        }
        const now = pointAt(t.id, frame);
        const isSeed = t.seeds.some(s => s.frame === frame);
        const [cx, cy] = now ? toView(now[0], now[1]) : [0, 0];
        const label = labelOf(t.part);
        const named = allLabels || picked || hover === t.id;
        return (
          <g key={t.id}>
            {d && <path d={d} fill='none' stroke={color} strokeOpacity={picked ? 0.8 : 0.5} strokeWidth={picked ? 2 : 1.5} />}
            {now && (<>
              <circle cx={cx} cy={cy} r={picked ? 8 : 6.5} fill={isSeed ? 'transparent' : color} fillOpacity={0.35} stroke={color} strokeWidth={picked ? 3 : 2}
                      className='cursor-move' style={{ pointerEvents: 'all' }} onPointerDown={e => press(e, t.id)}
                      onPointerEnter={() => setHover(t.id)} onPointerLeave={() => setHover(h => (h === t.id ? null : h))}>
                <title>{`${label}: drag to put it right on this frame${isSeed ? ' · Alt-click takes back what was set here' : ''}`}</title>
              </circle>
              {picked && <circle cx={cx} cy={cy} r={12} fill='none' stroke='white' strokeOpacity={0.8} strokeWidth={1} />}
              {named && <text x={cx + 10} y={cy - 8} fill={color} style={{ fontSize: 10, paintOrder: 'stroke', stroke: 'black', strokeWidth: 3 }}>{label}</text>}
            </>)}
          </g>
        );
      })}
      {suggestions.map((s, i) => {
        const [x, y] = toView(s.x, s.y);
        return (
          <g key={`s${i}`} style={{ pointerEvents: 'all' }} className='cursor-pointer'
             onPointerDown={e => { if (e.button !== 0) return; e.stopPropagation(); e.preventDefault(); if (frame >= 0) onPlace(frame, s.x, s.y); }}>
            <circle cx={x} cy={y} r={6} fill='none' stroke='#ffe066' strokeWidth={2} strokeDasharray='3 2' />
            <title>A furthest point of the subject’s outline: click to track it</title>
          </g>
        );
      })}
    </svg>
  );
}
