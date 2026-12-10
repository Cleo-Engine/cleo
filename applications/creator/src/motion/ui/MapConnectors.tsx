import { useEffect, useRef, type MutableRefObject, type RefObject } from 'react';
import { frameIndexAt } from '../reference/referenceDoc';
import type { ReferencePlayer } from '../reference/referencePlayer';
import { trackPointAt, type TrackDoc, type TracksState } from '../reference/tracks';
import type { PuppetHandle } from '../puppet';
import { handleOnScreen, type PuppetScreen } from './PuppetLayer';
import type { PaneFrame } from './VideoMapPane';

// Map mode's lines: from each linked joint on the figure, across the divider, to where the joint is on the
// video frame. Faint, but for the joint picked (and the one under the pointer on either side): a dozen bright
// lines would be all one saw. Drawn when the figure's handles are (PuppetLayer's `onFrame`), straight into
// the SVG, so a line never lags its handle.

export interface MapLine { track: TrackDoc; handle: PuppetHandle; color: string; }

export interface MapConnectorsProps {
  /** Filled with the drawing function, for PuppetLayer's `onFrame`. */
  drawRef: MutableRefObject<((sc: PuppetScreen) => void) | null>;
  lines: MapLine[];
  state: TracksState;
  player: ReferencePlayer | null;
  timestamps: Float64Array | null;
  video: { width: number; height: number } | null;
  /** The figure's view (the 3D viewport). */
  leftRef: RefObject<HTMLElement>;
  /** Where the video's frame is in its pane. */
  frame: MutableRefObject<PaneFrame | null>;
  selected: string | null;
}

export function MapConnectors(props: MapConnectorsProps) {
  const svg = useRef<SVGSVGElement>(null);
  const live = useRef(props);
  live.current = props;
  useEffect(() => {
    const draw = (sc: PuppetScreen) => {
      const el = svg.current;
      const { lines, state, player, timestamps, video, leftRef, frame, selected } = live.current;
      const left = leftRef.current, pane = frame.current;
      if (!el) return;
      const ts = player?.current?.timestamp;
      const visible = !!(left && pane && video && timestamps && ts !== undefined);
      el.style.display = visible ? '' : 'none';
      if (!visible) return;
      const over = el.getBoundingClientRect(), lr = left!.getBoundingClientRect(), pr = pane!.el.getBoundingClientRect();
      const i = frameIndexAt(timestamps!, ts!);
      el.querySelectorAll<SVGLineElement>('line[data-t]').forEach(line => {
        const l = lines.find(x => x.track.id === line.dataset.t);
        const from = l ? handleOnScreen(sc, l.handle) : null;
        const to = l && i >= 0 ? trackPointAt(state, l.track, i, timestamps![i]) : null;
        if (!from || !to) { line.style.display = 'none'; return; }
        line.style.display = '';
        line.setAttribute('x1', String(lr.left - over.left + from[0]));
        line.setAttribute('y1', String(lr.top - over.top + from[1]));
        line.setAttribute('x2', String(pr.left - over.left + pane!.gate.x + to[0] * pane!.gate.w));
        line.setAttribute('y2', String(pr.top - over.top + pane!.gate.y + to[1] * pane!.gate.h));
        const bright = l!.handle.id === selected;
        line.setAttribute('stroke-opacity', bright ? '0.95' : '0.28');
        line.setAttribute('stroke-width', bright ? '2' : '1.25');
      });
    };
    props.drawRef.current = draw;
    return () => { if (props.drawRef.current === draw) props.drawRef.current = null; };
  }, [props.drawRef]);

  return (
    <svg ref={svg} className='pointer-events-none absolute inset-0 z-[15] h-full w-full overflow-visible' style={{ display: 'none' }}>
      {props.lines.map(l => <line key={l.track.id} data-t={l.track.id} stroke={l.color} strokeLinecap='round' style={{ display: 'none' }} />)}
    </svg>
  );
}
