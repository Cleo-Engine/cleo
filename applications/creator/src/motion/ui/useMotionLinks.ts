import { useEffect, useMemo, type MutableRefObject } from 'react';
import { toast } from '@cleo/app-kit/feedback/toastStore';
import { solvedPoseLocals } from '../bakeMotion';
import type { MotionDoc, MotionPose } from '../motionDoc';
import { modelPose, type MotionRig } from '../motionRig';
import { handlePoint, type PuppetHandle } from '../puppet';
import { frameIndexAt, showsVideoAt, videoTimeOf } from '../reference/referenceDoc';
import type { MotionTransport } from '../reference/transport';
import type { ReferenceCamera, Vec2, Vec3 } from '../reference/referenceCamera';
import { solvePnp } from '../reference/calibrate';
import { fitKeys as fitKeysOf, fitPose, type FitLink } from '../reference/fitPose';
import {
  boneOfPart, isStale, newTrack, partColor, partLabel, partOfBone, trackPointAt, withSeed, type TrackDoc, type TrackPart, type TracksState,
} from '../reference/tracks';
import type { MotionHistory } from './motionHistory';
import type { MotionStage, MotionStageSettings } from './motionStage';
import type { ReferenceState } from './useReference';
import type { MapLine } from './MapConnectors';

// The links between the figure and its video, and what they are for: Map mode's clicks (a joint picked on
// the figure, then its place on the frame), corrections dragged on any frame, the tracker following each
// link through the clip, and fitting the figure onto them -- at the playhead or in every key -- through the
// video's camera (reference/fitPose.ts), or the camera itself from them (Match camera).
//
// Links live with the clip (tracks.json), not the motion; every change to them is still a step of the
// motion's undo history, carrying the clip's tracks as they were.

export interface MotionLinksInput {
  rig: MotionRig | null;
  handles: PuppetHandle[];
  handleId: string | null;
  setHandleId: (id: string | null) => void;
  reference: ReferenceState;
  referenceRef: MutableRefObject<ReferenceState>;
  docRef: MutableRefObject<MotionDoc>;
  transport: MotionTransport;
  /** Half a frame: the reach of "the key at this frame". */
  tolerance: (d: MotionDoc) => number;
  history: MotionHistory;
  /** The history changed (Edit ▸ Undo's label). */
  onHistory: () => void;
  editFrame: (label: string, change: (p: MotionPose) => MotionPose, key?: string) => void;
  edit: (d: MotionDoc, label?: string, key?: string) => void;
  framePose: MotionPose | null;
  stageRef: MutableRefObject<MotionStage | null>;
  stageSettings: MotionStageSettings;
  setCamera: (c: ReferenceCamera) => void;
  setLookThrough: (on: boolean) => void;
  viewCamera: () => ReferenceCamera | null;
  mapMode: boolean;
}

export function useMotionLinks(input: MotionLinksInput) {
  const { rig, handles, handleId, setHandleId, reference, referenceRef, docRef, transport, tolerance, history, onHistory, mapMode } = input;
  const tracks = reference.tracks;

  /** The handle a part is posed by on this rig: its bone's, or the nearest one above (a twist bone's). */
  const handleOfPart = useMemo(() => {
    const byBone = new Map(handles.map(h => [h.bone, h]));
    return (part: TrackPart | undefined): PuppetHandle | null => {
      if (!rig) return null;
      for (let b = boneOfPart(rig, part); b !== undefined && b >= 0; b = rig.bones[b].parent) {
        const h = byBone.get(b);
        if (h) return h;
      }
      return null;
    };
  }, [rig, handles]);
  const linkLabel = (part: TrackPart | undefined) => handleOfPart(part)?.label ?? partLabel(part);

  // Each linked handle's track (the first, should two follow one joint), its colour, the lines across.
  const { trackByHandle, rings, lines } = useMemo(() => {
    const byHandle = new Map<string, TrackDoc>();
    for (const t of tracks.tracks) {
      const h = handleOfPart(t.part);
      if (h && !byHandle.has(h.id)) byHandle.set(h.id, t);
    }
    const ring = new Map<string, string>();
    const out: MapLine[] = [];
    for (const [id, t] of byHandle) {
      const h = handles.find(x => x.id === id)!;
      ring.set(id, partColor(t.part));
      out.push({ track: t, handle: h, color: partColor(t.part) });
    }
    return { trackByHandle: byHandle, rings: ring, lines: out };
  }, [tracks, handleOfPart, handles]);

  const selected = handles.find(h => h.id === handleId) ?? null;
  const selectedTrack = selected ? trackByHandle.get(selected.id)?.id ?? null : null;

  // --- Changing the links, a step of the undo history each ---
  const changeTracks = (label: string, next: TracksState, key?: string) => {
    const r = referenceRef.current;
    if (!r.videoId) return;
    history.record(docRef.current, label, key, { videoId: r.videoId, tracks: r.tracks });
    r.setTracks(next);
    onHistory();
  };
  const updateTrack = (label: string, id: string, change: (t: TrackDoc) => TrackDoc | null, key?: string) => {
    const r = referenceRef.current;
    const list = r.tracks.tracks.flatMap(t => { if (t.id !== id) return [t]; const n = change(t); return n ? [n] : []; });
    changeTracks(label, { ...r.tracks, tracks: list }, key);
  };

  /** The main handles, in the order the figure is mapped: hips, chest, head, shoulders, elbows, hands, knees, feet. */
  const mains = useMemo(() => handles.filter(h => !h.detail), [handles]);
  const hasPointOn = (h: PuppetHandle, frame: number, state: TracksState) => {
    const ts = referenceRef.current.timestamps;
    for (const t of state.tracks) {
      if (handleOfPart(t.part)?.id !== h.id) continue;
      if (t.seeds.some(s => s.frame === frame) || (ts && frame < ts.length && trackPointAt(state, t, frame, ts[frame]))) return true;
    }
    return false;
  };

  /** Map mode's click on the frame: the picked joint is there on this frame. Then the next joint not yet placed here. */
  const linkHere = (frame: number, x: number, y: number) => {
    const h = selected, r = referenceRef.current;
    if (!h || !rig) return;
    const part = partOfBone(rig, h.bone);
    const existing = r.tracks.tracks.find(t => handleOfPart(t.part)?.id === h.id);
    const list = existing ? r.tracks.tracks.map(t => (t.id === existing.id ? withSeed(t, frame, x, y) : t)) : [...r.tracks.tracks, newTrack(part, frame, x, y)];
    const next = { ...r.tracks, tracks: list };
    changeTracks(`Link the ${h.label.toLowerCase()}`, next);
    const i = mains.findIndex(m => m.id === h.id);
    const order = i >= 0 ? [...mains.slice(i + 1), ...mains.slice(0, i)] : mains;
    setHandleId(order.find(m => !hasPointOn(m, frame, next))?.id ?? null);
  };
  /** A point dragged on a frame: set there (one step per drag). */
  const seedTrack = (id: string, frame: number, x: number, y: number) =>
    updateTrack('Move a link', id, t => withSeed(t, frame, x, y), `seed:${id}:${frame}`);
  /** Alt-click: what was set on this frame goes (the whole link when nothing else was set). */
  const unseed = (id: string, frame: number) =>
    updateTrack('Take back a link', id, t => { const seeds = t.seeds.filter(s => s.frame !== frame); return seeds.length ? { ...t, seeds } : null; });
  /** A point clicked: its joint is picked on the figure. */
  const pickTrack = (id: string) => {
    const t = referenceRef.current.tracks.tracks.find(x => x.id === id);
    const h = t ? handleOfPart(t.part) : null;
    if (h) setHandleId(h.id);
  };
  const removeTrack = (id: string) => updateTrack('Remove a link', id, () => null);
  const unlinkSelected = () => { if (selectedTrack) removeTrack(selectedTrack); };
  const setTrackPartOf = (id: string, part: TrackPart | undefined) =>
    updateTrack('Link to another joint', id, t => { const { part: _p, ...rest } = t; return part ? { ...rest, part } : rest; });
  /** The Video tab's Add point: a new track of `part` at a frame. */
  const placeTrack = (part: TrackPart | undefined, frame: number, x: number, y: number) => {
    const r = referenceRef.current;
    changeTracks('Add a point', { ...r.tracks, tracks: [...r.tracks.tracks, newTrack(part, frame, x, y)] });
  };

  // In Map mode the tracker follows each change on its own, a moment after the last.
  useEffect(() => {
    if (!mapMode || reference.tracking !== null || !reference.player) return;
    if (!tracks.tracks.some(t => t.seeds.length && isStale(tracks, t))) return;
    const id = window.setTimeout(() => void referenceRef.current.trackAll(), 400);
    return () => window.clearTimeout(id);
  }, [mapMode, tracks, reference.tracking, reference.player, referenceRef]);

  // --- Using them ---
  /** The clip's frame number shown at timeline time `t`, or -1 outside the video. */
  const frameOf = (t: number): number => {
    const ref = docRef.current.reference, ts = referenceRef.current.timestamps;
    if (!ref || !ts || !showsVideoAt(ref, t)) return -1;
    return frameIndexAt(ts, videoTimeOf(ref, t));
  };
  /** The links with a point on clip frame `frame`, in the video's pixels. */
  const linksAt = (frame: number): FitLink[] => {
    const r = referenceRef.current, v = r.video, ts = r.timestamps;
    if (!rig || !v || !ts || frame < 0 || frame >= ts.length) return [];
    const out: FitLink[] = [];
    for (const t of r.tracks.tracks) {
      const h = handleOfPart(t.part);
      if (!h || out.some(l => l.handle.id === h.id)) continue;
      const p = trackPointAt(r.tracks, t, frame, ts[frame]);
      if (p) out.push({ handle: h, px: [p[0] * v.width, p[1] * v.height] as Vec2 });
    }
    return out;
  };
  const fitOptions = () => ({ limits: input.stageSettings.limits, placeBody: input.stageSettings.fitPlaceBody });
  const cameraOrSay = (): ReferenceCamera | null => {
    const cam = docRef.current.reference?.camera;
    if (!cam) toast.info('Fitting needs the video’s camera: Match camera from the links on a frame where the figure is posed like the video, or Calibrate (Video tab).');
    return cam ?? null;
  };

  /** Fit the frame at the playhead: its key (or a key made there). */
  const fitFrame = () => {
    const r = referenceRef.current, stage = input.stageRef.current;
    if (!rig || !r.video || !stage) return;
    const cam = cameraOrSay();
    if (!cam) return;
    const t = transport.snap(transport.time);
    const frame = frameOf(t);
    if (frame < 0) { toast.info('The playhead is outside the video.'); return; }
    const links = linksAt(frame);
    if (links.length < 2) { toast.info('Fitting needs two linked joints or more with a point on this frame (Track follows them from where they were set).'); return; }
    let result: ReturnType<typeof fitPose> | null = null;
    input.editFrame('Fit to the video', p => { result = fitPose(rig, p, links, cam, r.video!, stage.displayScale, fitOptions()); return { ...result.pose, id: p.id }; });
    const res = result as ReturnType<typeof fitPose> | null;
    if (res) toast.success(`${res.used} joints fitted: ${res.before.toFixed(0)} px from their points before, ${res.rmsPx.toFixed(1)} px now.`);
  };

  /** Fit every key inside the video, one undo step. */
  const fitKeys = () => {
    const r = referenceRef.current, stage = input.stageRef.current;
    if (!rig || !r.video || !stage) return;
    const cam = cameraOrSay();
    if (!cam) return;
    const { doc, fitted, skipped, copies } = fitKeysOf(rig, docRef.current, t => linksAt(frameOf(t)), cam, r.video, stage.displayScale, fitOptions(), tolerance);
    if (!fitted) { toast.info('No key has two linked joints with points on its frame: link and Track first.'); return; }
    input.edit(doc, 'Fit the keys to the video');
    toast.success(`${fitted} key${fitted === 1 ? '' : 's'} fitted to the video${skipped ? `; ${skipped} without enough points on their frame left as they were` : ''}`
      + `${copies ? `; ${copies} library pose${copies === 1 ? '' : 's'} copied for their keys` : ''}.`);
  };

  /** The reference camera from the links on this frame and the figure as it is posed here. */
  const matchCameraFromLinks = () => {
    const r = referenceRef.current, stage = input.stageRef.current, pose = input.framePose;
    if (!rig || !r.video || !stage || !pose) return;
    const links = linksAt(frameOf(transport.snap(transport.time)));
    if (links.length < 4) { toast.info('Matching the camera needs four linked joints or more on this frame, spread over the body, with the figure posed as the video shows it.'); return; }
    const model = modelPose(rig.bones, solvedPoseLocals(rig, pose));
    const points = links.map(l => { const w = stage.worldOf(handlePoint(rig, model, l.handle)); return [w[0], w[1], w[2]] as Vec3; });
    const start = docRef.current.reference?.camera ?? input.viewCamera();
    if (!start) return;
    const res = solvePnp(points, links.map(l => l.px), r.video.width, r.video.height, start, { solveLens: links.length >= 6 });
    if (!res) { toast.error('The links do not give a camera: link joints spread over the body (not all on one line), then try again.', { title: 'Could not match the camera' }); return; }
    input.setCamera(res.camera);
    input.setLookThrough(true);
    toast.success(`The camera puts the linked joints within ${res.rms.toFixed(1)} px of their points${links.length >= 6 ? ', its lens solved too' : ''}.`);
  };

  // What Map mode asks for next.
  const frameNow = frameOf(transport.snap(transport.time));
  const prompt = !rig ? null
    : frameNow < 0 ? 'Move the playhead onto the video'
    : selected ? `Click ${selected.kind === 'head' ? 'the top of the head' : `the ${selected.label.toLowerCase()}`} on this frame · Alt-click a dot to take it back`
    : 'Pick a joint on the figure, then click where it is on the video';

  return {
    linkLabel, handleOfPart, trackByHandle, rings, lines, selectedTrack, linkHere, seedTrack, unseed, pickTrack, removeTrack, unlinkSelected,
    setTrackPartOf, placeTrack, fitFrame, fitKeys, matchCameraFromLinks, prompt, placing: selected && frameNow >= 0 ? selected.label.toLowerCase() : null,
  };
}
