import { useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode, type RefObject } from 'react';
import { Loader, type CleoEngine, type Material } from 'cleo';
import { toast } from '@cleo/app-kit/feedback/toastStore';
import { jobCard } from '@cleo/app-kit/feedback/jobCard';
import { parseRiggedDescriptors, type RiggedParse } from '../../../core/riggedImport';
import type { CharacterDoc } from '../../character';
import type { MotionRig } from '../../motionRig';
import { bakeParts, type RigBake } from '../../rig/bake';
import { fitHumanoid, markersComplete, mirrorMarker } from '../../rig/fitTemplate';
import { meshQuery, type MeshQuery } from '../../rig/meshQuery';
import { nearestWeights, type JointStreams } from '../../rig/nearestWeights';
import { MARKERS, RIG_WEIGHTS_FILE, type CharacterRig, type FingerCount, type MarkerId, type RigTemplate, type Vec3 } from '../../rig/rigDoc';
import { RigHistory } from '../../rig/rigHistory';
import type { ExportFile } from '../../../core/generator';
import type { AutoWeightsInput } from '../../rig/autoWeights';
import { computeWeights } from '../../rig/weightsClient';
import { applyPatch, cloneWeights, decodeWeights, encodeWeights, readPairs, slotStreams, type SlotWeights } from '../../rig/weightsFile';
import { rangeOfMotionClip } from '../../rig/rangeOfMotion';
import { bakePose } from '../../bakeMotion';
import { restPose } from '../../motionDoc';
import { addBone, deleteBone, mirrorChain, moveJoint, renameBone, reparent } from '../../rig/skeletonEdit';
import { buildRigSkin, type RigSkin } from '../../rig/skinFromRig';
import type { MotionStage } from '../motionStage';
import type { RigUiState } from './rigContext';
import { RigLayer, type RigTool } from './RigLayer';
import { WeightBrushLayer, type BrushHost } from './WeightBrushLayer';
import { heatMaterial } from './heatView';
import { mirrorWelds } from '../../rig/brush';
import { weldMesh, type WeldMesh } from '../../rig/cpuSkin';
import { DEFAULT_BRUSH, PaintSession, heatUvs, type BrushSettings } from '../../rig/paintSession';
import { toWeld, weldGraph, type WeldGraph } from '../../rig/smoothWeights';
import { writeSkinnedGlb } from '../../rig/skinnedGlb';
import { characterModelName } from '../../character';
import { downloadAll } from '../../../core/download';

// Rig mode: a character whose model came in static gets its skeleton and weights here. This hook owns the
// mode's state -- the model read for rigging and baked into the character's space (rig/bake.ts), the skeleton
// as the engine's skin (rig/skinFromRig.ts), what the stage shows of it, the rig's own undo history -- and hands
// the workspace what to put where: the Rig tab's context, the viewport layer, the hotkeys and the undo of the
// mode, the hint along the viewport.
//
// The rig itself lives in the character's document (`CharacterDoc.rig`), so an edit here is an edit to the
// character: saved to the library like its slots and clip names are.

export interface RigModeParams {
  character: CharacterDoc | null;
  setCharacter: (c: CharacterDoc) => void;
  /** The character's private files (its upload, and the weights file once there is one). */
  charFiles: File[] | null;
  /** The motion's subject, by id. */
  subject: string | null;
  stageRef: MutableRefObject<MotionStage | null>;
  instance: CleoEngine | null;
  bus: { emit(event: string, ...a: unknown[]): unknown };
  viewportRef: RefObject<HTMLDivElement>;
  /**
   * The stage shows the character being rigged: `rig` is its skeleton as the Motion Creator reads it (null
   * while it has none). `reframe`: the model itself changed (first shown, stood up anew), worth framing.
   */
  onLoaded: (rig: MotionRig | null, forSubject: string | null, reframe: boolean) => void;
  focusPanel: (id: string) => void;
  /** Rig mode is turning on: the workspace's other modes (Map mode, Show me the figure) end. */
  onActivate?: () => void;
  /** Look at the model straight from the front: where markers are placed. */
  frontView: () => void;
}

export interface RigMode {
  available: boolean;
  active: boolean;
  activeRef: MutableRefObject<boolean>;
  setActive: (on: boolean) => void;
  value: RigUiState;
  overlay: ReactNode;
  undo: { undo: () => void; redo: () => void; canUndo: boolean; canRedo: boolean; undoLabel?: string; redoLabel?: string };
  hotkeys: Record<string, () => void>;
  hint: string | null;
  /** The private files Rig mode writes: the weights file as it is now, when there is one. */
  privateFiles: () => ExportFile[];
  /** Bumped when the weights change without the rig document changing (a brush stroke): worth publishing. */
  weightsVersion: number;
  /** The character as a skinned .glb, as it is now (null: not bound yet, or the model not read). */
  buildGlb: () => Promise<Uint8Array | null>;
}

interface Source { files: File[]; parse: RiggedParse; materials: Material[] }

const CENTRE_KEY = 'cleo_creator_rig_centre';
const BRUSH_KEY = 'cleo_creator_rig_brush';
const loadBrush = (): BrushSettings => {
  try { const raw = JSON.parse(localStorage.getItem(BRUSH_KEY) ?? 'null'); if (raw && typeof raw === 'object') return { ...DEFAULT_BRUSH, ...raw }; } catch { /* default */ }
  return DEFAULT_BRUSH;
};
/** How sharply a bone's pull falls off with distance (rig/autoWeights.ts). */
const STIFFNESS = 4;

export function useRigMode(p: RigModeParams): RigMode {
  const rig = p.character?.rig ?? null;
  const available = !!rig;
  const characterRef = useRef(p.character);
  characterRef.current = p.character;

  // --- The mode ---
  const [active, setActiveState] = useState(false);
  const activeRef = useRef(active);
  activeRef.current = active;
  const setActive = (on: boolean) => {
    if (on && !characterRef.current?.rig) {
      toast.info('Rig mode rigs a model that came in without a skeleton: import a static .glb, .gltf or .fbx (toolbar ▸ Import a model…).');
      return;
    }
    if (on && !activeRef.current) p.onActivate?.();
    activeRef.current = on;
    setActiveState(on);
    if (on) p.focusPanel('rig');
  };
  // A character still without a skeleton opens in Rig mode; one rigged elsewhere never shows it.
  useEffect(() => {
    if (!available) { if (activeRef.current) { activeRef.current = false; setActiveState(false); } return; }
    if (rig?.state === 'pending' && !activeRef.current) setActive(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.subject, available]);

  // --- The model, read once per upload, and baked for every way of standing it up ---
  const [source, setSource] = useState<Source | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** The weights made for it (by slot, per weld id), as last made, painted or read from its file. */
  const [weights, setWeightsState] = useState<SlotWeights | null>(null);
  const weightsRef = useRef(weights);
  const [weightsVersion, setWeightsVersion] = useState(0);
  const setWeights = (w: SlotWeights | null) => { weightsRef.current = w; setWeightsState(w); setWeightsVersion(v => v + 1); };
  useEffect(() => {
    setSource(null);
    if (!available || !p.charFiles) return;
    let alive = true;
    const files = p.charFiles.filter(f => f.name !== RIG_WEIGHTS_FILE);
    const stored = p.charFiles.find(f => f.name === RIG_WEIGHTS_FILE);
    setWeights(null);
    if (stored) void stored.arrayBuffer().then(buf => { if (alive) setWeights(decodeWeights(new Uint8Array(buf))); });
    setBusy('Reading the model');
    parseRiggedDescriptors(files)
      .then(parse => {
        if (!alive) return;
        // The materials once, with their textures: every bake and every skeleton shares them.
        const materials = Loader.assembleGltfMaterials(parse.parsed, files, undefined, parse.recovered);
        setSource({ files, parse, materials });
      })
      .catch(e => { if (alive) toast.error(String((e as Error)?.message ?? e), { title: 'Could not read the model to rig' }); })
      .finally(() => { if (alive) setBusy(null); });
    return () => { alive = false; };
  }, [p.charFiles, available]);

  const bakeOptsKey = rig ? JSON.stringify([rig.turn, rig.upright, rig.units, rig.floor]) : '';
  const bake = useMemo<RigBake | null>(() => {
    if (!source || !rig) return null;
    try { return bakeParts(source.parse.parsed.meshes, { turn: rig.turn, upright: rig.upright, units: rig.units, floor: rig.floor }); }
    catch (e) { console.error(e); toast.error(String((e as Error)?.message ?? e), { title: 'Could not prepare the model' }); return null; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, bakeOptsKey]);
  const query = useMemo<MeshQuery | null>(() => (bake ? meshQuery(bake) : null), [bake]);

  // --- The skeleton, as a skin, and the weights that bind the mesh to it ---
  const bonesKey = rig ? JSON.stringify(rig.bones) : '';
  const rigSkin = useMemo<RigSkin | null>(() => (rig?.bones.length ? buildRigSkin(rig.bones, p.character?.name ?? 'Rig') : null),
    [bonesKey]); // eslint-disable-line react-hooks/exhaustive-deps
  /** The weights bind this bake (made on these vertices), and the rig says it is bound. */
  const bound = !!(rig?.state === 'bound' && rig.weights && bake && weights && rig.weights.bakeKey === bake.key && weights.count === bake.weldCount);
  const slotTableKey = rig?.weights ? rig.weights.bones.join(',') : '';
  const joints = useMemo<JointStreams[] | null>(() => {
    if (!rigSkin || !bake) return null;
    if (bound && rig?.weights) return slotStreams(bake.parts, weights!, rig.weights.bones.map(id => rigSkin.jointOf.get(id) ?? -1));
    return nearestWeights(bake.parts, rigSkin.segments);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rigSkin, bake, bound, weights, slotTableKey]);

  // --- What the stage shows ---
  const shownBake = useRef<string | null>(null);
  /** The skeleton as the Motion Creator reads it, once the stage shows it skinned. */
  const [motionRig, setMotionRig] = useState<MotionRig | null>(null);
  /** The test motion: playing, or held at a time; null: the figure at rest (and its skeleton drawn). */
  const [testing, setTesting] = useState<{ playing: boolean; time: number } | null>(null);
  useEffect(() => { setTesting(null); }, [p.subject, active]);
  const loaded = useRef<{ bake: RigBake; source: Source; rigSkin: RigSkin | null; active: boolean; skinned: boolean } | null>(null);
  useEffect(() => {
    const s = p.stageRef.current;
    if (!s || !bake || !source || !rig) return;
    const l = loaded.current;
    // Only the weights changed (a stroke, a recompute): the shown models take them in place.
    if (l && l.bake === bake && l.source === source && l.rigSkin === rigSkin && l.active === active && l.skinned && joints && rigSkin) {
      s.updateJoints(joints);
      return;
    }
    loaded.current = { bake, source, rigSkin, active, skinned: !!(rigSkin && joints) };
    const r = s.loadRigging({
      parts: bake.parts, materials: source.materials, materialNames: source.parse.parsed.materials.map(m => m.name), min: bake.min, max: bake.max,
      ...(rigSkin && joints ? { skin: rigSkin.skin, joints } : {}),
    });
    const reframe = shownBake.current !== `${p.subject}|${bake.key}`;
    shownBake.current = `${p.subject}|${bake.key}`;
    setMotionRig(r);
    p.onLoaded(r, p.subject, reframe);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bake, source, rigSkin, joints, active]);

  // --- Edits, and their own undo ---
  const historyRef = useRef<RigHistory | null>(null);
  const history = historyRef.current ??= new RigHistory();
  const [, setTick] = useState(0);
  useEffect(() => { history.clear(); setTick(x => x + 1); }, [p.subject]); // eslint-disable-line react-hooks/exhaustive-deps
  const putRig = (next: CharacterRig) => {
    const c = characterRef.current;
    if (!c) return;
    // Seen at once by an edit that follows in the same event, before the render catches up.
    characterRef.current = { ...c, rig: next };
    p.setCharacter(characterRef.current);
  };
  const editRig = (change: (r: CharacterRig) => CharacterRig, label: string, key?: string) => {
    const current = characterRef.current?.rig;
    if (!current) return;
    const next = change(current);
    if (next === current) return;
    history.record(current, label, key);
    putRig(next);
    setTick(x => x + 1);
  };
  const step = (dir: 'undo' | 'redo') => {
    const current = characterRef.current?.rig;
    if (!current || jobRef.current) return;
    const s = dir === 'undo' ? history.undoStep(current) : history.redoStep(current);
    if (s?.weights) {
      const w = weightsRef.current ? cloneWeights(weightsRef.current) : null;
      if (w) { for (const { patch, side } of s.weights) if (patch.welds.length === w.count || patch.welds.every(id => id < w.count)) applyPatch(w, patch, side); setWeights(w); }
    }
    if (s?.rig) putRig(s.rig);
    setTick(x => x + 1);
  };

  // --- The weights: made in a worker (rig/autoWeights.ts), one undo step with the rig's new state ---
  const jobRef = useRef<AbortController | null>(null);
  const makeWeights = async () => {
    const r = characterRef.current?.rig;
    if (!r || !bake || !rigSkin || jobRef.current) return;
    const index = new Map(r.bones.map((b, i) => [b.id, i]));
    const input: AutoWeightsInput = {
      parts: bake.parts.map(x => ({ positions: x.positions, indices: x.indices, weld: x.weld })),
      weldCount: bake.weldCount, min: bake.min, max: bake.max, height: bake.height,
      joints: r.bones.map((b, i) => ({ segments: rigSkin.segments[i], head: b.head, parent: b.parent === null ? -1 : index.get(b.parent) ?? -1 })),
      quality: r.quality, rigid: bake.parts.map(x => (r.rigid[x.key] ? index.get(r.rigid[x.key]) ?? -1 : -1)),
      sided: r.template === 'humanoid', centreX: (bake.min[0] + bake.max[0]) / 2, stiffness: STIFFNESS,
    };
    const job = new AbortController();
    jobRef.current = job;
    setBusy('Making the weights');
    const card = jobCard({ title: 'Making the weights', onCancel: cancelWeights });
    try {
      const made = await computeWeights(input, {
        signal: job.signal,
        progress: (f, label) => { setBusy(label); card.progress(f, label); },
      });
      const prev = characterRef.current?.rig;
      if (!prev || job.signal.aborted) { card.cancelled(); return; }
      const all = Uint32Array.from({ length: made.count }, (_, i) => i);
      const before = weightsRef.current && weightsRef.current.count === made.count ? readPairs(weightsRef.current, all) : new Float32Array(made.count * 8).fill(0);
      history.recordWeights('Make the weights', [{ welds: all, before, after: readPairs(made, all) }], prev);
      setWeights(made);
      const { stale: _, ...rest } = prev;
      putRig({ ...rest, state: 'bound', weights: { bakeKey: bake.key, bones: prev.bones.map(b => b.id) } });
      setTick(x => x + 1);
      card.done();
    } catch (e) {
      if ((e as Error)?.name === 'AbortError' || job.signal.aborted) card.cancelled();
      else card.failed(String((e as Error)?.message ?? e));
    } finally {
      if (jobRef.current === job) jobRef.current = null;
      setBusy(null);
    }
  };
  const cancelWeights = () => { jobRef.current?.abort(); jobRef.current = null; setBusy(null); };
  useEffect(() => () => jobRef.current?.abort(), [p.subject]);

  // --- The test motion: the figure goes through its range, or holds a moment of it ---
  const romClip = useMemo(() => (motionRig ? rangeOfMotionClip(motionRig) : null), [motionRig]);
  useEffect(() => {
    const s = p.stageRef.current, mr = motionRig;
    if (!s || !mr || !active) return;
    if (testing && romClip) {
      s.show(romClip, true, testing.playing ? undefined : testing.time);
      if (testing.playing) s.play();
    } else s.show(bakePose(mr, restPose()), false, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [testing, romClip, motionRig, active]);

  // --- The skeleton tools ---
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => { if (selected && !rig?.bones.some(b => b.id === selected)) setSelected(null); }, [bonesKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const [centre, setCentreState] = useState(() => localStorage.getItem(CENTRE_KEY) !== '0');
  const setCentre = (on: boolean) => { setCentreState(on); try { localStorage.setItem(CENTRE_KEY, on ? '1' : '0'); } catch { /* quota */ } };
  const [markerTool, setMarkerTool] = useState(false);
  /** Painting weights rather than editing bones. */
  const [weightsTool, setWeightsToolState] = useState(false);
  const [brush, setBrushState] = useState<BrushSettings>(loadBrush);
  const setBrush = (b: BrushSettings) => { setBrushState(b); try { localStorage.setItem(BRUSH_KEY, JSON.stringify(b)); } catch { /* quota */ } };
  /** A marker asked for again from the Rig tab, ahead of the order. */
  const [replacing, setReplacing] = useState<MarkerId | null>(null);
  const humanoid = rig?.template === 'humanoid';
  const tool: RigTool = !active || !rig || !bake ? 'off'
    : weightsTool && rig.bones.length && !markerTool ? 'weights'
    : testing ? 'off'
    : humanoid && (!rig.bones.length || markerTool) ? 'markers'
    : rig.bones.length ? 'bones' : 'off';
  const setWeightsTool = (on: boolean) => { setWeightsToolState(on && !!characterRef.current?.rig?.bones.length); if (on) setMarkerTool(false); };
  const nextMarker = rig ? MARKERS.find(m => !rig.markers[m]) ?? null : null;
  const placing: MarkerId | null = tool === 'markers' ? replacing ?? nextMarker : null;
  const centreX = bake ? (bake.min[0] + bake.max[0]) / 2 : 0;
  // Markers are placed from straight in front: a click's ray then runs front to back through the limb.
  const lastTool = useRef<RigTool>('off');
  useEffect(() => {
    if (tool === 'markers' && lastTool.current !== 'markers') requestAnimationFrame(() => p.frontView());
    lastTool.current = tool;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool]);

  const placeMarker = (id: MarkerId, clicked: Vec3) => {
    editRig(r => {
      // A symmetric figure's chin and groin are on its middle line.
      const at: Vec3 = r.mirror && (id === 'chin' || id === 'groin') ? [centreX, clicked[1], clicked[2]] : clicked;
      const markers = { ...r.markers, [id]: at };
      const m = r.mirror ? mirrorMarker(id, at, centreX) : null;
      if (m) markers[m.id] = m.at;
      return { ...r, markers };
    }, `Place the ${id.replace('.L', ' (left)').replace('.R', ' (right)')}`);
    setReplacing(null);
  };
  const fit = () => {
    const r = characterRef.current?.rig;
    if (!r || !query || !bake) return;
    if (!markersComplete(r.markers)) { toast.info('Place every marker first: the chin, the groin, and each wrist, elbow and knee.'); return; }
    const bones = fitHumanoid(r.markers, r.fingers, query, bake.min[1]);
    editRig(x => ({ ...x, template: 'humanoid', bones, state: x.state === 'bound' ? 'bound' : 'skeleton', ...(x.weights ? { stale: true } : {}) }), 'Make the skeleton');
    setMarkerTool(false);
    toast.success(`${bones.length} bones, named as Mixamo names them: drag any joint that is not where it should be.`);
  };
  const chooseTemplate = (t: RigTemplate) => {
    editRig(r => {
      const next = { ...r, template: t };
      // A custom skeleton starts from one bone in the middle of the model, to grow the rest from.
      if (t !== 'custom' || next.bones.length || !bake) return next;
      return addBone(next, null, [centreX, bake.min[1] + bake.height * 0.5, (bake.min[2] + bake.max[2]) / 2], 'Root').rig;
    }, t === 'humanoid' ? 'Humanoid skeleton' : 'Custom skeleton');
  };
  const startOver = () => { editRig(r => ({ ...r, bones: [], state: 'pending', rigid: {} }), 'Start the skeleton over'); setSelected(null); setMarkerTool(false); };
  const growFrom = (parent: string, head: Vec3) => {
    let made: string | null = null;
    editRig(r => { const out = addBone(r, parent, head); made = out.id; return out.rig; }, 'Add a bone');
    if (made) setSelected(made); else toast.info('A skeleton holds at most 100 bones.');
  };
  const removeSelected = () => {
    const id = selected, r = characterRef.current?.rig;
    if (!id || !r) return;
    const next = deleteBone(r, id);
    if (next === r) { toast.info('The root goes only when a single bone hangs from it.'); return; }
    editRig(() => next, 'Delete the bone');
    setSelected(null);
  };

  // --- The weight brush: the weights shown as heat, and strokes on them (rig/paintSession.ts) ---
  const mesh = useMemo<WeldMesh | null>(() => (bake ? weldMesh(bake) : null), [bake]);
  const graph = useMemo<WeldGraph | null>(() => (bake ? weldGraph(bake.parts, bake.weldCount) : null), [bake]);
  const mirrorMap = useMemo(() => (bake && mesh ? mirrorWelds(mesh.pos, (bake.min[0] + bake.max[0]) / 2, bake.height * 0.004) : null), [bake, mesh]);
  /** The bone painted: the picked one, else the first that weights anything. */
  const paintBone = rig ? (rig.bones.find(b => b.id === selected)?.id ?? rig.bones.find((_, i) => rigSkin?.segments[i]?.length)?.id ?? null) : null;
  /** The weights by slot as they are shown now (the stored ones, or the quick ones by joint, which is by bone). */
  const shownWeights = (): { w: SlotWeights; table: string[] } | null => {
    if (!bake || !joints || !rig) return null;
    if (bound && rig.weights && weightsRef.current) return { w: weightsRef.current, table: rig.weights.bones };
    return { w: toWeld(bake.parts, joints, bake.weldCount), table: rig.bones.map(b => b.id) };
  };
  useEffect(() => {
    const s = p.stageRef.current;
    if (!s) return;
    if (tool !== 'weights' || !motionRig || !bake || !paintBone) { s.setHeat(null); return; }
    let alive = true;
    void heatMaterial().then(material => {
      const shown = shownWeights();
      if (!alive || !shown) return;
      const uvs = heatUvs(bake.parts, shown.w, shown.table, paintBone);
      if (s.hasHeat()) uvs.forEach((u, i) => s.updateHeat(i, u)); else s.setHeat({ uvs, material });
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool, paintBone, joints, motionRig, bake]);
  /** The model to pick on (posed as on screen), kept until the weights or the pose change; a stroke paints on it. */
  const session = useRef<PaintSession | null>(null);
  const painting = useRef(false);
  useEffect(() => { if (!painting.current) session.current = null; }, [joints, testing, bake, rigSkin]);
  const sessionNow = (): PaintSession | null => {
    if (session.current) return session.current;
    const r = characterRef.current?.rig;
    if (!r || !bake || !rigSkin || !joints || !mesh || !graph) return null;
    session.current = new PaintSession({
      mesh, graph, mirror: mirrorMap, parts: bake.parts, bones: r.bones, jointOf: rigSkin.jointOf,
      weights: bound ? weightsRef.current : null, table: bound && r.weights ? r.weights.bones : null, fallback: joints,
      mats: testing ? p.stageRef.current?.skinningMatrices() ?? null : null,
    });
    return session.current;
  };
  const brushHost: BrushHost = {
    hover: (o, d) => sessionNow()?.hit(o, d)?.point ?? null,
    begin: () => { const s = sessionNow(); if (!s || !paintBone || jobRef.current) return false; painting.current = true; return true; },
    paint: (o, d, eye, mode) => {
      const s = session.current, stage = p.stageRef.current;
      if (!s || !paintBone || !bake) return null;
      const hit = s.hit(o, d);
      if (!hit) return null;
      const parts = s.dab(hit.point, paintBone, { ...brush, mode }, eye);
      for (const pi of parts) stage?.updateHeat(pi, heatUvs([bake.parts[pi]], s.weights, s.table, paintBone)[0], s.streams(pi));
      return hit.point;
    },
    end: () => {
      painting.current = false;
      const s = session.current, prev = characterRef.current?.rig;
      session.current = null;
      if (!s || !prev || !bake) return;
      const patch = s.patch();
      if (!patch) return;
      const tableChanged = !prev.weights || prev.weights.bones.join(',') !== s.table.join(',');
      history.recordWeights('Paint the weights', [patch], s.fresh || tableChanged ? prev : undefined);
      setWeights(s.weights);
      if (s.fresh || tableChanged || prev.state !== 'bound') putRig({ ...prev, state: 'bound', weights: { bakeKey: bake.key, bones: s.table } });
      setTick(x => x + 1);
    },
    pickBone: (o, d) => {
      const s = sessionNow();
      const hit = s?.hit(o, d);
      const id = hit ? s!.boneAt(hit.weld) : null;
      if (id) setSelected(id);
    },
  };

  const value: RigUiState = {
    available, active, setActive, rig, bake, busy, editRig, name: p.character?.name ?? 'The character',
    bound, making: !!jobRef.current, makeWeights: () => void makeWeights(), cancelWeights,
    testing, setTesting, testLength: romClip?.samplers[0]?.input.at(-1) ?? 0,
    weightsTool: tool === 'weights', setWeightsTool, brush, setBrush, paintBone, downloadGlb: () => void downloadGlb(),
    selected, setSelected, centre, setCentre, tool, placing, setReplacing, markerTool, setMarkerTool,
    fit, chooseTemplate, startOver,
    setFingers: (n: FingerCount) => editRig(r => ({ ...r, fingers: n }), 'Fingers'),
    setMirror: (on: boolean) => editRig(r => ({ ...r, mirror: on }), 'Mirror the markers'),
    removeSelected,
    rename: (id, name) => editRig(r => renameBone(r, id, name), 'Rename the bone'),
    reparent: (id, parent) => editRig(r => reparent(r, id, parent), 'Change the parent'),
    mirror: id => editRig(r => mirrorChain(r, id), 'Mirror the chain'),
  };

  const overlay = (
    <RigLayer instance={p.instance} bus={p.bus} viewportRef={p.viewportRef} tool={tool} query={query}
              bones={rig?.bones ?? []} markers={rig?.markers ?? {}} placing={placing}
              selected={selected} setSelected={setSelected} centre={centre}
              onPlace={placeMarker}
              onMove={(id, head, subtree) => editRig(r => moveJoint(r, id, head, subtree), subtree ? 'Move the bones' : 'Move the joint')}
              onGrow={growFrom}
              onMissed={() => toast.info('Click on the model itself: the marker goes inside it, under the pointer.')} />
  );
  const shortName = (id: string | null) => (id ? rig?.bones.find(b => b.id === id)?.name.replace(/^.*[:|]/, '') ?? null : null);
  const brushOverlay = (
    <WeightBrushLayer instance={p.instance} bus={p.bus} viewportRef={p.viewportRef} active={tool === 'weights'} brush={brush}
                      boneLabel={shortName(paintBone)} host={brushHost} />
  );

  const hint = !active || !rig ? null
    : busy ? `${busy}…`
    : testing ? 'Test motion: the figure bends as its weights make it · Rig ▸ Test motion ▸ Rest shows the skeleton again'
    : rig.state === 'pending' && !rig.template ? 'Rig ▸ Model: stand the model up, facing you; then Rig ▸ Skeleton makes its bones'
    : tool === 'markers' ? (placing ? 'Click on the model to place the marker · drag a placed marker to move it · orbit to see it from the side'
      : 'Every marker is placed: Rig ▸ Skeleton ▸ Make the skeleton')
    : tool === 'weights' ? `Painting ${shortName(paintBone) ?? 'a bone'} · drag to add weight · Ctrl-drag takes it away · Shift-drag smooths · Alt-click picks the bone there · [ ] size · V bones`
    : tool === 'bones' ? 'Drag a joint to move it · Shift-drag moves what hangs from it · Ctrl-drag grows a bone · Delete removes the picked one'
    : null;

  // The export reads the latest of these when it runs (a publish runs after a debounce).
  const glbInputs = useRef({ source, bake, rigSkin, joints });
  glbInputs.current = { source, bake, rigSkin, joints };
  const buildGlb = async (): Promise<Uint8Array | null> => {
    const { source: src, bake: bk, rigSkin: rs, joints: js } = glbInputs.current;
    if (!src || !bk || !rs || !js) return null;
    const parsed = src.parse.parsed;
    return writeSkinnedGlb({
      bake: bk, rigSkin: rs, joints: js, files: src.files,
      materials: { json: parsed.materialJson ?? [], textureImages: parsed.textureImages ?? [], images: parsed.images, imageNames: parsed.imageNames,
                   recovered: src.parse.recovered, embedded: parsed.embedded },
    });
  };
  const downloadGlb = async () => {
    const c = characterRef.current;
    try {
      const bytes = await buildGlb();
      if (!bytes || !c) return;
      await downloadAll([{ name: characterModelName(c), mime: 'model/gltf-binary', bytes }]);
    } catch (e) { toast.error(String((e as Error)?.message ?? e), { title: 'Could not write the model' }); }
  };

  /** The private files Rig mode writes: the weights, once there are any (the upload itself is kept as stored). */
  const privateFiles = (): ExportFile[] => {
    const w = weightsRef.current;
    return w && characterRef.current?.rig?.weights ? [{ name: RIG_WEIGHTS_FILE, mime: 'application/octet-stream', bytes: encodeWeights(w) }] : [];
  };

  return {
    available, active, activeRef, setActive, value, overlay: <>{overlay}{brushOverlay}</>, hint, privateFiles, weightsVersion, buildGlb,
    undo: { undo: () => step('undo'), redo: () => step('redo'), canUndo: history.canUndo, canRedo: history.canRedo,
            undoLabel: history.undoLabel, redoLabel: history.redoLabel },
    hotkeys: {
      b: () => setActive(!activeRef.current),
      v: () => setWeightsTool(!weightsTool),
      '[': () => setBrush({ ...brush, radius: Math.max(0.005, brush.radius / 1.2) }),
      ']': () => setBrush({ ...brush, radius: Math.min(1, brush.radius * 1.2) }),
      delete: removeSelected,
      backspace: removeSelected,
      escape: () => { if (replacing) setReplacing(null); else if (markerTool && rig?.bones.length) setMarkerTool(false); else if (selected) setSelected(null); else setActive(false); },
    },
  };
}
