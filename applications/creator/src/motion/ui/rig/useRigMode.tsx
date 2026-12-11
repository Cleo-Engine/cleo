import { useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode, type RefObject } from 'react';
import { Loader, type CleoEngine, type Material } from 'cleo';
import { toast } from '@cleo/app-kit/feedback/toastStore';
import { parseRiggedDescriptors, type RiggedParse } from '../../../core/riggedImport';
import type { CharacterDoc } from '../../character';
import type { MotionRig } from '../../motionRig';
import { bakeParts, type RigBake } from '../../rig/bake';
import { fitHumanoid, markersComplete, mirrorMarker } from '../../rig/fitTemplate';
import { meshQuery, type MeshQuery } from '../../rig/meshQuery';
import { nearestWeights, type JointStreams } from '../../rig/nearestWeights';
import { MARKERS, RIG_WEIGHTS_FILE, type CharacterRig, type FingerCount, type MarkerId, type RigTemplate, type Vec3 } from '../../rig/rigDoc';
import { RigHistory } from '../../rig/rigHistory';
import { addBone, deleteBone, mirrorChain, moveJoint, renameBone, reparent } from '../../rig/skeletonEdit';
import { buildRigSkin, type RigSkin } from '../../rig/skinFromRig';
import type { MotionStage } from '../motionStage';
import type { RigUiState } from './rigContext';
import { RigLayer, type RigTool } from './RigLayer';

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
}

interface Source { files: File[]; parse: RiggedParse; materials: Material[] }

const CENTRE_KEY = 'cleo_creator_rig_centre';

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
  useEffect(() => {
    setSource(null);
    if (!available || !p.charFiles) return;
    let alive = true;
    const files = p.charFiles.filter(f => f.name !== RIG_WEIGHTS_FILE);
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
  const joints = useMemo<JointStreams[] | null>(() => (rigSkin && bake ? nearestWeights(bake.parts, rigSkin.segments) : null), [rigSkin, bake]);

  // --- What the stage shows ---
  const shownBake = useRef<string | null>(null);
  useEffect(() => {
    const s = p.stageRef.current;
    if (!s || !bake || !source || !rig) return;
    const r = s.loadRigging({
      parts: bake.parts, materials: source.materials, min: bake.min, max: bake.max,
      ...(rigSkin && joints ? { skin: rigSkin.skin, joints } : {}),
    });
    const reframe = shownBake.current !== `${p.subject}|${bake.key}`;
    shownBake.current = `${p.subject}|${bake.key}`;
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
    if (!current) return;
    const s = dir === 'undo' ? history.undoStep(current) : history.redoStep(current);
    if (s?.rig) putRig(s.rig);
    setTick(x => x + 1);
  };

  // --- The skeleton tools ---
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => { if (selected && !rig?.bones.some(b => b.id === selected)) setSelected(null); }, [bonesKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const [centre, setCentreState] = useState(() => localStorage.getItem(CENTRE_KEY) !== '0');
  const setCentre = (on: boolean) => { setCentreState(on); try { localStorage.setItem(CENTRE_KEY, on ? '1' : '0'); } catch { /* quota */ } };
  const [markerTool, setMarkerTool] = useState(false);
  /** A marker asked for again from the Rig tab, ahead of the order. */
  const [replacing, setReplacing] = useState<MarkerId | null>(null);
  const humanoid = rig?.template === 'humanoid';
  const tool: RigTool = !active || !rig || !bake ? 'off'
    : humanoid && (!rig.bones.length || markerTool) ? 'markers'
    : rig.bones.length ? 'bones' : 'off';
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

  const value: RigUiState = {
    available, active, setActive, rig, bake, busy, editRig, name: p.character?.name ?? 'The character',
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

  const hint = !active || !rig ? null
    : busy ? `${busy}…`
    : rig.state === 'pending' && !rig.template ? 'Rig ▸ Model: stand the model up, facing you; then Rig ▸ Skeleton makes its bones'
    : tool === 'markers' ? (placing ? 'Click on the model to place the marker · drag a placed marker to move it · orbit to see it from the side'
      : 'Every marker is placed: Rig ▸ Skeleton ▸ Make the skeleton')
    : tool === 'bones' ? 'Drag a joint to move it · Shift-drag moves what hangs from it · Ctrl-drag grows a bone · Delete removes the picked one'
    : null;

  return {
    available, active, activeRef, setActive, value, overlay, hint,
    undo: { undo: () => step('undo'), redo: () => step('redo'), canUndo: history.canUndo, canRedo: history.canRedo,
            undoLabel: history.undoLabel, redoLabel: history.redoLabel },
    hotkeys: {
      b: () => setActive(!activeRef.current),
      delete: removeSelected,
      backspace: removeSelected,
      escape: () => { if (replacing) setReplacing(null); else if (markerTool && rig?.bones.length) setMarkerTool(false); else if (selected) setSelected(null); else setActive(false); },
    },
  };
}
