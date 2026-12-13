import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { ACTIVE_TINT, ACTIVE_TINT_HOVER, FitWidthIcon } from '@cleo/app-kit/ui';
import type { ReferencePlayer, ShownFrame } from '../reference/referencePlayer';
import { WHOLE_FRAME, viewGate, zoomViewAbout, type FrameView, type Rect } from '../reference/gate';
import type { TrackPart, TracksState } from '../reference/tracks';
import type { Extremity } from '../reference/cv/silhouette';
import { TrackOverlay } from './TrackOverlay';

// Map mode's video: the frame under the playhead, whole and opaque, beside the figure -- the side to click
// where each joint is. The wheel zooms about the pointer, a right or middle drag moves the frame about, and
// the toolbar's last button shows the whole frame again. The links are drawn over it (TrackOverlay), each in
// its joint's colour; the figure's handles wear the same colours across the divider.
//
// The frame is never mirrored here (Mirror is for drawing it over the figure): what is clicked is where the
// camera saw it. While the frame is zoomed the clip is decoded sharper, as wide as the view shows it.

/** Where the frame is drawn in the pane, for the lines across to the figure. */
export interface PaneFrame { el: HTMLElement; gate: Rect; }

export interface VideoMapPaneProps {
  player: ReferencePlayer | null;
  video: { width: number; height: number } | null;
  timestamps: Float64Array | null;
  state: TracksState;
  suggestions: Extremity[];
  /** The decode width to go back to when the pane closes (the Stage's). */
  proxyWidth: number;
  labelOf: (part: TrackPart | undefined) => string;
  /** The picked joint's track, if it has one. */
  selectedTrack: string | null;
  /** The picked joint waiting for its place on the frame, by name, or null (nothing picked). */
  placing: string | null;
  onPlace: (frame: number, x: number, y: number) => void;
  onSeed: (trackId: string, frame: number, x: number, y: number, done: boolean) => void;
  onUnseed: (trackId: string, frame: number) => void;
  onPick: (trackId: string) => void;
  /** The pane's buttons (top). */
  toolbar: ReactNode;
  /** What to do next (bottom). */
  prompt: ReactNode;
  /** Filled every render: where the frame is, for the lines across. */
  frameOut?: MutableRefObject<PaneFrame | null>;
}

export function VideoMapPane(props: VideoMapPaneProps) {
  const { player, video, timestamps, state, suggestions, proxyWidth, labelOf, selectedTrack, placing, toolbar, prompt, frameOut } = props;
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<FrameView>(WHOLE_FRAME);
  const viewRef = useRef(view);
  viewRef.current = view;
  const [hasFrame, setHasFrame] = useState(false);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  // Each frame the player shows, drawn at once (the decoder reuses its canvases); zooming only moves the canvas.
  useEffect(() => {
    if (!player) { setHasFrame(false); return; }
    const draw = (f: ShownFrame | null) => {
      const c = canvas.current;
      setHasFrame(!!f);
      if (!c || !f) return;
      if (c.width !== f.width || c.height !== f.height) { c.width = f.width; c.height = f.height; }
      c.getContext('2d')?.drawImage(f.canvas as CanvasImageSource, 0, 0);
    };
    draw(player.current);
    return player.subscribe(draw);
  }, [player]);

  // Decoded as sharp as the pane shows it (never wider than the clip), a moment after the zoom settles; the
  // Stage's width again once the pane closes.
  useEffect(() => {
    if (!player || !video || size.w < 1) return;
    const want = Math.min(video.width, Math.round(size.w * (window.devicePixelRatio || 1) * view.zoom));
    const id = window.setTimeout(() => player.setProxyWidth(Math.max(proxyWidth || 0, want)), 250);
    return () => window.clearTimeout(id);
  }, [player, video, size.w, view.zoom, proxyWidth]);
  useEffect(() => () => { player?.setProxyWidth(proxyWidth || Infinity); }, [player, proxyWidth]);

  // The wheel zooms (not passive: the page must not zoom or scroll); a right or middle drag moves the frame.
  useEffect(() => {
    const el = root.current;
    if (!el || !video) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      setView(v => zoomViewAbout(v, el.clientWidth, el.clientHeight, video.width, video.height, [e.clientX - r.left, e.clientY - r.top], Math.exp(-e.deltaY * 0.0015)));
    };
    const onMenu = (e: MouseEvent) => e.preventDefault();
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('contextmenu', onMenu);
    return () => { el.removeEventListener('wheel', onWheel); el.removeEventListener('contextmenu', onMenu); };
  }, [video]);
  const pan = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 1 && e.button !== 2) return;
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    let last = { x: e.clientX, y: e.clientY };
    const move = (ev: PointerEvent) => {
      const d = { x: ev.clientX - last.x, y: ev.clientY - last.y };
      last = { x: ev.clientX, y: ev.clientY };
      setView(v => (v.zoom <= 1 ? v : { ...v, dx: v.dx + d.x, dy: v.dy + d.y }));
    };
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  const gate = video && size.w > 0 ? viewGate(size.w, size.h, video.width, video.height, view) : null;
  if (frameOut) frameOut.current = gate && root.current ? { el: root.current, gate } : null;

  return (
    <div ref={root} data-cleo-overlay className='absolute inset-0 select-none overflow-hidden bg-black' onPointerDown={pan}>
      <canvas ref={canvas} className='absolute'
              style={gate ? { left: gate.x, top: gate.y, width: gate.w, height: gate.h, opacity: hasFrame ? 1 : 0 } : { display: 'none' }} />
      {gate && video && timestamps && (
        <TrackOverlay gate={gate} videoW={video.width} videoH={video.height} player={player} timestamps={timestamps} state={state}
                      placing={!!placing} placingLabel={placing ? `Click where the ${placing} is on this frame` : undefined}
                      suggestions={suggestions} onPlace={props.onPlace} onSeed={props.onSeed} onUnseed={props.onUnseed} onPick={props.onPick}
                      labelOf={labelOf} selected={selectedTrack} />
      )}
      {!hasFrame && (
        <div className='pointer-events-none absolute inset-0 flex items-center justify-center text-ui-sm text-dim'>
          {player ? 'No frame here: the playhead is outside the video' : 'Opening the video…'}
        </div>
      )}
      <div className='absolute right-2 top-2 z-20 flex items-center gap-1' onPointerDown={e => e.stopPropagation()}>
        {toolbar}
        <button type='button' title='Show the whole frame' aria-label='Show the whole frame' disabled={view.zoom <= 1}
                className='flex h-[22px] w-[24px] items-center justify-center rounded bg-surface-raised/85 text-muted hover:text-fg disabled:opacity-40'
                onClick={() => setView(WHOLE_FRAME)}>
          <span className='block h-3.5 w-3.5'><FitWidthIcon /></span>
        </button>
      </div>
      {view.zoom > 1 && (
        <div className='pointer-events-none absolute left-2 top-2 rounded bg-surface/80 px-1.5 py-0.5 text-ui-xs text-muted tabular-nums'>
          {Math.round(view.zoom * 100)}%
        </div>
      )}
      {prompt && (
        <div className='pointer-events-none absolute bottom-3 left-1/2 z-20 max-w-[calc(100%-24px)] -translate-x-1/2 rounded bg-surface-raised/90 px-2.5 py-1 text-center text-ui-sm text-fg shadow'>
          {prompt}
        </div>
      )}
    </div>
  );
}

/** A button of the pane's toolbar: an icon, its tooltip saying what it does. */
export function PaneButton({ title, onClick, active, disabled, children }: {
  title: string; onClick: () => void; active?: boolean; disabled?: boolean; children: ReactNode;
}) {
  return (
    <button type='button' title={title} aria-label={title.split(':')[0]} disabled={disabled} onClick={onClick}
            className={`flex h-[22px] min-w-[24px] items-center justify-center gap-1 rounded px-1 text-ui-xs disabled:opacity-40 ${
              active ? `${ACTIVE_TINT} ${ACTIVE_TINT_HOVER}` : 'bg-surface-raised/85 text-muted hover:text-fg'}`}>
      {children}
    </button>
  );
}
