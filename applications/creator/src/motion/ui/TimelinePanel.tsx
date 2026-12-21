import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button, CloseIcon, Collapsable, NumberInput, Select, Toggle } from '@cleo/app-kit/ui';
import {
  TransportBar, clampZoom, fitZoom, formatTick, isAdditive, pressSelection, rulerTicks, startPointerDrag, timeToX, useTimelineNavigation,
  xToTime, zoomStep,
} from '@cleo/app-kit/timeline';
import { promptDialog } from '@cleo/app-kit/feedback/dialogStore';
import {
  BUILTIN_PRESETS, cloneCurve, evalBlend, presetOf, storeSavedPresets, toKeys, type BlendCurve, type BlendPreset,
} from '../blendCurve';
import { motionDuration, newId, type MotionDoc, type MotionKey, type PartBlend } from '../motionDoc';
import { resolvePartBlend } from '../parts';
import { removeKey as dropKey } from '../playheadEdit';
import { BlendCurveEditor, blendPath } from './BlendCurveEditor';
import { POSE_DRAG_TYPE, useMotion } from './motionContext';
import { PartBlendFields } from './PartsPanel';
import { VIDEO_LANE_H, VideoLane } from './VideoLane';
import { ANALYSIS_LANE_H, AnalysisLane } from './AnalysisLane';
import { footContacts, isFootPart, isStale, isTurnPart, partColor, trackTurns } from '../reference/tracks';
import { snapToGrid, timelineTimeOf, videoFrameAt } from '../reference/referenceDoc';
import { rateLabel } from '../reference/videoDoc';

// The Motion Creator's timeline, docked under the viewport: the motion's keys -- the frames posed -- on a
// time ruler, under the reference video when there is one. The playhead is the frame the figure shows and
// a drag in the viewport poses: on a key it edits that key, between keys it makes one.
//
//   transport  to the start, a frame back, play, a frame forward, to the end, loop, speed, the timecode
//              (and the reference video's own frame number): reference/transport.ts is the clock
//   video      the reference clip (VideoLane.tsx), when the motion has one: slide it, trim it
//   keys       a posed frame. Click one to go to it, drag to retime, Delete to remove; Ctrl + click picks
//              several, which then drag and delete together; double-click the track to key the in-between
//              there; drop a library pose on it to put that pose there.
//   the view   the wheel zooms about the pointer; a right-drag, a sideways wheel or Shift + wheel pans.
//   Easing     (an Advanced switch) the BLEND into each key -- the curve followed from the pose before, drawn
//              across the gap (a step is a hold, a bump over the top line an overshoot, a wobble a spring)
//              -- and one lane per body part (parts.ts); click one to shape it on the right.

const GUTTER = 14;
const LABEL_W = 76;
const RULER_H = 22, TRACK_H = 34, LANE_H = 76, PART_H = 18;
const ZOOM_KEY = 'cleo_creator_motion_zoom';
const EASING_KEY = 'cleo_creator_motion_easing';
// The blend lane's band: the previous pose at the bottom line, the arriving one at the top line, room above
// and below for overshoot and anticipation.
const laneY = (v: number) => LANE_H - 22 - v * (LANE_H - 44);
/** A part lane's band, the same way, smaller. */
const partY = (v: number) => PART_H - 4 - v * (PART_H - 8);

const poseColor = (i: number) => `hsl(${(i * 67 + 200) % 360} 55% 58%)`;
const allPresets = (saved: BlendPreset[]) => [...BUILTIN_PRESETS, ...saved];
const editable = (t: EventTarget) => /^(INPUT|TEXTAREA|SELECT)$/.test((t as HTMLElement).tagName);

export function TimelinePanel() {
  const {
    doc, setDoc, view, setView, keyId, setKeyId, partId, setPartId, applyLibraryPose,
    playing, togglePlay, scrub, stageTime, clip, savedPresets, transport, transportState, stepFrames, toStart, toEnd, grid,
    timelineEnd, reference, setReference, keyFromFrame, analysisView, linkLabel, face,
  } = useMotion();
  const [easing, setEasingState] = useState(() => localStorage.getItem(EASING_KEY) === '1');
  const setEasing = (on: boolean) => { setEasingState(on); try { localStorage.setItem(EASING_KEY, on ? '1' : '0'); } catch { /* quota */ } };
  const scrollRef = useRef<HTMLDivElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const dotRef = useRef<SVGCircleElement>(null);
  const docRef = useRef(doc);
  docRef.current = doc;
  const [pxPerSec, setPxPerSec] = useState(() => Number(localStorage.getItem(ZOOM_KEY)) || 180);
  useEffect(() => { try { localStorage.setItem(ZOOM_KEY, String(pxPerSec)); } catch { /* quota */ } }, [pxPerSec]);

  const keys = doc.keys;
  const parts = doc.parts;
  const duration = motionDuration(doc);
  const clipEnd = Math.max(duration, clip?.samplers[0]?.input.at(-1) ?? 0, 0.5);
  const end = Math.max(clipEnd, timelineEnd);
  const fps = doc.fps;
  /** Keys snap to the grid: the reference's frames when it has them (and snapping to them is on), else the bake rate. */
  const snap = (t: number) => snapToGrid(t, grid);
  const ref = doc.reference;
  const videoLane = !!ref && !!reference.video;
  // Tracked feet's contacts and hands' turns, on the timeline.
  const trackMarks = useMemo(() => {
    const res = reference.tracks.result, r = doc.reference;
    if (!res || !r) return null;
    const fpsV = reference.video?.fps ?? 30;
    const at = (i: number) => timelineTimeOf(r, res.times[i]);
    const contacts: { t0: number; t1: number; color: string; label: string }[] = [];
    const turnMarks: { t: number; color: string; label: string }[] = [];
    for (const t of reference.tracks.tracks) {
      const pts = res.points[t.id];
      if (!pts || isStale(reference.tracks, t)) continue;
      const color = partColor(t.part), label = linkLabel(t.part);
      // A foot's (or its toes') still stretches; a hand's or the head's reversals. Other links mark nothing here.
      if (isFootPart(t.part)) for (const [a, b] of footContacts(pts, fpsV)) contacts.push({ t0: at(a), t1: at(b), color, label });
      else if (isTurnPart(t.part)) for (const i of trackTurns(pts, fpsV)) turnMarks.push({ t: at(i), color, label });
    }
    return { contacts, turns: turnMarks, times: Float64Array.from(res.times) };
  }, [reference.tracks, reference.video, doc.reference, linkLabel]);
  const analysisLane = videoLane && ((!!analysisView && !!reference.analysis) || !!trackMarks);
  // The face's own video (the Face tab), slid and trimmed apart from the body's.
  const fref = doc.faceReference;
  const faceLane = !!fref && !!face.reference.video;
  const faceTop = RULER_H + (videoLane ? VIDEO_LANE_H : 0) + (analysisLane ? ANALYSIS_LANE_H : 0);
  const top = faceTop + (faceLane ? VIDEO_LANE_H : 0);
  const x = (t: number) => timeToX(t, pxPerSec, GUTTER);
  const tAt = (clientX: number) => {
    const el = scrollRef.current!;
    return xToTime(clientX, el.getBoundingClientRect().left, el.scrollLeft, pxPerSec, GUTTER);
  };
  const width = x(end) + 120;
  const height = top + TRACK_H + (easing ? LANE_H + parts.length * PART_H : 0);
  const sel = keys.find(k => k.id === keyId) ?? null;
  // The keys picked: the one posed (`keyId`), and with Ctrl + click others with it. A key picked anywhere else (posing
  // one, the viewport) is picked alone.
  const [picked, setPicked] = useState<string[]>([]);
  const chosen = keyId && keys.some(k => k.id === keyId)
    ? (picked.includes(keyId) ? picked.filter(id => keys.some(k => k.id === id)) : [keyId]) : [];

  const fit = () => {
    const w = scrollRef.current?.clientWidth ?? 600;
    setPxPerSec(fitZoom(w, end, GUTTER, 40));
  };
  // The first time the panel opens on a motion that does not fit, fit it.
  useLayoutEffect(() => { if (x(end) > (scrollRef.current?.clientWidth ?? Infinity)) fit(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // The wheel zooms about the pointer (the time under it stays under it, once the lanes are laid out at the new zoom), a
  // right-drag pans. Several wheel events can come before the render: the time under the pointer is the first one's.
  const zoomRef = useRef(pxPerSec);
  zoomRef.current = pxPerSec;
  const zoomAnchor = useRef<{ t: number; x: number } | null>(null);
  useTimelineNavigation(scrollRef, {
    zoom: (deltaY, clientX) => {
      const el = scrollRef.current;
      if (!el) return;
      const left = el.getBoundingClientRect().left;
      const next = zoomStep(zoomRef.current, deltaY);
      if (next === zoomRef.current) return;
      zoomAnchor.current = { t: zoomAnchor.current?.t ?? xToTime(clientX, left, el.scrollLeft, zoomRef.current, GUTTER), x: clientX - left };
      zoomRef.current = next;
      setPxPerSec(next);
    },
    pan: dx => { if (scrollRef.current) scrollRef.current.scrollLeft += dx; },
  });
  useLayoutEffect(() => {
    const el = scrollRef.current, a = zoomAnchor.current;
    zoomAnchor.current = null;
    if (el && a) el.scrollLeft = Math.max(0, timeToX(a.t, pxPerSec, GUTTER) - a.x);
  }, [pxPerSec]);

  // The playhead (and its dot on the blend lane) follow the stage every frame, without re-rendering.
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const t = view === 'clip' ? null : stageTime();
      const ph = playheadRef.current, dot = dotRef.current;
      if (ph) { ph.style.display = t === null ? 'none' : ''; if (t !== null) ph.style.left = `${x(t)}px`; }
      if (dot) {
        const ks = docRef.current.keys;
        const k = t === null ? -1 : ks.findIndex((key, i) => i > 0 && t <= key.time && t >= ks[i - 1].time);
        if (k > 0 && t !== null) {
          const span = ks[k].time - ks[k - 1].time;
          dot.style.display = '';
          dot.setAttribute('cx', String(x(t)));
          dot.setAttribute('cy', String(laneY(evalBlend(ks[k].blend, span > 1e-9 ? (t - ks[k - 1].time) / span : 1))));
        } else dot.style.display = 'none';
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }); // every render: it reads the latest zoom and selection

  // --- Editing keys ---
  const setKeys = (next: MotionKey[], label: string, key?: string) => setDoc({ ...docRef.current, keys: next }, label, key);
  const patchKey = (id: string, patch: Partial<MotionKey>, label = 'Key', key = `key:${id}`) =>
    setKeys(docRef.current.keys.map(k => (k.id === id ? { ...k, ...patch } : k)), label, key);
  /** A key picked: the playhead (with the reference's frame) on it, so the figure shows -- and poses -- that key. */
  const select = (k: MotionKey) => { setKeyId(k.id); setView('motion'); transport.pause(); transport.seek(k.time); };
  /** The playhead to `t` (snapped), paused there. */
  const goTo = (t: number) => { setView('motion'); transport.pause(); transport.seek(snap(Math.max(0, t))); };
  /** Delete the keys (never the last one left), as one step. */
  const removeKeys = (ids: readonly string[]) => {
    let next = docRef.current;
    for (const id of ids) next = dropKey(next, id);
    if (next === docRef.current) return;
    setDoc(next, ids.length > 1 ? 'Delete keys' : 'Delete key');
    if (keyId && ids.includes(keyId)) setKeyId(null);
    setPicked([]);
  };
  const removeKey = (id: string) => removeKeys([id]);
  /**
   * A press on a key: it alone, or with Ctrl the picked keys with it added (or taken out); a press on a picked one keeps
   * them all. A drag then retimes them all by the same time; a click (no drag) on one of several picks it alone.
   */
  const dragChip = (e: React.PointerEvent, k: MotionKey, index: number) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const additive = isAdditive(e);
    const ids = pressSelection(chosen, k.id, additive);
    setPicked(ids);
    // Ctrl took it out: the last picked is the one posed, and nothing drags.
    if (!ids.includes(k.id)) { setKeyId(ids[ids.length - 1] ?? null); return; }
    select(k);
    // The first key starts the motion: it stays at 0, and does not drag the others (a press on it is a click).
    if (index === 0) { if (!additive) setPicked([k.id]); return; }
    const first = docRef.current.keys[0]?.id;
    const from = new Map(docRef.current.keys.map(x => [x.id, x.time]));
    const moving = ids.filter(id => id !== first && from.has(id));
    const t0 = k.time;
    startPointerDrag(e, {
      onMove: dx => {
        if (moving.length < 2) {
          const time = Math.max(1 / fps, snap(t0 + dx / pxPerSec));
          patchKey(k.id, { time }, 'Retime key', `retime:${k.id}`);
          transport.seek(time);
          return;
        }
        // The pressed key snaps; the others keep their distance from it, none before the first frame.
        const dt = Math.max(snap(t0 + dx / pxPerSec) - t0, 1 / fps - Math.min(...moving.map(id => from.get(id)!)));
        setKeys(docRef.current.keys.map(x => (moving.includes(x.id) ? { ...x, time: from.get(x.id)! + dt } : x)), 'Retime keys', `retime:${moving.join(',')}`);
        transport.seek(t0 + dt);
      },
      onEnd: (moved, ev) => { if (!moved && !isAdditive(ev) && ids.length > 1) setPicked([k.id]); },
    });
  };
  const scrubFrom = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const go = (clientX: number) => scrub(Math.min(end, snap(tAt(clientX))));
    go(e.clientX);
    const move = (ev: PointerEvent) => go(ev.clientX);
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (editable(e.target)) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && chosen.length) { e.preventDefault(); removeKeys(chosen); }
  };

  // --- The ruler's ticks ---
  const ticks = rulerTicks(0, end, pxPerSec);

  const poseIndex = (id: string) => doc.poses.findIndex(p => p.id === id);
  const poseName = (id: string) => doc.poses.find(p => p.id === id)?.name ?? '?';
  const presetName = (k: MotionKey) => presetOf(k.blend, allPresets(savedPresets))?.name ?? 'Custom';
  const selPart = parts.find(p => p.id === partId) ?? null;

  const label = (text: string, h: number, color?: string, onClick?: () => void, selected?: boolean) => (
    <div className={`flex items-center gap-1 truncate border-b border-border/40 px-1.5 text-ui-xs ${selected ? 'text-fg' : 'text-dim'} ${onClick ? 'cursor-pointer hover:text-fg' : ''}`}
         style={{ height: h }} onClick={onClick} title={text}>
      {color && <span className='inline-block h-2 w-2 shrink-0 rounded-full' style={{ background: color }} />}
      <span className='truncate'>{text}</span>
    </div>
  );

  return (
    <div className='flex h-full min-h-0 flex-col outline-none' tabIndex={0} onKeyDown={onKeyDown}>
      <div className='flex shrink-0 items-center gap-2 border-b border-border px-2 py-1'>
        <TransportBar
          playing={playing} onToggle={togglePlay} onToStart={toStart} onToEnd={toEnd} onStep={stepFrames}
          loop={transportState.loop} onLoop={v => transport.setLoop(v)}
          rate={transportState.rate} onRate={r => transport.setRate(r)}
          clock={stageTime} duration={end} fps={'fps' in grid ? grid.fps : (reference.video ? reference.video.fps * (ref?.speed ?? 1) : fps)}
          extra={ref && reference.timestamps ? t => { const n = videoFrameAt(ref, reference.timestamps!, t); return n === null ? 'video –' : `video ${n + 1}`; } : undefined}
          extraTitle='The reference video’s own frame number at the playhead'
          keys={{ toggle: 'Space', toStart: 'Home', toEnd: 'End', back: ', or ←', forward: '. or →' }} />
        {transportState.range && (
          <Button size='sm' variant='ghost' title='Play the whole timeline again (I and O set the loop range at the playhead)'
                  onClick={() => transport.setRange(null)}>
            <span className='tabular-nums'>{transportState.range[0].toFixed(2)}–{transportState.range[1].toFixed(2)} s</span>
            <span className='block h-3 w-3'><CloseIcon /></span>
          </Button>
        )}
        <Button size='sm' disabled={view === 'clip'} title='Keep the figure at the playhead as a key, as it is (dragging a joint there does this too)'
                onClick={keyFromFrame}>Key this frame</Button>
        <div className='flex-1' />
        <Toggle label='Easing' checked={easing} onChange={setEasing} />
        <Button size='sm' onClick={() => setPxPerSec(p => clampZoom(p / 1.4))} title='Zoom out (or the wheel; a right-drag pans)'>−</Button>
        <Button size='sm' onClick={() => setPxPerSec(p => clampZoom(p * 1.4))} title='Zoom in (or the wheel; a right-drag pans)'>+</Button>
        <Button size='sm' onClick={fit} title='Fit the motion in the panel'>Fit</Button>
      </div>
      <div className='flex min-h-0 flex-1'>
        <div className='min-w-0 flex-1 overflow-y-auto'>
          <div className='flex'>
            {/* Lane names */}
            <div className='shrink-0 border-r border-border' style={{ width: LABEL_W }}>
              <div style={{ height: RULER_H }} className='border-b border-border bg-surface-raised' />
              {videoLane && label(`Video · ${rateLabel(reference.video!.fps)} fps`, VIDEO_LANE_H)}
              {analysisLane && label('Motion energy', ANALYSIS_LANE_H)}
              {faceLane && label(`Face video · ${rateLabel(face.reference.video!.fps)} fps`, VIDEO_LANE_H)}
              {label('Keys', TRACK_H)}
              {easing && label('Easing', LANE_H, undefined, () => setPartId(null), !selPart)}
              {easing && parts.map(p => <div key={p.id}>{label(p.name, PART_H, p.color, () => setPartId(p.id), p.id === selPart?.id)}</div>)}
            </div>
            <div ref={scrollRef} className='relative min-w-0 flex-1 overflow-x-auto overflow-y-hidden'>
              <div className='relative' style={{ width, height }}>
                {/* Ruler */}
                <div className='absolute inset-x-0 top-0 cursor-ew-resize border-b border-border bg-surface-raised'
                     style={{ height: RULER_H }} onPointerDown={scrubFrom}>
                  {ticks.map(({ t, major: big }) => (
                    <div key={t.toFixed(4)} className='absolute bottom-0 border-l border-border' style={{ left: x(t), height: big ? 10 : 5 }}>
                      {big && <span className='absolute -top-3 left-1 text-[9px] tabular-nums text-dim'>{formatTick(t)}</span>}
                    </div>
                  ))}
                  <div className='absolute bottom-0 top-0 bg-primary/10' style={{ left: x(duration), width: Math.max(0, x(clipEnd) - x(duration)) }}
                       title='The overlap tail: the trailing joints arriving after the last key' />
                  {transportState.range && (
                    <div className='pointer-events-none absolute bottom-0 h-[3px] bg-warning/70'
                         style={{ left: x(transportState.range[0]), width: Math.max(1, x(transportState.range[1]) - x(transportState.range[0])) }} />
                  )}
                </div>
                {/* The reference video */}
                {videoLane && (
                  <div className='absolute inset-x-0 border-b border-border/40' style={{ top: RULER_H, height: VIDEO_LANE_H }}>
                    <VideoLane reference={ref!} video={reference.video!} thumbs={reference.thumbs} peaks={reference.peaks}
                               x={x} pxPerSec={pxPerSec} width={width} onChange={setReference} />
                  </div>
                )}
                {analysisLane && (
                  <div className='absolute inset-x-0 border-b border-border/40' style={{ top: RULER_H + VIDEO_LANE_H, height: ANALYSIS_LANE_H }}>
                    <AnalysisLane reference={ref!} times={reference.analysis?.times ?? trackMarks!.times} view={reference.analysis ? analysisView : null}
                                  contacts={trackMarks?.contacts} turns={trackMarks?.turns} x={x} width={width}
                                  onSeek={t => { transport.pause(); transport.seek(t); setView('motion'); }} />
                  </div>
                )}
                {/* The face video */}
                {faceLane && (
                  <div className='absolute inset-x-0 border-b border-border/40' style={{ top: faceTop, height: VIDEO_LANE_H }}>
                    <VideoLane reference={fref!} video={face.reference.video!} thumbs={face.reference.thumbs} peaks={face.reference.peaks}
                               x={x} pxPerSec={pxPerSec} width={width} onChange={face.setReference} />
                  </div>
                )}
                {/* Keys */}
                <div className='absolute inset-x-0' style={{ top, height: TRACK_H }}
                     onPointerDown={e => { if (e.target === e.currentTarget && e.button === 0) goTo(tAt(e.clientX)); }}
                     onDoubleClick={e => { goTo(tAt(e.clientX)); keyFromFrame(); }}
                     onDragOver={e => { if (e.dataTransfer.types.includes(POSE_DRAG_TYPE)) e.preventDefault(); }}
                     onDrop={e => {
                       const id = e.dataTransfer.getData(POSE_DRAG_TYPE);
                       if (!id.startsWith('asset:')) return;
                       e.preventDefault();
                       goTo(tAt(e.clientX));
                       applyLibraryPose(id.slice(6));
                     }}
                     title='Click to go to a frame · double-click to key it as it is · drop a library pose to put it there'>
                  {keys.map((k, i) => (
                    <div key={k.id} onPointerDown={e => dragChip(e, k, i)} onDoubleClick={e => e.stopPropagation()}
                         title={`${poseName(k.poseId)} at ${k.time.toFixed(2)} s · click to pose it${i ? ' · drag to retime' : ' · the first key starts the motion'} · Ctrl + click to pick several`}
                         className={`absolute top-1 flex h-[26px] -translate-x-1/2 items-center gap-1 rounded px-1.5 text-ui-xs text-black shadow ${i ? 'cursor-grab' : 'cursor-pointer'} ${chosen.includes(k.id) ? 'ring-2 ring-fg' : ''}`}
                         style={{ left: x(k.time), background: poseColor(poseIndex(k.poseId)), maxWidth: 140 }}>
                      <span className='truncate'>{poseName(k.poseId)}</span>
                    </div>
                  ))}
                </div>
                {/* Base: the keys' own blends */}
                {easing && <svg className='absolute left-0' style={{ top: top + TRACK_H, height: LANE_H }} width={width} height={LANE_H}>
                  <line x1={0} x2={width} y1={laneY(0)} y2={laneY(0)} stroke='currentColor' className='text-border' />
                  <line x1={0} x2={width} y1={laneY(1)} y2={laneY(1)} stroke='currentColor' className='text-border' strokeDasharray='2 3' />
                  {keys.map((k, i) => {
                    if (i === 0) return null;
                    const x0 = x(keys[i - 1].time), w = x(k.time) - x0;
                    const selected = k.id === sel?.id && !selPart;
                    return (
                      <g key={k.id} className='cursor-pointer' onPointerDown={e => { if (e.button === 0) { setKeyId(k.id); setPartId(null); } }}>
                        <rect x={x0} y={2} width={Math.max(1, w)} height={LANE_H - 4} rx={3} fill='currentColor'
                              className={selected ? 'text-primary' : 'text-surface-raised'} fillOpacity={selected ? 0.18 : 0.6} />
                        <path d={blendPath(k.blend, x0, w, laneY)} fill='none' stroke={poseColor(poseIndex(k.poseId))} strokeWidth={selected ? 2.5 : 1.75} />
                        {w > 70 && <text x={x0 + 4} y={LANE_H - 6} className='fill-current text-dim' style={{ fontSize: 9 }}>{presetName(k)}</text>}
                      </g>
                    );
                  })}
                  <circle ref={dotRef} r={4} className='fill-current text-warning' style={{ display: 'none' }} />
                </svg>}
                {/* Parts: each part's blends, moved by its offsets; a key's override solid, an inherited one faded */}
                {easing && parts.length > 0 && (
                  <svg className='absolute left-0' style={{ top: top + TRACK_H + LANE_H, height: parts.length * PART_H }} width={width} height={parts.length * PART_H}>
                    {parts.map((p, pi) => {
                      const resolved = keys.map(k => resolvePartBlend(k, p));
                      return (
                        <g key={p.id} transform={`translate(0 ${pi * PART_H})`}>
                          <line x1={0} x2={width} y1={PART_H - 0.5} y2={PART_H - 0.5} stroke='currentColor' className='text-border' strokeOpacity={0.4} />
                          {keys.map((k, i) => {
                            if (i === 0) return null;
                            const r = resolved[i];
                            const x0 = x(keys[i - 1].time + resolved[i - 1].offset), w = Math.max(1, x(k.time + r.offset) - x0);
                            const selected = k.id === sel?.id && p.id === selPart?.id;
                            return (
                              <g key={k.id} className='cursor-pointer' onPointerDown={e => { if (e.button === 0) { setKeyId(k.id); setPartId(p.id); } }}>
                                <title>{`${p.name} into ${poseName(k.poseId)}: ${r.overridden ? 'this key’s own blend' : 'inherited'}`}</title>
                                <rect x={x0} y={1} width={w} height={PART_H - 2} rx={2} fill='currentColor'
                                      className={selected ? 'text-primary' : 'text-surface-raised'} fillOpacity={selected ? 0.25 : 0.35} />
                                <path d={blendPath(r.blend, x0, w, partY, 32)} fill='none' stroke={p.color}
                                      strokeWidth={selected ? 2 : 1.5} strokeOpacity={r.overridden ? 1 : 0.45} strokeDasharray={r.overridden ? undefined : '3 2'} />
                              </g>
                            );
                          })}
                        </g>
                      );
                    })}
                  </svg>
                )}
                <div ref={playheadRef} className='pointer-events-none absolute top-0 w-px bg-warning' style={{ height }} />
              </div>
            </div>
          </div>
        </div>
        <div className='w-[300px] shrink-0 overflow-y-auto border-l border-border p-2'>
          {sel && easing && <KeyInspector k={sel} index={keys.indexOf(sel)} patchKey={patchKey} removeKey={removeKey} />}
          {sel && !easing && <KeyCard k={sel} index={keys.indexOf(sel)} patchKey={patchKey} removeKey={removeKey} />}
          {!sel && <div className='text-ui-xs text-dim'>Each key is a posed frame. Move the playhead and drag the figure to make one; click a key to pose it again.</div>}
        </div>
      </div>
    </div>
  );
}

function KeyInspector({ k, index, patchKey, removeKey }: {
  k: MotionKey; index: number;
  patchKey: (id: string, patch: Partial<MotionKey>, label?: string, key?: string) => void;
  removeKey: (id: string) => void;
}) {
  const { doc, setDoc, view, time, savedPresets, setSavedPresets, partId, setPartId } = useMotion();
  const presets = allPresets(savedPresets);
  const prev = doc.keys[index - 1];
  const setBlend = (blend: BlendCurve) => patchKey(k.id, { blend, presetId: presetOf(blend, presets)?.id });
  const pick = (id: string) => { const p = presets.find(x => x.id === id); if (p) patchKey(k.id, { blend: cloneCurve(p.curve), presetId: p.id }); };
  const saveAsPreset = async () => {
    const name = await promptDialog({ title: 'Save blend preset', defaultValue: 'My blend' });
    if (!name?.trim()) return;
    const preset: BlendPreset = { id: `user_${newId()}`, name: name.trim(), curve: cloneCurve(k.blend) };
    const next = [...savedPresets, preset];
    setSavedPresets(next);
    storeSavedPresets(next);
    patchKey(k.id, { presetId: preset.id });
  };
  const deletePreset = () => {
    const next = savedPresets.filter(p => p.id !== k.presetId);
    setSavedPresets(next);
    storeSavedPresets(next);
    patchKey(k.id, { presetId: undefined });
  };
  const applyToAll = () => setDoc({ ...doc, keys: doc.keys.map((x, i) => (i === 0 ? x : { ...x, blend: cloneCurve(k.blend), presetId: k.presetId })) }, 'Easing for every key');
  const matched = presetOf(k.blend, presets);
  const span = prev ? k.time - prev.time : 0;
  const marker = prev && view === 'motion' && time >= prev.time && time <= k.time && span > 0 ? (time - prev.time) / span : undefined;
  const isSaved = !!k.presetId && savedPresets.some(p => p.id === k.presetId);

  // --- This key's overrides of the parts ---
  const part = doc.parts.find(p => p.id === partId) ?? doc.parts[0] ?? null;
  const over = part ? k.parts?.[part.id] : undefined;
  const setOver = (next: PartBlend | undefined) => {
    if (!part) return;
    const rest = { ...(k.parts ?? {}) };
    if (next) rest[part.id] = next; else delete rest[part.id];
    patchKey(k.id, { parts: Object.keys(rest).length ? rest : undefined });
  };
  const resolved = part ? resolvePartBlend(k, part) : null;
  const overrideOn = (on: boolean) => {
    if (!on || !resolved) { setOver(undefined); return; }
    setOver(index ? { blend: cloneCurve(resolved.blend), ...(resolved.presetId ? { presetId: resolved.presetId } : {}) } : { offset: resolved.offset });
  };
  const partToAll = () => {
    if (!part) return;
    setDoc({ ...doc, keys: doc.keys.map((x, i) => {
      if (i === 0) return x;
      const rest = { ...(x.parts ?? {}) };
      if (over) rest[part.id] = structuredClone(over); else delete rest[part.id];
      return { ...x, parts: Object.keys(rest).length ? rest : undefined };
    }) }, 'Part easing for every key');
  };

  return (<>
    <Collapsable title='Key' persistKey='cleo_creator_motion_key'>
      <div className='flex items-center gap-1'>
        <span className='w-12 text-ui-sm text-muted'>Pose</span>
        <Select className='flex-1' value={k.poseId} onChange={e => patchKey(k.id, { poseId: e.target.value }, 'Key pose')}>
          {doc.poses.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
      </div>
      <div className='flex items-center gap-1 pt-1'>
        <span className='w-12 text-ui-sm text-muted'>Time</span>
        <NumberInput className='w-20' value={Math.round(k.time * 10000) / 10000} step={1 / doc.fps} disabled={index === 0}
                     onChange={v => patchKey(k.id, { time: Math.max(index === 0 ? 0 : 1 / doc.fps, v) }, 'Retime key')} />
        <span className='text-ui-xs text-dim'>s</span>
        <div className='flex-1' />
        <Button size='sm' variant='remove' disabled={doc.keys.length <= 1} onClick={() => removeKey(k.id)} title='Delete the key (Delete)'>Delete</Button>
      </div>
    </Collapsable>
    <Collapsable title='Blend' persistKey='cleo_creator_motion_blend'>
      {index === 0 ? <span className='text-ui-xs text-dim'>The first key starts the motion: nothing blends into it.</span> : (<>
        <div className='pb-1 text-ui-xs text-dim'>From “{doc.poses.find(p => p.id === prev.poseId)?.name}” into “{doc.poses.find(p => p.id === k.poseId)?.name}”</div>
        <div className='flex items-center gap-1 pb-1'>
          <span className='w-12 text-ui-sm text-muted'>Preset</span>
          <Select className='flex-1' value={matched?.id ?? ''} onChange={e => pick(e.target.value)}>
            {!matched && <option value=''>Custom</option>}
            <optgroup label='Built-in'>{BUILTIN_PRESETS.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>
            {savedPresets.length > 0 && <optgroup label='Saved'>{savedPresets.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>}
          </Select>
        </div>
        <BlendCurveEditor curve={k.blend} onChange={setBlend} marker={marker} />
        <div className='flex flex-wrap gap-1 pt-2'>
          {k.blend.type !== 'keys' && <Button size='sm' onClick={() => setBlend(toKeys(k.blend))} title='Turn the curve into keys to draw it by hand'>Free-form</Button>}
          <Button size='sm' onClick={saveAsPreset} title='Keep this curve as a preset for every motion'>Save as preset…</Button>
          <Button size='sm' onClick={applyToAll} title='Use this curve for every blend of the motion'>Apply to all</Button>
          {isSaved && <Button size='sm' variant='remove' onClick={deletePreset} title='Delete the saved preset (blends using it keep their curve)'>Delete preset</Button>}
        </div>
      </>)}
    </Collapsable>
    <Collapsable title='Parts' persistKey='cleo_creator_motion_key_parts'>
      {!part || !resolved ? <span className='text-ui-xs text-dim'>The motion has no parts: add them in the Parts tab.</span> : (<>
        <div className='flex items-center gap-1 pb-1'>
          <span className='w-12 text-ui-sm text-muted'>Part</span>
          <Select className='flex-1' value={part.id} onChange={e => setPartId(e.target.value)}>
            {doc.parts.map(p => <option key={p.id} value={p.id}>{p.name}{k.parts?.[p.id] ? ' · overridden' : ''}</option>)}
          </Select>
        </div>
        <Toggle label='Override' checked={!!over} onChange={overrideOn} />
        {over && (<>
          <PartBlendFields value={over} presets={presets} curve={index > 0}
                           inherited={{ label: part.defaults?.blend ? 'The part’s default' : 'The key’s blend',
                                        offset: part.defaults?.offset ?? 0, overlap: part.defaults?.overlap ?? doc.overlap, variation: part.defaults?.variation ?? 1 }}
                           onChange={setOver} />
          <div className='flex flex-wrap gap-1 pt-2'>
            <Button size='sm' onClick={partToAll} title={`Give every key this override of ${part.name}`}>Apply to all</Button>
          </div>
        </>)}
      </>)}
    </Collapsable>
  </>);
}

/** The key picked, without Easing showing: its time, and Delete. */
function KeyCard({ k, index, patchKey, removeKey }: {
  k: MotionKey; index: number;
  patchKey: (id: string, patch: Partial<MotionKey>, label?: string, key?: string) => void;
  removeKey: (id: string) => void;
}) {
  const { doc } = useMotion();
  const name = doc.poses.find(p => p.id === k.poseId)?.name ?? 'Pose';
  return (
    <Collapsable title='Key' persistKey='cleo_creator_motion_key'>
      <div className='pb-1 text-ui-sm text-fg'>{name}</div>
      <div className='flex items-center gap-1'>
        <span className='w-12 text-ui-sm text-muted'>Time</span>
        <NumberInput className='w-20' value={Math.round(k.time * 10000) / 10000} step={1 / doc.fps} disabled={index === 0}
                     onChange={v => patchKey(k.id, { time: Math.max(index === 0 ? 0 : 1 / doc.fps, v) }, 'Retime key')} />
        <span className='text-ui-xs text-dim'>s</span>
        <div className='flex-1' />
        <Button size='sm' variant='remove' disabled={doc.keys.length <= 1} onClick={() => removeKey(k.id)} title='Delete the key (Delete)'>Delete</Button>
      </div>
      <div className='pt-2 text-ui-xs text-dim'>How the motion eases into each key: switch on Easing.</div>
    </Collapsable>
  );
}
