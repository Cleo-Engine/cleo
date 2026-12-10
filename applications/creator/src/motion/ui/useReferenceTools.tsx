import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import type { CameraNode, CleoEngine } from 'cleo';
import { toast } from '@cleo/app-kit/feedback/toastStore';
import { getCreatorAsset } from '@cleo/app-kit/creatorLibrary';
import { subscribeOpen, takeOpen } from '../../core/creatorOpen';
import type { installOrbitCamera } from '../../fx/ui/fxPreview';
import { poseFromClip, type BakedClip } from '../bakeMotion';
import { newId, presetBlend, type MotionDoc, type Vec3 } from '../motionDoc';
import type { MotionRig } from '../motionRig';
import { MotionTransport, motionClipTime } from '../reference/transport';
import { newReference, timelineTimeOf, videoTimeOf, type MotionReference } from '../reference/referenceDoc';
import { importVideo } from '../reference/videoImport';
import { normaliseVideoDoc } from '../reference/videoDoc';
import type { Rect } from '../reference/gate';
import { cameraBasis, projectPoint, videoFovOfView, viewportFov, type ReferenceCamera, type Vec2 } from '../reference/referenceCamera';
import { defaultCalibration, solveCalibration, type CalibrationDoc } from '../reference/calibrate';
import { analysisFrameAt, readAnalysis } from '../reference/cv/analysisView';
import { followCrop } from '../reference/cv/signal';
import { newTrack, plantFeet as plantFeetIn, withSeed, type TrackRole } from '../reference/tracks';
import type { Extremity } from '../reference/cv/silhouette';
import { useReference } from './useReference';
import { ReferenceOverlay } from './ReferenceOverlay';
import { CalibrationOverlay } from './CalibrationOverlay';
import { TrackOverlay } from './TrackOverlay';
import { useReferenceBackdrop } from './referenceBackdrop';
import type { MotionStage, MotionStageSettings } from './motionStage';
import type { View } from './motionContext';

// The reference video and everything done with it: linking a clip, drawing it over (or behind) the
// figure, matching the stage camera to the one that filmed it (look through, calibrate, match pose), the
// clip's analysis (key-pose candidates, the subject's box) and point tracking (feet planted where they
// touch the ground). The Video tab shows the first two up front; the rest sit under its Advanced.

export interface ReferenceToolsInput {
  instance: CleoEngine | null;
  camera: CameraNode | null;
  doc: MotionDoc;
  docRef: MutableRefObject<MotionDoc>;
  setDoc: (d: MotionDoc, label?: string, key?: string) => void;
  rig: MotionRig | null;
  stageRef: MutableRefObject<MotionStage | null>;
  orbit: MutableRefObject<ReturnType<typeof installOrbitCamera> | null>;
  transport: MotionTransport;
  clipRef: MutableRefObject<BakedClip | null>;
  stageSettings: MotionStageSettings;
  view: View;
}

export function useReferenceTools(input: ReferenceToolsInput) {
  const { instance, camera, doc, docRef, setDoc, rig, stageRef, orbit, transport, clipRef, stageSettings, view } = input;
  const reference = useReference(doc.reference?.videoId, stageSettings.refProxy);
  const referenceRef = useRef(reference);
  referenceRef.current = reference;

  const setReference = (r: MotionReference) => setDoc({ ...docRef.current, reference: r }, 'Video timing', 'reference');
  const linkVideo = async (source: File | string | null) => {
    if (source === null) { const { reference: _, ...rest } = docRef.current; setDoc(rest, 'Unlink the video'); return; }
    try {
      let id: string, start: number, duration: number;
      if (typeof source === 'string') {
        if (docRef.current.reference?.videoId === source) return;
        const meta = await getCreatorAsset(source);
        const vd = meta && !meta.deleted ? normaliseVideoDoc(meta.doc) : null;
        if (!vd) throw new Error('That clip is not in the library any more.');
        ({ start, duration } = vd);
        id = source;
      } else {
        const made = await importVideo(source);
        id = made.id;
        ({ start, duration } = made.doc);
        toast.success(`${made.name} is in the library, under /Video.`);
      }
      setDoc({ ...docRef.current, reference: newReference(id, start, duration) }, 'Link a video');
      transport.seek(0);
    } catch (e) {
      toast.error(String((e as Error)?.message ?? e), { title: 'Could not use the video' });
    }
  };
  const live = useRef({ linkVideo });
  live.current.linkVideo = linkVideo;
  // A clip opened from the Assets explorer (or just added) becomes this motion's reference.
  useEffect(() => {
    const take = () => { const id = takeOpen('video'); if (id) void live.current.linkVideo(id); };
    take();
    return subscribeOpen(take);
  }, []);

  // --- Matching the stage camera to the video's ---
  const [gateView, setGateView] = useState<{ gate: Rect | null; view: { w: number; h: number } }>({ gate: null, view: { w: 0, h: 0 } });
  const gateRef = useRef(gateView);
  gateRef.current = gateView;
  const gateKey = gateView.gate ? `${gateView.gate.w.toFixed(1)}x${gateView.gate.h.toFixed(1)}@${gateView.view.w}x${gateView.view.h}` : '';
  const [lookThrough, setLookThroughState] = useState(false);
  const lookRef = useRef(lookThrough);
  lookRef.current = lookThrough;
  const [calibrating, setCalibrating] = useState<'off' | 'lines' | 'pins'>('off');
  const [calibDraft, setCalibDraft] = useState<CalibrationDoc | null>(null);
  const [placingPin, setPlacingPin] = useState<string | null>(null);
  const video = reference.video;
  const subjectHeight = rig ? rig.height * (stageRef.current?.displayScale ?? 1) : 1.75;
  useEffect(() => { setCalibDraft(null); setPlacingPin(null); }, [doc.reference?.videoId]);
  const calibration = doc.reference && video ? calibDraft ?? doc.reference.calib ?? defaultCalibration(video.width, video.height, subjectHeight) : null;
  const solve = useMemo(() => (calibration && video ? solveCalibration(calibration, video.width, video.height) : null), [calibration, video]);

  /** The view framed through a reference camera: its place, its roll, the video's lens in this viewport's gate. */
  const frameThrough = (cam: ReferenceCamera) => {
    const o = orbit.current, gv = gateRef.current;
    if (!o || !gv.gate || gv.view.h < 1) return;
    o.frame({ target: [...cam.target], distance: cam.distance, pitch: cam.pitch, yaw: cam.yaw, roll: cam.roll, fov: viewportFov(cam.vfov, gv.gate.h, gv.view.h) });
  };
  useEffect(() => {
    const cam = doc.reference?.camera;
    if (lookThrough && cam) frameThrough(cam);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookThrough, doc.reference?.camera, gateKey]);
  const setLookThrough = (on: boolean) => {
    setLookThroughState(on);
    if (!on) { const c = orbit.current?.current(); if (c) orbit.current!.frame({ ...c, roll: undefined, fov: undefined }); }
  };
  /** The view as a reference camera: the orbit, with the video's lens (from the view's when it has none). */
  const viewCamera = (): ReferenceCamera | null => {
    const o = orbit.current?.current(), gv = gateRef.current;
    if (!o || !camera) return null;
    const own = docRef.current.reference?.camera;
    const vfov = lookRef.current && own ? own.vfov : gv.gate && gv.view.h > 0 ? videoFovOfView(camera.camera.fov, gv.gate.h, gv.view.h) : camera.camera.fov;
    return { target: [...o.target] as Vec3, distance: o.distance, pitch: o.pitch, yaw: o.yaw, roll: o.roll ?? 0, vfov };
  };
  const setCamera = (c: ReferenceCamera) => {
    const ref = docRef.current.reference;
    if (ref) setDoc({ ...docRef.current, reference: { ...ref, camera: c } }, 'Video camera');
  };
  /**
   * A calibration edit: solved at once (and shown through, when looking through); when the edit is done it
   * is written, with the solved camera when the lines, origin or scale changed (not for a pin).
   */
  const setCalibration = (next: CalibrationDoc, done: boolean) => {
    const ref = docRef.current.reference, v = referenceRef.current.video;
    if (!ref || !v) return;
    const res = solveCalibration(next, v.width, v.height);
    const before = calibDraft ?? ref.calib ?? defaultCalibration(v.width, v.height, subjectHeight);
    const lines = JSON.stringify({ ...next, pins: [] }) !== JSON.stringify({ ...before, pins: [] }) || !ref.camera;
    if (res.ok && lines && lookRef.current) frameThrough(res.solve.camera);
    if (!done) { setCalibDraft(next); return; }
    setCalibDraft(null);
    setDoc({ ...docRef.current, reference: { ...ref, calib: next, ...(res.ok && lines ? { camera: res.solve.camera } : {}) } }, 'Calibrate');
  };
  const jointPositions = () => {
    const out = new Map<string, Vec3>();
    for (const [k, v] of stageRef.current?.jointWorld() ?? []) out.set(k, [v[0], v[1], v[2]]);
    return out;
  };
  // Behind: the frames to the renderer's backdrop, the floor out of the way.
  const behind = !!doc.reference && stageSettings.refMode === 'behind' && view !== 'clip';
  useReferenceBackdrop(instance, reference.player, gateView.gate, gateView.view, behind, stageSettings.refFlip);
  useEffect(() => { stageRef.current?.setFloorSuppressed(behind); }, [behind, rig]); // eslint-disable-line react-hooks/exhaustive-deps

  // --- The analysis ---
  const analysisView = useMemo(() => (reference.analysis && video ? readAnalysis(reference.analysis, video.fps, stageSettings.refKeySensitivity) : null),
    [reference.analysis, video, stageSettings.refKeySensitivity]);
  const addKeysAtCandidates = () => {
    const d = docRef.current, c = clipRef.current, ref = d.reference, a = referenceRef.current.analysis;
    if (!rig || !c || !ref || !a || !analysisView) return;
    const len = c.samplers[0]?.input.at(-1) ?? 0;
    const poses = [...d.poses], keys = [...d.keys];
    let added = 0;
    for (const cand of analysisView.candidates) {
      const v = a.times[cand.frame];
      if (v < ref.in - 1e-6 || v > ref.out + 1e-6) continue;
      const t = transport.snap(timelineTimeOf(ref, v));
      if (t < 0 || keys.some(k => Math.abs(k.time - t) < 0.5 / Math.max(1, d.fps))) continue;
      const p = poseFromClip(rig, c, motionClipTime(t, len, d.loop), `Frame ${cand.frame + 1}`);
      poses.push(p);
      keys.push({ id: newId(), poseId: p.id, time: t, ...presetBlend() });
      added++;
    }
    if (!added) { toast.info('Every candidate already has a key.'); return; }
    setDoc({ ...d, poses, keys }, 'Keys at the candidates');
    toast.success(`${added} key${added === 1 ? '' : 's'} at the candidates: pose each against its frame.`);
  };

  // --- Tracking ---
  const [showTracks, setShowTracks] = useState(false);
  const [trackRole, setTrackRole] = useState<TrackRole>('footL');
  const [placingTrack, setPlacingTrack] = useState(false);
  const [suggestions, setSuggestions] = useState<Extremity[]>([]);
  useEffect(() => { setSuggestions([]); setPlacingTrack(false); }, [doc.reference?.videoId]);
  const suggestPoints = async () => {
    const ref = docRef.current.reference, v = referenceRef.current.video, a = referenceRef.current.analysis;
    if (!ref || !v) return;
    const at = videoTimeOf(ref, transport.time);
    // The shot the frame is in: between the cuts around it, when the clip has been analysed.
    let shot: [number, number] = [v.start, v.start + v.duration];
    if (a && analysisView) {
      for (const c of analysisView.cuts) { const t = a.times[c]; if (t <= at) shot = [t, shot[1]]; else { shot = [shot[0], t]; break; } }
    }
    const found = await referenceRef.current.suggest(at, shot);
    setSuggestions(found);
    if (!found.length) toast.info('No moving subject on this frame: the suggestions need a still camera and something moving.');
  };
  const placeTrack = (frame: number, x: number, y: number) => {
    const r = referenceRef.current;
    r.setTracks({ ...r.tracks, tracks: [...r.tracks.tracks, newTrack(trackRole, frame, x, y)] });
    setPlacingTrack(false);
    setSuggestions(s => s.filter(p => Math.hypot(p.x - x, p.y - y) > 0.01));
  };
  const seedTrack = (id: string, frame: number, x: number, y: number) => {
    const r = referenceRef.current;
    r.setTracks({ ...r.tracks, tracks: r.tracks.tracks.map(t => (t.id === id ? withSeed(t, frame, x, y) : t)) });
  };
  const plantFeet = () => {
    const d = docRef.current, ref = d.reference, v = referenceRef.current.video, stage = stageRef.current;
    if (!ref?.camera || !v || !rig || !stage) { toast.info('Set up the reference camera first (Camera, Calibrate or Match pose).'); return; }
    if (!referenceRef.current.tracks.result) { toast.info('Track the feet first.'); return; }
    const foot = rig.bySlot.get('foot.L') ?? rig.bySlot.get('foot.R');
    const footHeight = foot !== undefined ? rig.restModel.pos[foot][1] * stage.displayScale : 0.08;
    const { doc: next, planted, inContact } = plantFeetIn(d, ref, ref.camera, { width: v.width, height: v.height, fps: v.fps }, referenceRef.current.tracks,
      footHeight, w => { const m = stage.modelOf(w); return [m[0], m[1], m[2]]; });
    if (!inContact) { toast.info('No key falls inside a foot’s contact: key the frames where a foot is planted.'); return; }
    if (!planted) { toast.info('The tracked feet never reach the ground through this camera: check the camera, and that each foot track sits on the foot.'); return; }
    setDoc(next, 'Plant feet');
    toast.success(`${planted} foot goal${planted === 1 ? '' : 's'} planted where the tracked feet meet the ground.`);
  };

  /** The subject crop for the Over display (none while looking through, Behind or tracking: they need the whole frame). */
  const cropMode = lookThrough || showTracks || stageSettings.refMode !== 'over' || !analysisView ? 'none' : stageSettings.refCrop;
  const cropAt = useMemo(() => {
    if (cropMode !== 'follow' || !analysisView?.followSize || !reference.analysis) return null;
    const times = reference.analysis.times, size = analysisView.followSize;
    return (v: number) => { const b = analysisView.boxes[analysisFrameAt(times, v)]; return b ? followCrop(b, size) : null; };
  }, [cropMode, analysisView, reference.analysis]);
  const boxAt = useMemo(() => {
    if (!stageSettings.refShowBox || !analysisView || !reference.analysis) return null;
    const times = reference.analysis.times;
    return (v: number) => analysisView.boxes[analysisFrameAt(times, v)] ?? null;
  }, [stageSettings.refShowBox, analysisView, reference.analysis]);

  /** The pinned joints where the reference camera sees them now (video pixels). */
  function projectedPins(): Map<string, Vec2> {
    const out = new Map<string, Vec2>();
    const cam = doc.reference?.camera;
    if (!cam || !video) return out;
    const b = cameraBasis(cam), world = jointPositions();
    for (const p of calibration?.pins ?? []) {
      const w = world.get(p.joint);
      const pr = w && projectPoint(b, cam.vfov, video.width, video.height, w);
      if (pr) out.set(p.joint, pr.px);
    }
    return out;
  }

  /** What the reference draws over the viewport: the video, the calibration's lines and pins, the tracks. */
  const overlays = (<>
    <ReferenceOverlay player={reference.player} visible={!!doc.reference && stageSettings.refMode === 'over' && view !== 'clip'}
                      opacity={stageSettings.refOpacity} difference={stageSettings.refDifference} flip={stageSettings.refFlip}
                      gate={stageSettings.refGate && !!doc.reference && stageSettings.refMode !== 'off' && view !== 'clip'}
                      crop={cropMode === 'union' ? analysisView?.union : null} cropAt={cropAt} boxAt={boxAt}
                      onGate={(gate, v) => setGateView({ gate, view: v })} />
    {calibration && video && gateView.gate && calibrating !== 'off' && view !== 'clip' && (
      <CalibrationOverlay gate={gateView.gate} videoW={video.width} videoH={video.height} calib={calibration}
                          solve={solve?.ok ? solve.solve : null} show={{ lines: calibrating === 'lines', pins: calibrating === 'pins' }}
                          projected={calibrating === 'pins' ? projectedPins() : undefined}
                          placing={placingPin}
                          onPlace={at => {
                            if (!placingPin) return;
                            setCalibration({ ...calibration, pins: [...calibration.pins.filter(p => p.joint !== placingPin), { joint: placingPin, at }] }, true);
                            setPlacingPin(null);
                          }}
                          onChange={setCalibration} />
    )}
    {showTracks && video && gateView.gate && reference.timestamps && view !== 'clip' && (
      <TrackOverlay gate={gateView.gate} videoW={video.width} videoH={video.height} player={reference.player} timestamps={reference.timestamps}
                    state={reference.tracks} placing={placingTrack} suggestions={suggestions}
                    onPlace={placeTrack} onSeed={seedTrack} />
    )}
  </>);

  return {
    reference, referenceRef, linkVideo, setReference,
    gate: gateView.gate, viewSize: gateView.view, lookThrough, setLookThrough, viewCamera, setCamera,
    calibrating, setCalibrating, calibration, setCalibration, solve, placingPin, setPlacingPin, jointPositions, subjectHeight,
    analysisView, addKeysAtCandidates, showTracks, setShowTracks, trackRole, setTrackRole, placingTrack, setPlacingTrack,
    suggestions, suggestPoints, plantFeet, overlays,
  };
}
