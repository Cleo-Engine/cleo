import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BoneIcon, Button, DocScope, HomeIcon, LinkIcon, SegmentedControl, Select } from '@cleo/app-kit/ui';
import { MoveIcon, RotateIcon } from '@cleo/app-kit/gizmo/GizmoModeControls';
import { toast } from '@cleo/app-kit/feedback/toastStore';
import { promptDialog } from '@cleo/app-kit/feedback/dialogStore';
import { getCreatorAsset, listCreatorAssets, newCreatorAssetId, putCreatorFile, type CreatorAssetMeta, type CreatorFile } from '@cleo/app-kit/creatorLibrary';
import type { vec3 } from 'gl-matrix';
import { useCreatorEngine } from '../../app/CreatorEngine';
import { creatorZoomContext } from '../../app/zoomPick';
import { CreatorWorkspace, ViewportOverlay } from '../../app/workspace';
import { downloadAll } from '../../core/download';
import { useCreatorAsset, writeCreatorAsset } from '../../core/useCreatorAsset';
import { subscribeOpen, takeOpen } from '../../core/creatorOpen';
import { MaterialPanel } from './MaterialPanel';
import { useCharacterMaterials } from './useCharacterMaterials';
import { useCharacterWrinkles } from './useCharacterWrinkles';
import { useStudioSource } from './useStudioSource';
import { characterShown } from '../../core/importTask';
import { useStageCapture } from '../../core/stageCapture';
import { useGeneration } from '../../core/useGeneration';
import { addCharacterFiles, addVideoFile } from '../../core/creatorImports';
import { RIGGED_ACCEPT } from '../../core/riggedImport';
import { VIDEO_ACCEPT } from '../reference/videoImport';
import { frameBox, installOrbitCamera } from '../../fx/ui/fxPreview';
import { bakeMotion, bakePose, poseFromClip, type BakedClip } from '../bakeMotion';
import { characterModelName, exportCharacter, normaliseCharacter, type CharacterDoc } from '../character';
import type { ExportFile } from '../../core/generator';
import type { Animation } from 'cleo/animation/animatedModel';
import { exportMotion, fileStem } from '../exportMotion';
import { writeAnimatedGlb } from '../export/animatedGlb';
import { DEFAULT_MOTION, LIMB_CHAINS, motionDuration, normaliseMotion, type Limb, type MotionDoc, type MotionPose } from '../motionDoc';
import { MotionTransport, motionClipTime, type TransportState } from '../reference/transport';
import { referenceSpan, timelineFrames, videoTimeOf, showsVideoAt, type FrameGrid } from '../reference/referenceDoc';
import { loadSavedPresets, type BlendPreset } from '../blendCurve';
import { defaultParts } from '../parts';
import { exportPoseAsset, poseAssetDoc, poseFromAsset, poseLibrary, refreshPoseRefs, usesPoseAsset, type PoseLibraryEntry } from '../poseAsset';
import { MotionCtx, type MotionState, type View } from './motionContext';
import { TimelinePanel } from './TimelinePanel';
import { PartsPanel } from './PartsPanel';
import { PoseGizmos, type PoseGizmoMode } from './PoseGizmos';
import { PosePanel } from './PosePanel';
import { LibraryPanel } from './LibraryPanel';
import { FeelPanel } from './FeelPanel';
import { ReferencePanel } from './ReferencePanel';
import { FacePanel } from './FacePanel';
import { FacePicture } from './FacePicture';
import { PuppetLayer, pinnedHandles, type DragEnd, type PuppetScreen } from './PuppetLayer';
import { TrackOverlay } from './TrackOverlay';
import { VideoMapPane, type PaneFrame } from './VideoMapPane';
import { MapConnectors } from './MapConnectors';
import { MapToolbar } from './MapToolbar';
import { useMotionLinks } from './useMotionLinks';
import { DropOutline, HintStrip, HipsPrompt, MotionStart, StudioChangedBar, useViewportDrop } from './ViewportBits';
import { MainViewBox, useStagePanes, type StagePanes } from './stagePanes';
import { PaneFrames, PaneLayoutSelect } from '@cleo/app-kit/viewportPanes/ViewportPanes';
import { useReferenceTools } from './useReferenceTools';
import { MotionHistory, type HistorySide, type HistoryStep } from './motionHistory';
import type { MotionRig } from '../motionRig';
import { dragHips, puppetHandles, resetHandle, togglePin, type PuppetHandle } from '../puppet';
import { frameTolerance, keyAt, keyBefore, poseAtTime, prepareEdit, stillClip, withPose } from '../playheadEdit';
import { FIGURE_PICKS, FIGURE_PROMPTS, slotsFromPicks, type FigurePick } from '../humanoidDetect';
import { DEFAULT_MOTION_STAGE, MANNEQUIN_URL, MotionStage, type MotionStageSettings } from './motionStage';
import { homeOrbit } from './homeView';
import { RigCtx } from './rig/rigContext';
import { RigPanel } from './rig/RigPanel';
import { useRigMode } from './rig/useRigMode';
import { RIG_WEIGHTS_FILE } from '../rig/rigDoc';
import { useFaceSource } from './useFaceSource';

// Motion Creator: a character animated like an action figure. Pick the character (the mannequin, or any
// rigged model dropped on the viewport), lay a reference video over the view if there is one, then move the
// playhead to a frame and pull the figure's joints into the pose: every bone keeps its length, elbows and
// knees bend the way they bend (puppet.ts), and the pose stays where it is let go -- as a KEY at that frame
// (playheadEdit.ts). Between keys the Creator blends, with overlapping action and a little life, and the
// result goes to Studio as an ordinary `.anim`, retargetable onto every humanoid there.
//
// One view: the figure always shows the frame under the playhead -- a key's exact pose, the motion's blend
// between keys, the whole motion while it plays (or, from the Library tab, one of the character's own clips).
// Every edit is one undoable step (Ctrl+Z).
//
// Layout (app/workspace.tsx): the viewport with the figure's handles over the video; the Pose, Video,
// Library, Feel and Parts tabs on the right; the Timeline under the viewport beside Assets and Console.

const DOC_KEY = 'cleo_creator_motion_doc_v1';
const STAGE_KEY = 'cleo_creator_motion_stage_v1';
const GIZMO_KEY = 'cleo_creator_motion_gizmo';
const REBAKE_MS = 90;
/** The timeline runs at least this long, and this far past the last key: room to scrub ahead and pose. */
const MIN_TIMELINE = 2;
const AHEAD = 1;

function load<T>(key: string, fallback: T, read: (raw: unknown) => T): T {
  try { const raw = localStorage.getItem(key); if (raw) return read(JSON.parse(raw)); } catch { /* fall through */ }
  return fallback;
}
const save = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* quota */ } };
const clipLength = (c: BakedClip | null | undefined) => c?.samplers[0]?.input.at(-1) ?? 0;

export function MotionWorkspace() {
  const { instance, scene, camera, sun, bus } = useCreatorEngine();
  const viewportRef = useRef<HTMLDivElement>(null);

  // --- The document, and its undo history ---
  const [doc, setDocState] = useState<MotionDoc>(() => load(DOC_KEY, DEFAULT_MOTION, raw => normaliseMotion(raw as MotionDoc)));
  const docRef = useRef(doc);
  docRef.current = doc;
  const historyRef = useRef<MotionHistory | null>(null);
  const history = historyRef.current ??= new MotionHistory();
  const [, setHistoryTick] = useState(0);
  /** Replace the document without an undo step (a library refresh, a drag's frames after its first). */
  const put = (d: MotionDoc) => { const n = normaliseMotion(d); docRef.current = n; setDocState(n); };
  /** An edit: one undo step (a run under one `key` in quick succession is one step). */
  const edit = (d: MotionDoc, label = 'Edit', key?: string) => {
    history.record(docRef.current, label, key);
    put(d);
    setHistoryTick(x => x + 1);
  };
  // The clip's links ride along with a step that changed them (useMotionLinks); filled once the clip is open.
  const linkSide = useRef<{ now: () => HistorySide | undefined; apply: (s: HistorySide) => void }>({ now: () => undefined, apply: () => {} });
  const step = (s: HistoryStep | null) => {
    if (!s) return;
    put(s.doc);
    if (s.side) linkSide.current.apply(s.side);
    setHistoryTick(x => x + 1);
  };
  const undo = () => step(history.undoStep(docRef.current, linkSide.current.now()));
  const redo = () => step(history.redoStep(docRef.current, linkSide.current.now()));

  const [stageSettings, setStageSettings] = useState<MotionStageSettings>(() => load(STAGE_KEY, DEFAULT_MOTION_STAGE, raw => ({ ...DEFAULT_MOTION_STAGE, ...(raw as object) })));
  const stageSettingsRef = useRef(stageSettings);
  stageSettingsRef.current = stageSettings;
  const [rig, setRig] = useState<MotionRig | null>(null);
  const rigRef = useRef(rig);
  rigRef.current = rig;
  /** The subject the loaded rig is of (null: the mannequin): nothing is written on another subject's skeleton. */
  const [rigSubject, setRigSubject] = useState<string | null | undefined>(undefined);
  const [handleId, setHandleId] = useState<string | null>(null);
  // The viewport's Move / Rotate switch: the gizmo on the picked joint, and what a handle drag does (pull, or turn).
  const [gizmoMode, setGizmoModeState] = useState<PoseGizmoMode>(() => localStorage.getItem(GIZMO_KEY) === 'rotation' ? 'rotation' : 'position');
  const setGizmoMode = (m: PoseGizmoMode) => { setGizmoModeState(m); localStorage.setItem(GIZMO_KEY, m); };
  // Map mode: the figure beside its video, to link joints to points on the frame (useMotionLinks).
  const [mapMode, setMapModeState] = useState(false);
  const mapModeRef = useRef(mapMode);
  mapModeRef.current = mapMode;
  const [view, setViewState] = useState<View>('motion');
  const viewRef = useRef(view);
  viewRef.current = view;
  const [clip, setClip] = useState<BakedClip | null>(null);
  const clipRef = useRef(clip);
  clipRef.current = clip;
  const [time, setTime] = useState(0);
  const [clipTime, setClipTime] = useState(0);
  const transportRef = useRef<MotionTransport | null>(null);
  // Paused on the first frame: the figure is there to be posed, not watched.
  const transport = transportRef.current ??= (() => { const t = new MotionTransport(); t.pause(); return t; })();
  const readTransport = (): TransportState => ({ playing: transport.playing, rate: transport.rate, loop: transport.loop, range: transport.range });
  const [transportState, setTransportState] = useState<TransportState>(readTransport);
  useEffect(() => transport.subscribe(() => setTransportState(readTransport())), [transport]); // eslint-disable-line react-hooks/exhaustive-deps
  const stageRef = useRef<MotionStage | null>(null);
  const orbit = useRef<ReturnType<typeof installOrbitCamera> | null>(null);
  const exportJob = useGeneration({ title: 'Exporting the motion', indeterminate: true });
  const [character, setCharacterState] = useState<CharacterDoc | null>(null);
  /** The files of the character last restored from the library, with its id: shown only while it is the subject. */
  const [charSource, setCharSource] = useState<{ id: string; files: File[] } | null>(null);
  const [sourceClip, setSourceClip] = useState<string | null>(null);
  const [sourceAnimations, setSourceAnimations] = useState<Animation[]>([]);
  const [keyId, setKeyId] = useState<string | null>(null);
  const [partId, setPartId] = useState<string | null>(null);
  const [, setPartsOpen] = useState(false);
  const [savedPresets, setSavedPresets] = useState<BlendPreset[]>(loadSavedPresets);
  const [libraryPick, setLibraryPick] = useState<string | null>(null);
  const focusPanelRef = useRef<((id: string) => void) | null>(null);
  const focusPanel = (id: string) => focusPanelRef.current?.(id);
  /** Bumped whenever the stage shows a character anew: its parts are dressed in its Material assets again. */
  const [dressTick, setDressTick] = useState(0);
  /** The Material asset the Material tab edits. */
  const [editingMaterial, setEditingMaterial] = useState<string | null>(null);

  const subject = doc.characterId ?? null;
  const ready = !!rig && rigSubject === subject;
  // The subject's own files, never the ones of a character it replaced that is still on the stage.
  const charFiles = charSource && charSource.id === subject ? charSource.files : null;
  useEffect(() => { const t = setTimeout(() => save(DOC_KEY, doc), 250); return () => clearTimeout(t); }, [doc]);
  useEffect(() => { save(STAGE_KEY, stageSettings); stageRef.current?.apply(stageSettings); }, [stageSettings]);
  const setView = (v: View) => {
    setViewState(v);
    viewRef.current = v;
    shown.current = { kind: null, ref: null };
    if (v === 'motion') setSourceClip(null);
  };

  // --- The stage, the character and the camera ---
  useEffect(() => {
    if (!instance || !scene) return;
    const s = new MotionStage(instance, scene, sun);
    stageRef.current = s;
    s.apply(stageSettings);
    return () => { s.dispose(); stageRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instance, scene, sun]);
  const wantsCharacter = !!doc.characterId;
  const slotsKey = JSON.stringify(character?.slots ?? null);
  const characterRef = useRef(character);
  characterRef.current = character;
  /** Bumped when what the stage shows is new enough to frame (a character loaded, a model stood up anew). */
  const [frameTick, setFrameTick] = useState(0);
  useEffect(() => {
    const s = stageRef.current;
    if (!s || (wantsCharacter && !charFiles)) return;
    // A character rigged here is shown by Rig mode (useRigMode), from its static model.
    if (charFiles && characterRef.current?.rig) return;
    let alive = true;
    const forSubject = charFiles ? docRef.current.characterId ?? null : null;
    setRig(null);
    s.load(charFiles ?? undefined, charFiles ? character?.slots : undefined).then(r => {
      if (!alive) return;
      setSourceAnimations(s.sourceAnimations());
      setRigSubject(forSubject);
      setRig(r);
      setFrameTick(t => t + 1);
      setDressTick(t => t + 1);
      shown.current = { kind: null, ref: null };
      // An import waiting on its card for the character to show (core/importTask.ts).
      if (forSubject) characterShown(forSubject);
    }).catch(e => {
      const msg = String((e as Error)?.message ?? e);
      if (forSubject) characterShown(forSubject, msg);
      toast.error(msg, { title: charFiles ? 'Could not load the character' : 'Could not load the mannequin' });
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instance, scene, sun, charFiles, wantsCharacter]);
  // The bones the user showed by hand: the same skeleton, slotted again.
  const lastSlots = useRef(slotsKey);
  useEffect(() => {
    if (lastSlots.current === slotsKey) return;
    lastSlots.current = slotsKey;
    const r = stageRef.current?.remap(character?.slots);
    if (r) { setRig(r); setFrameTick(t => t + 1); shown.current = { kind: null, ref: null }; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slotsKey]);
  const handles = useMemo(() => (rig ? puppetHandles(rig) : []), [rig]);

  // Looking through the video's camera ends when the view is framed anew (set once the reference tools exist).
  const leaveLookThrough = useRef<() => void>(() => {});
  /** F / Frame: the figure framed from the side the view looks from now. */
  // The split views (stagePanes.tsx), set below: Frame frames the view being edited.
  const panesRef = useRef<StagePanes | null>(null);
  const frame = () => {
    if (panesRef.current?.frameEditing()) return;
    const o = orbit.current;
    if (!o) return;
    leaveLookThrough.current();
    const b = stageRef.current?.bounds;
    o.frame(b ? frameBox(b.size, o.current().yaw, b.floor) : frameBox([1.26, 1.8, 1.26], o.current().yaw));
  };
  /** Reset camera: back to the front view the stage opens with, the whole figure in it. */
  const resetCamera = () => {
    const o = orbit.current;
    if (!o) return;
    leaveLookThrough.current();
    // Over the hips as the frame shows them: a figure that has walked off is framed where it is.
    const r = rigRef.current, hips = r && r.hips >= 0 ? stageRef.current?.jointWorld().get(r.bones[r.hips].name) : undefined;
    o.frame(homeOrbit(stageRef.current?.bounds, hips ? [hips[0], hips[2]] : null));
  };
  useEffect(() => {
    if (!camera || !instance || !scene) return;
    // Only while it is the view being edited: a split's other pane navigates its own camera.
    orbit.current = installOrbitCamera(camera, homeOrbit(), creatorZoomContext(instance, scene), () => !scene.activeCamera || scene.activeCamera === camera);
    return () => { orbit.current?.restore(); orbit.current = null; };
  }, [camera, instance, scene]);
  useEffect(() => { if (frameTick) frame(); }, [frameTick]); // eslint-disable-line react-hooks/exhaustive-deps

  // --- The saved assets: the motion and its subject (a Character) ---
  const capture = useStageCapture();
  // A new tab: a new motion on the character shown, or on the mannequin (core/useCreatorAsset.tsx tabs).
  const motionTabs = {
    noun: 'motion',
    starts: [
      { id: 'motion', label: 'New motion', group: 'Motion', description: 'An empty motion on the character shown',
        make: () => normaliseMotion({ ...DEFAULT_MOTION, characterId: docRef.current.characterId }) },
      { id: 'mannequin', label: 'New motion on the mannequin', group: 'Motion', make: () => normaliseMotion({ ...DEFAULT_MOTION, characterId: undefined }) },
    ],
  };
  const asset = useCreatorAsset<MotionDoc>('motion', doc, d => put(normaliseMotion(d)), () => {}, capture, { tabs: motionTabs });
  const rigName = character?.name ?? 'Mannequin';
  // Each tab keeps its own undo history while the page is open.
  const histories = useRef(new Map<string, MotionHistory>());
  useEffect(() => {
    const id = asset.active?.id;
    if (!id) return;
    let h = histories.current.get(id);
    if (!h) { h = new MotionHistory(); histories.current.set(id, h); }
    if (historyRef.current === h) return;
    historyRef.current = h;
    setHistoryTick(x => x + 1);
  }, [asset.active?.id]);

  // An opened character's files (its upload, and its weights once rigged here), as the subject's: set in one step with
  // the id they belong to, and only while that character is still the one asked for.
  const restoreCharacter = (files: CreatorFile[], id: string) => {
    if ((docRef.current.characterId ?? null) !== id) return;
    if (!files.length) toast.error('Its model is not in the library: add it again (Assets ▸ + Add ▸ Character…).', { title: 'Could not load the character' });
    setCharSource({ id, files: files.map(f => new File([f.blob], f.name, { type: f.mime })) });
  };
  // The Assets explorer (or an import) opening a character makes it the subject, through the one path that loads it.
  const charAsset = useCreatorAsset<CharacterDoc | null>('character', character, d => setCharacterState(normaliseCharacter(d)), restoreCharacter, capture,
    { onExternalOpen: id => chooseSubject(id) });
  const setCharacter = (c: CharacterDoc) => setCharacterState(normaliseCharacter(c));
  // Rig mode: a character whose model came in static gets its skeleton and weights (rig/, ./rig/).
  const rigMode = useRigMode({
    character, setCharacter: c => setCharacter(c), charFiles, subject, stageRef, focusPanel, instance, bus, viewportRef,
    onActivate: () => { setMapMode(false); setMapping(false); },
    frontView: () => {
      const o = orbit.current, b = stageRef.current?.bounds;
      if (o && b) o.frame({ ...frameBox(b.size, 180, b.floor), pitch: 3 });
    },
    onLoaded: (r, forSubject, reframe) => {
      if (forSubject) characterShown(forSubject);
      setDressTick(t => t + 1);
      setSourceAnimations([]);
      setRigSubject(forSubject);
      setRig(r);
      if (reframe) setFrameTick(t => t + 1);
      shown.current = { kind: null, ref: null };
    },
  });
  // The character's Material assets on its parts, and the Material tab's edits (useCharacterMaterials.ts).
  const materials = useCharacterMaterials(stageRef, character, dressTick);
  // Its wrinkles on the stage, and the Face tab's Wrinkles section (useCharacterWrinkles.ts).
  const wrinkleSubject = character && charAsset.active?.id === subject ? subject : null;
  const wrinkles = useCharacterWrinkles(stageRef, character, wrinkleSubject, charFiles, dressTick, materials.worn, c => setCharacter(c));
  // A character made from a Studio model: updated from it when it changes there (useStudioSource.ts). The new file
  // replaces the old one in the library and on the stage at once.
  const studioSource = useStudioSource(character, wrinkleSubject, async (file, next) => {
    const id = wrinkleSubject;
    if (!id) return;
    await putCreatorFile(id, { name: file.name, mime: file.type || 'model/gltf-binary', blob: file }, { private: true });
    setCharSource(prev => (prev && prev.id === id ? { id, files: [...prev.files.filter(f => f.name !== file.name), file] } : prev));
    setCharacter(next);
  });
  const assignMaterial = (materialName: string, assetId: string | null) => {
    const c = characterRef.current;
    if (!c) return;
    const next = { ...(c.materials ?? {}) };
    if (assetId) next[materialName] = assetId; else delete next[materialName];
    setCharacter({ ...c, materials: next });
  };
  // A Material asset opened from the Assets explorer: the Material tab, on it.
  useEffect(() => {
    const take = () => {
      const id = takeOpen('material');
      if (!id) return;
      setEditingMaterial(id);
      focusPanel('material');
    };
    take();
    return subscribeOpen(take);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /** Animate the mannequin (null) or a library Character: the document says so, and the effect below loads it. */
  const chooseSubject = (id: string | null) => {
    const d = docRef.current;
    if ((d.characterId ?? null) === id) return;
    setSourceClip(null);
    setMapping(false);
    if (viewRef.current === 'clip') setView('motion');
    edit({ ...d, characterId: id ?? undefined }, id ? 'Choose the character' : 'Use the mannequin');
  };
  // The one place a subject is loaded: whatever set it (a reload, the character list, an import, the Assets explorer,
  // a motion opened, an undo), its asset is opened and its files restored here.
  const openedSubject = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (openedSubject.current === subject) return;
    openedSubject.current = subject;
    if (!subject) { setCharacterState(null); setCharSource(null); }
    void charAsset.open(subject);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subject]);
  // A motion made for a character that is no longer in the library plays on the mannequin.
  useEffect(() => {
    const id = doc.characterId;
    if (!id) return;
    let alive = true;
    void getCreatorAsset(id).then(m => {
      if (!alive || (m && !m.deleted) || docRef.current.characterId !== id) return;
      toast.info('The character this motion was made for is not in the library: it plays on the mannequin.');
      chooseSubject(null);
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.characterId]);
  // Its clips (and its mapping) follow every edit to Studio: only the subject's, once its own files are loaded, never
  // with what belongs to the character it replaced. Its upload is kept as stored, never sent again.
  useEffect(() => {
    const s = stageRef.current;
    if (!character || !charAsset.active || charAsset.active.id !== subject || !charFiles) return;
    const originals = charFiles.map(f => f.name).filter(n => n !== RIG_WEIGHTS_FILE);
    if (character.rig) {
      // Rigged here: the document on every edit (how it stands, its bones), Studio's files once it is bound -- the
      // clips' skeleton, and the skinned model itself (made when the publish runs, rig/skinnedGlb.ts).
      const bound = character.rig.state === 'bound' && !!rig && !!s?.skin && ready;
      const privateFiles = rigMode.privateFiles();
      if (!bound) { charAsset.publish({ from: character, files: wrinkles.files(), privateFiles, keepPrivateFiles: originals, keepFiles: wrinkles.keepFiles() }); return; }
      const skin = s!.skin, model = characterModelName(character), r = rig!;
      charAsset.publish({
        from: character, files: [], privateFiles, keepPrivateFiles: originals, keepFiles: wrinkles.keepFiles(),
        build: async () => {
          const glb = await rigMode.buildGlb();
          return {
            files: [...exportCharacter(character, r, skin as any, [], glb ? { model } : {}),
                    ...(glb ? [{ name: model, mime: 'model/gltf-binary', bytes: glb }] : []), ...wrinkles.files()],
            privateFiles: rigMode.privateFiles(),
          };
        },
      });
      return;
    }
    if (!rig || !s?.skin || !ready) return;
    charAsset.publish({ from: character, files: [...exportCharacter(character, rig, s.skin as any, sourceAnimations, { source: originals }), ...wrinkles.files()],
                        keepPrivateFiles: originals, keepFiles: wrinkles.keepFiles() });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [character, rig, ready, rigMode.weightsVersion, charSource, charAsset.active?.id, wrinkles.version]);

  // --- Show me the figure: the user names the joints the rig's names and shape did not give ---
  const [mapping, setMappingState] = useState(false);
  const [picks, setPicks] = useState<Partial<Record<FigurePick, number>>>({});
  const setMapping = (on: boolean) => { setMappingState(on); setPicks({}); };
  const nextPick = FIGURE_PICKS.find(p => picks[p] === undefined);
  const pickJoint = (bone: number) => {
    if (!nextPick || !rig || !character) return;
    const all = { ...picks, [nextPick]: bone };
    const rest = FIGURE_PICKS.find(p => all[p] === undefined);
    if (rest) { setPicks(all); return; }
    const slots = slotsFromPicks(rig.bones, rig.restModel.pos, all as Record<FigurePick, number>);
    setCharacter({ ...character, slots });
    setMapping(false);
    toast.success(`Got it: ${character.name}’s hips, head, hands and feet. Pose away.`);
  };
  const clearMapping = () => { if (character) { const { slots: _, ...rest } = character; setCharacter(rest); } };

  // --- Library poses (Pose assets for this subject) ---
  /** Assets written here that the library listing has not caught up with yet. */
  const justMade = useRef(new Map<string, PoseLibraryEntry>());
  const poseLib = useCreatorAsset<null>('pose', null, () => {}, undefined, capture, {
    onExternalOpen: id => void openPoseAsset(id),
  });
  const library = useMemo(() => {
    const lib = poseLibrary(poseLib.assets);
    for (const [id, e] of justMade.current) { if (lib.has(id)) justMade.current.delete(id); else lib.set(id, e); }
    return lib;
  }, [poseLib.assets]);
  const libraryPoses = useMemo(() => [...library.values()].filter(e => (e.doc.characterId ?? null) === subject), [library, subject]);
  // The motion's linked poses follow the library (on open, and whenever it changes); a deleted asset's copy stays.
  useEffect(() => {
    if (!poseLib.loaded) return;
    const next = refreshPoseRefs(docRef.current, library);
    if (next !== docRef.current) put(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [library, poseLib.loaded, doc]);
  /** The Assets explorer opened a Pose asset: its subject, and the Library tab with it picked. */
  const openPoseAsset = async (id: string) => {
    const meta = await getCreatorAsset(id);
    if (!meta || meta.deleted) return;
    const cid = (meta.doc as { characterId?: string } | null)?.characterId ?? null;
    if (cid !== (docRef.current.characterId ?? null)) chooseSubject(cid);
    setLibraryPick(id);
    focusPanel('library');
  };
  /**
   * A pose asset was written: the other motions on this subject that use it are re-baked and re-published
   * now (on the skeleton loaded here); motions on other subjects catch up when they are next opened.
   */
  const republishDependents = async (meta: CreatorAssetMeta) => {
    const skin = stageRef.current?.skin;
    if (!rig || !skin || !ready) return;
    const all = await listCreatorAssets();
    const lib = poseLibrary(all.filter(a => a.kind === 'pose' && !a.deleted));
    if ((lib.get(meta.id)?.doc.characterId ?? null) !== subject) return;
    for (const m of all) {
      if (m.kind !== 'motion' || m.deleted || m.id === asset.active?.id) continue;
      const md = normaliseMotion(m.doc as MotionDoc);
      if ((md.characterId ?? null) !== subject || !usesPoseAsset(md, meta.id)) continue;
      const next = refreshPoseRefs(md, lib);
      if (next === md) continue;
      try {
        await writeCreatorAsset({ id: m.id, kind: 'motion', name: m.name, doc: next, files: exportMotion(next, bakeMotion(rig, next), skin as any, rigName, m.name) });
      } catch (e) { console.error(e); }
    }
  };
  // A character's old pose library (kept in its document) becomes Pose assets, once, on open.
  const migrated = useRef(new Set<string>());
  useEffect(() => {
    const id = charAsset.active?.id, skin = stageRef.current?.skin;
    if (!character?.poses.length || !id || !rig || !skin || !ready || subject !== id || migrated.current.has(id)) return;
    migrated.current.add(id);
    const { poses, name: charName } = character;
    void (async () => {
      for (const p of poses) {
        const assetId = newCreatorAssetId('pose');
        const pd = poseAssetDoc(p, p.name, id);
        await writeCreatorAsset({ id: assetId, kind: 'pose', name: p.name, doc: pd, files: exportPoseAsset(pd, p.name, assetId, rig, skin as any, charName) });
      }
      setCharacterState(c => (c ? normaliseCharacter({ ...c, poses: [] }) : c));
      toast.success(`${charName}’s ${poses.length} saved pose${poses.length === 1 ? ' is a Pose asset' : 's are Pose assets'} now, in Assets ▸ /Poses.`);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [character, charAsset.active?.id, rig, ready]);

  // A motion with no parts gets the body, arms and legs when it is opened (they change nothing until edited).
  const seededFor = useRef<string | null>(null);
  useEffect(() => {
    const key = asset.active?.id ?? 'scratch';
    if (!rig || !ready || seededFor.current === key) return;
    seededFor.current = key;
    if (!docRef.current.parts.length) put({ ...docRef.current, parts: defaultParts(rig) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rig, ready, asset.active?.id]);

  // --- The bake: on every edit, the whole motion (played, published) ---
  useEffect(() => {
    if (!rig) return;
    const t = setTimeout(() => {
      try {
        const motion = bakeMotion(rig, doc);
        setClip(motion);
        clipRef.current = motion;
        const skin = stageRef.current?.skin;
        if (asset.active && skin && ready) asset.publish({ from: doc, files: exportMotion(doc, motion, skin as any, rigName, asset.name) });
      } catch (e) {
        console.error(e);
        toast.error(String((e as Error)?.message ?? e), { title: 'Bake failed' });
      }
    }, REBAKE_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rig, doc, asset.name]);

  // --- The transport, and the timeline's length ---
  const tools = useReferenceTools({ instance, camera, doc, docRef, setDoc: edit, rig, stageRef, orbit, transport, clipRef, stageSettings, view, mapMode });
  // Several views of the figure: not in Map mode, nor while looking through the video's camera.
  const panes = useStagePanes({ instance, scene, camera, viewportRef, allowed: !mapMode && !tools.lookThrough, bounds: () => stageRef.current?.bounds });
  panesRef.current = panes;
  const { reference, referenceRef } = tools;
  const face = useFaceSource(doc, docRef, edit, stageSettings.refProxy);
  const faceRef = useRef(face);
  faceRef.current = face;
  leaveLookThrough.current = () => { if (tools.lookThrough) tools.setLookThrough(false); };
  linkSide.current = {
    now: () => (referenceRef.current.videoId ? { videoId: referenceRef.current.videoId, tracks: referenceRef.current.tracks } : undefined),
    apply: side => { if (side.videoId === referenceRef.current.videoId) referenceRef.current.setTracks(side.tracks); },
  };
  const lastKey = motionDuration(doc);
  const timelineEnd = Math.max(MIN_TIMELINE, lastKey + AHEAD, clipLength(clip), doc.reference ? referenceSpan(doc.reference).end : 0);
  const grid = useMemo<FrameGrid>(() => {
    const ref = doc.reference;
    if (ref && reference.timestamps && stageSettings.refSnap) {
      const frames = timelineFrames(ref, reference.timestamps);
      if (frames.length > 1) return { frames };
    }
    return { fps: doc.fps };
  }, [doc.reference, doc.fps, reference.timestamps, stageSettings.refSnap]);
  transport.grid = grid;
  transport.end = timelineEnd;
  const tolerance = (d: MotionDoc) => frameTolerance(d, 'frames' in grid && reference.video ? 1 / Math.max(1, reference.video.fps * (d.reference?.speed ?? 1)) : undefined);

  // --- What the figure shows, every frame ---
  //   playing       the whole motion, seeked to the transport
  //   on a key      that key's pose exactly
  //   between keys  the still blend (no overlap or life): what posing there would start from
  //   dragging      whatever the drag shows (showPoseNow)
  const shown = useRef<{ kind: 'play' | 'pose' | 'still' | null; ref: unknown }>({ kind: null, ref: null });
  const seekedAt = useRef(NaN);
  const reseek = useRef(0);
  const dragging = useRef(false);
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    stage.onTick = dt => {
      const v = viewRef.current, r = rigRef.current;
      if (v === 'motion') {
        transport.advance(dt);
        if (r && !dragging.current && !rigMode.activeRef.current) {
          const d = docRef.current, t = transport.time;
          const show = (kind: 'play' | 'pose' | 'still', ref: unknown, c: BakedClip, loop: boolean) => {
            if (shown.current.kind === kind && shown.current.ref === ref) return false;
            stage.show(c, loop, 0);
            shown.current = { kind, ref };
            seekedAt.current = NaN;
            // The animator's state machine re-enters a clip just put on it at its next update (from 0): seek
            // again for a few frames, until it holds.
            reseek.current = 3;
            return true;
          };
          const seek = (c: BakedClip) => {
            const ct = motionClipTime(t, clipLength(c), d.loop);
            if (reseek.current > 0 || Math.abs(ct - seekedAt.current) > 1e-6) {
              stage.seek(ct);
              seekedAt.current = ct;
              if (reseek.current > 0) reseek.current--;
            }
          };
          if (transport.playing) {
            const c = clipRef.current;
            if (c) { show('play', c, c, true); seek(c); }
          } else {
            const k = keyAt(d, transport.snap(t), tolerance(d));
            // A key's pose, held -- unless the motion carries a face, which only the motion's own bake plays.
            const p = k && !d.face ? d.poses.find(x => x.id === k.poseId) : undefined;
            if (p) show('pose', p, bakePose(r, p), false);
            else {
              const c = stillClip(r, d);
              show('still', c, c, true);
              seek(c);
            }
          }
        }
      }
      // The video shows the frame of the same moment.
      const st = stageSettingsRef.current;
      // Face ▸ Live: the camera's face drives the character's, this frame (over what the motion's curves say).
      const live = faceRef.current.live.face;
      if (live?.active) {
        const controls = stageRef.current?.faceNode?.controls;
        if (controls) for (const [name, value] of live.processor.values) controls.set(name, value);
      }
      // The face video shows its frame of the same moment too (beside the head, FacePicture.tsx), with its sound.
      const fref = docRef.current.faceReference, fplayer = faceRef.current.reference.player;
      if (fplayer && fref) {
        const ft = transport.time;
        const fvt = v !== 'clip' && st.facePicture && showsVideoAt(fref, ft) ? videoTimeOf(fref, ft) : null;
        const frate = v === 'motion' && transport.playing ? transport.rate * fref.speed : 0;
        fplayer.show(fvt, frate);
        fplayer.sound(fvt, frate, !st.faceSound);
      }
      const ref = docRef.current.reference, player = referenceRef.current.player;
      if (!player || !ref) return;
      const t = transport.time;
      const vt = v !== 'clip' && (st.refMode !== 'off' || mapModeRef.current) && showsVideoAt(ref, t) ? videoTimeOf(ref, t) : null;
      const rate = v === 'motion' && transport.playing ? transport.rate * ref.speed : 0;
      player.show(vt, rate);
      player.sound(vt, rate, !st.refSound);
    };
    return () => { stage.onTick = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rig, transport]);
  // Edits re-show the figure (a key's pose, the blend) on the next frame.
  useEffect(() => { shown.current = { kind: null, ref: null }; }, [doc, rig]);

  // The playhead, for the readouts and the panels (the timeline reads it per frame).
  useEffect(() => {
    const id = setInterval(() => {
      setTime(transport.time);
      if (viewRef.current === 'clip') setClipTime(stageRef.current?.time() ?? 0);
    }, 100);
    return () => clearInterval(id);
  }, [transport]);
  const stageTime = useCallback(() => transport.time, [transport]);
  const scrub = (t: number) => {
    if (viewRef.current === 'clip') setView('motion');
    transport.pause();
    transport.seek(t);
    setTime(transport.time);
  };
  const togglePlay = () => {
    if (viewRef.current === 'clip') {
      const s = stageRef.current;
      if (s?.playing()) s.pause(); else s?.play();
      return;
    }
    transport.toggle();
  };
  const stepFrames = (n: number) => {
    if (viewRef.current === 'clip') setView('motion');
    transport.step(n);
    setTime(transport.time);
  };
  const toStart = () => { if (viewRef.current === 'clip') setView('motion'); transport.toStart(); setTime(transport.time); };
  const toEnd = () => { if (viewRef.current === 'clip') setView('motion'); transport.toEnd(); setTime(transport.time); };
  /** J / K / L: play backwards (faster each press), stop, play forwards (faster each press). */
  const shuttle = (dir: -1 | 0 | 1) => {
    if (viewRef.current === 'clip') setView('motion');
    if (dir === 0) { transport.pause(); transport.setRate(1); return; }
    const r = transport.rate;
    transport.setRate(transport.playing && Math.sign(r) === dir ? r * 2 : dir);
    transport.play();
  };

  // --- The frame under the playhead ---
  const snapped = transport.snap(time);
  const frameKey = useMemo(() => keyAt(doc, snapped, tolerance(doc)) ?? null, [doc, snapped, grid]); // eslint-disable-line react-hooks/exhaustive-deps
  const framePose = useMemo<MotionPose | null>(() => {
    if (!rig) return null;
    if (frameKey) return doc.poses.find(p => p.id === frameKey.poseId) ?? null;
    try { return poseAtTime(rig, doc, snapped, 'Pose'); } catch { return null; }
  }, [rig, doc, frameKey, snapped]);

  // --- Editing the frame: one session per drag (or per button), one undo step ---
  const session = useRef<{ before: MotionDoc; poseId: string } | null>(null);
  /** Make the frame at the playhead editable (its key, or a key made there) and return its pose. */
  const beginEdit = (label: string, key?: string): MotionPose | null => {
    const r = rigRef.current;
    if (!r) return null;
    if (viewRef.current === 'clip') setView('motion');
    if (transport.playing) transport.pause();
    const t = transport.snap(transport.time);
    transport.seek(t);
    const before = docRef.current;
    const target = prepareEdit(r, before, t, tolerance(before));
    history.record(before, label, key);
    setHistoryTick(x => x + 1);
    if (target.doc !== before) put(target.doc);
    if (target.detachedFrom) {
      const name = library.get(target.detachedFrom)?.name ?? 'the library pose';
      toast.info(`This frame now has its own copy of “${name}”; the library pose is unchanged (Library ▸ Update from this frame changes it).`);
    }
    session.current = { before, poseId: target.poseId };
    setKeyId(target.keyId);
    hideHipsPrompt();
    return target.doc.poses.find(p => p.id === target.poseId) ?? null;
  };
  const commitEdit = (pose: MotionPose) => {
    const s = session.current;
    if (!s) return;
    put(withPose(docRef.current, { ...pose, id: s.poseId }));
  };
  const endEdit = (cancel: boolean) => {
    const s = session.current;
    session.current = null;
    dragging.current = false;
    shown.current = { kind: null, ref: null };
    if (cancel && s) put(s.before);
  };
  /** A whole edit of the frame at once (a button, a key press, a slider step). */
  const editFrame = (label: string, change: (p: MotionPose) => MotionPose, key?: string) => {
    const p = beginEdit(label, key);
    if (!p) return;
    commitEdit(change(p));
    endEdit(false);
  };
  const previewPose = (pose: MotionPose) => {
    const r = rigRef.current;
    dragging.current = true;
    if (r) stageRef.current?.showPoseNow(r, pose);
  };

  // --- The hips: after a drag, were the feet meant to stay? ---
  const [hipsAsk, setHipsAsk] = useState<{ start: MotionPose; target: vec3; poseId: string; choice: 'planted' | 'body' } | null>(null);
  const hideHipsPrompt = () => setHipsAsk(null);
  const onDragEnd = (end: DragEnd) => {
    const poseId = session.current?.poseId;
    endEdit(end.cancelled);
    if (end.cancelled || end.handle.kind !== 'root' || !poseId || !rig) return;
    const st = stageSettingsRef.current;
    if (st.hipsFeet !== 'ask' || !st.keepLengths || st.chain > 0) return;
    const free = (['footL', 'footR'] as Limb[]).some(l => !end.start.ik?.[l] && LIMB_CHAINS[l].every(s => rig.bySlot.has(s)));
    if (free) setHipsAsk({ start: end.start, target: end.target, poseId, choice: 'planted' });
  };
  const chooseFeet = (choice: 'planted' | 'body') => {
    const a = hipsAsk, r = rigRef.current;
    if (!a || !r) return;
    put(withPose(docRef.current, { ...dragHips(r, a.start, a.target, choice), id: a.poseId }));
    setHipsAsk({ ...a, choice });
  };

  // --- Library poses on frames ---
  const applyLibraryPose = (id: string) => {
    const entry = library.get(id);
    if (!entry) return;
    editFrame(`Apply ${entry.name}`, p => poseFromAsset(entry, p.id));
  };
  const writePoseAsset = async (assetId: string, name: string, pose: MotionPose) => {
    const skin = stageRef.current?.skin;
    const pd = poseAssetDoc(pose, name, docRef.current.characterId);
    const files = rig && skin && ready ? exportPoseAsset(pd, name, assetId, rig, skin as any, rigName) : [];
    let thumbnail: string | undefined;
    try { thumbnail = await capture() || undefined; } catch { /* fine */ }
    const meta = await writeCreatorAsset({ id: assetId, kind: 'pose', name, doc: pd, files, thumbnail });
    justMade.current.set(assetId, { id: assetId, name, doc: pd });
    return meta;
  };
  const saveFrameToLibrary = async () => {
    const p = framePose;
    if (!p || !rig) return;
    const name = await promptDialog({
      title: 'Save to the library', defaultValue: p.name === 'Pose' ? `${rigName} pose` : p.name, confirmLabel: 'Save',
      message: 'Every motion on this character can use it.', validate: v => (v.trim() ? null : 'Give the pose a name.'),
    });
    if (!name?.trim()) return;
    const assetId = newCreatorAssetId('pose');
    await writePoseAsset(assetId, name.trim(), p);
    // The frame now uses it (linked).
    editFrame('Save to the library', q => ({ ...q, name: name.trim(), assetId }));
    toast.success(`${name.trim()} is in the library (Library tab, and Assets ▸ /Poses).`);
  };
  const updateLibraryPose = async (id: string) => {
    const entry = library.get(id), p = framePose;
    if (!entry || !p) return;
    const meta = await writePoseAsset(id, entry.name, p);
    editFrame(`Update ${entry.name}`, q => ({ ...q, name: entry.name, assetId: id }));
    if (meta) void republishDependents(meta);
    toast.success(`${entry.name} is the figure at this frame now, in every motion that uses it.`);
  };

  // --- A character's own clips (the Library tab) ---
  const showSourceClip = (source: string) => { transport.pause(); mapModeRef.current = false; setMapModeState(false); setView('clip'); setSourceClip(source); stageRef.current?.playSource(source); };
  const seekSourceClip = (t: number) => { const s = stageRef.current; if (!s) return; s.pause(); s.seek(t); setClipTime(t); };
  const poseFromSourceClip = () => {
    const a = sourceAnimations.find(x => x.name === sourceClip), r = rig;
    if (!r || !a) return;
    const at = stageRef.current?.time() ?? clipTime;
    const name = `${character?.clips.find(c => c.source === sourceClip)?.name ?? sourceClip} @ ${at.toFixed(2)}s`;
    setView('motion');
    editFrame('Pose from the clip', p => ({ ...poseFromClip(r, a, at, name), id: p.id }));
  };

  /** A key at the playhead holding the figure as it is there. */
  const keyFromFrame = () => {
    const d = docRef.current;
    if (keyAt(d, transport.snap(transport.time), tolerance(d))) { toast.info('There is a key at this frame already: drag the figure to change it.'); return; }
    editFrame('Key this frame', p => p);
  };

  // --- Pins and resets from the keyboard and the viewport ---
  const selected: PuppetHandle | null = handles.find(h => h.id === handleId) ?? null;
  const togglePinSelected = () => {
    const h = selected;
    if (!h?.limb || h.kind !== 'tip' || !rig) { if (h) toast.info('Hands and feet can be pinned: pick one first.'); return; }
    editFrame('Pin', p => togglePin(rig, p, h.limb!));
  };
  const resetFromViewport = (h: PuppetHandle) => {
    const r = rig;
    if (!r) return;
    const d = docRef.current;
    const prev = keyBefore(d, transport.snap(transport.time), tolerance(d));
    const prevPose = prev ? d.poses.find(p => p.id === prev.poseId) ?? null : null;
    setHandleId(h.id);
    editFrame('Reset the joint', p => resetHandle(r, p, h, prevPose));
  };

  // --- Map mode: the figure beside its video, linked joint by joint, then fitted to it ---
  const links = useMotionLinks({
    rig, handles, handleId, setHandleId, reference, referenceRef, docRef, transport, tolerance, history,
    onHistory: () => setHistoryTick(x => x + 1), editFrame, edit, framePose, stageRef, stageSettings,
    setCamera: tools.setCamera, setLookThrough: tools.setLookThrough, viewCamera: tools.viewCamera, mapMode,
  });
  const setMapMode = (on: boolean) => {
    if (on && !docRef.current.reference) { toast.info('Link a video first (the toolbar’s video list): Map mode puts the figure beside it.'); return; }
    if (on) {
      if (viewRef.current === 'clip') setView('motion');
      setMapping(false);
      if (rigMode.activeRef.current) rigMode.setActive(false);
      tools.setCalibrating('off'); tools.setPlacingPin(null); tools.setPlacingTrack(false);
    }
    mapModeRef.current = on;
    setMapModeState(on);
  };
  useEffect(() => { if (!doc.reference && mapModeRef.current) { mapModeRef.current = false; setMapModeState(false); } }, [doc.reference]);
  const drawLines = useRef<((sc: PuppetScreen) => void) | null>(null);
  const paneFrame = useRef<PaneFrame | null>(null);

  const onExport = async () => {
    const skin = stageRef.current?.skin;
    if (!rig || !skin) return;
    const files = await exportJob.run(async () => exportMotion(doc, bakeMotion(rig, doc), skin as any, rigName, asset.name));
    if (!files) return;
    await downloadAll(files);
    toast.success(`Exported ${files.map(f => f.name).join(', ')}.`);
  };
  // The character's own files, for a file that carries it: one rigged here is written out first (its skinned
  // .glb, nodes in the skin's order as the stage's), the mannequin is its bundled file.
  const characterFiles = async (): Promise<File[]> => {
    if (character?.rig) {
      const glb = await rigMode.buildGlb();
      if (!glb) throw new Error('The character has no skeleton yet: rig it first (in Rig mode).');
      return [new File([glb as BlobPart], `${fileStem(character.name, 'character')}.glb`)];
    }
    if (charFiles) return charFiles;
    const res = await fetch(MANNEQUIN_URL);
    return [new File([await res.blob()], 'mannequin.gltf')];
  };
  const onExportGlb = async () => {
    if (!rig || !stageRef.current?.skin) return;
    const bytes = await exportJob.run(async () => writeAnimatedGlb({ files: await characterFiles(), clip: bakeMotion(rig, doc, asset.name), fps: doc.fps }));
    if (!bytes) return;
    const name = `${fileStem(asset.name)}.glb`;
    await downloadAll([{ name, mime: 'model/gltf-binary', bytes }]);
    toast.success(`Exported ${name}.`);
  };

  // The context's callbacks read the latest state through this, so they can stay in a memoised value.
  const actions = {
    edit, editFrame, scrub, togglePlay, stepFrames, toStart, toEnd, keyFromFrame, setView, applyLibraryPose,
    saveFrameToLibrary, updateLibraryPose, setCharacter, showSourceClip, seekSourceClip, poseFromSourceClip, focusPanel, setMapping, clearMapping,
    setMapMode, links, onExportGlb,
  };
  const live = useRef(actions);
  live.current = actions;
  const playing = view === 'clip' ? !!stageRef.current?.playing() : transportState.playing;
  const value = useMemo<MotionState>(() => ({
    doc, setDoc: (d, label, key) => live.current.edit(d, label, key), rig, handles, handleId, setHandleId, framePose, frameKey,
    editFrame: (label, change, key) => live.current.editFrame(label, change, key),
    libraryPoses, applyLibraryPose: id => live.current.applyLibraryPose(id), saveFrameToLibrary: () => void live.current.saveFrameToLibrary(),
    updateLibraryPose: id => void live.current.updateLibraryPose(id), libraryPick, setLibraryPick,
    view, setView: v => live.current.setView(v), clip, time, stageTime, scrub: t => live.current.scrub(t),
    playing, togglePlay: () => live.current.togglePlay(),
    transport, transportState, stepFrames: n => live.current.stepFrames(n), toStart: () => live.current.toStart(), toEnd: () => live.current.toEnd(),
    grid, timelineEnd, reference, face, exportGlb: () => void live.current.onExportGlb(), exporting: exportJob.status.running, linkVideo: tools.linkVideo, setReference: tools.setReference,
    keyFromFrame: () => live.current.keyFromFrame(), stage: stageSettings, setStage: setStageSettings,
    gate: tools.gate, viewSize: tools.viewSize, lookThrough: tools.lookThrough, setLookThrough: tools.setLookThrough,
    viewCamera: tools.viewCamera, setCamera: tools.setCamera,
    calibrating: tools.calibrating, setCalibrating: tools.setCalibrating, calibration: tools.calibration, setCalibration: tools.setCalibration, solve: tools.solve,
    placingPin: tools.placingPin, setPlacingPin: tools.setPlacingPin, jointPositions: tools.jointPositions, subjectHeight: tools.subjectHeight,
    analysisView: tools.analysisView, addKeysAtCandidates: tools.addKeysAtCandidates,
    showTracks: tools.showTracks, setShowTracks: tools.setShowTracks, trackPart: tools.trackPart, setTrackPart: tools.setTrackPart,
    linkLabel: part => live.current.links.linkLabel(part), setTrackPartOf: (id, part) => live.current.links.setTrackPartOf(id, part),
    removeTrack: id => live.current.links.removeTrack(id), mapMode, setMapMode: on => live.current.setMapMode(on),
    fitFrame: () => live.current.links.fitFrame(), fitKeys: () => live.current.links.fitKeys(), matchCameraFromLinks: () => live.current.links.matchCameraFromLinks(),
    placingTrack: tools.placingTrack, setPlacingTrack: tools.setPlacingTrack, suggestions: tools.suggestions,
    suggestPoints: tools.suggestPoints, plantFeet: tools.plantFeet,
    keyId, setKeyId, partId, setPartId, setPartsOpen, savedPresets, setSavedPresets,
    character, setCharacter: c => live.current.setCharacter(c), sourceClip, showSourceClip: src => live.current.showSourceClip(src), sourceAnimations,
    clipTime, seekSourceClip: t => live.current.seekSourceClip(t), poseFromSourceClip: () => live.current.poseFromSourceClip(),
    focusPanel: id => live.current.focusPanel(id),
    missingSlots: character && rig ? rig.missing : [], mapping, setMapping: on => live.current.setMapping(on), clearMapping: () => live.current.clearMapping(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [doc, rig, handles, handleId, framePose, frameKey, libraryPoses, libraryPick, view, clip, time, playing, transportState, grid, timelineEnd,
       reference, face, exportJob.status.running, stageSettings, tools.gate, tools.viewSize, tools.lookThrough, tools.calibrating, tools.calibration, tools.solve, tools.placingPin,
       tools.subjectHeight, tools.analysisView, tools.showTracks, tools.trackPart, tools.placingTrack, tools.suggestions,
       keyId, partId, savedPresets, character, sourceClip, sourceAnimations, clipTime, mapping, mapMode]);

  // --- The viewport ---
  const filesOver = useViewportDrop(viewportRef);
  const firstPose = doc.poses.find(p => p.id === doc.keys[0]?.poseId);
  const untouched = doc.keys.length <= 1 && !Object.keys(firstPose?.bones ?? {}).length && !firstPose?.ik;
  const rigging = rigMode.active;
  const hint = rigging ? rigMode.hint
    : !rig ? null
    : mapping || mapMode ? null
    : view === 'clip' ? `Playing ${character?.clips.find(c => c.source === sourceClip)?.name ?? 'a clip'} · Library ▸ Use this frame keeps a frame of it as a key`
    : transportState.playing ? 'Playing · press a joint to stop here and pose this frame'
    : !stageSettings.skeleton ? 'The handles are hidden: Stage ▸ Skeleton shows them'
    : doc.reference && untouched ? 'Scrub to a frame of the video, then drag the figure’s joints onto the actor'
    : gizmoMode === 'rotation' ? (selected
      ? `${selected.label}: drag it to turn the bone above · the rings twist it · Alt-drag pulls it · double-click resets it`
      : 'Rotate: drag a joint to turn the limb at the joint above · Alt-drag pulls it · W moves')
    : selected?.kind === 'tip' ? `${selected.label}: drag it · Alt-drag turns it at the joint above · P pins it · double-click resets it`
    : 'Drag a joint to pose · Alt-drag turns a limb at its joint · double-click resets · drag empty space to orbit';
  // A skeleton made here as Custom is not a humanoid, and is not asked to be one.
  const missing = !!character && !!rig && rig.missing.length > 0 && !rigging && character.rig?.template !== 'custom';
  const puppetOptions = { limits: stageSettings.limits, hipsFeet: stageSettings.hipsFeet === 'body' ? 'body' as const : 'planted' as const,
                          keepLengths: stageSettings.keepLengths, chain: stageSettings.chain };
  const video = reference.video;
  const overlay = (<>
    {/* What belongs to the stage camera's framing, in the main view only (stagePanes.tsx). */}
    <MainViewBox>
    {tools.overlays}
    {/* The face video beside the head (Face ▸ Show), never behind the character. */}
    <FacePicture stage={stageRef} camera={() => camera?.camera ?? null} player={face.reference.player}
                 live={face.live.active ? face.live.face?.video ?? null : null}
                 visible={stageSettings.facePicture && !mapMode && view === 'motion' && !rigging && (!!doc.faceReference || face.live.active)}
                 size={stageSettings.facePictureSize} side={stageSettings.facePictureSide} />
    {tools.showTracks && !mapMode && video && tools.gate && reference.timestamps && view !== 'clip' && (
      <TrackOverlay gate={tools.gate} videoW={video.width} videoH={video.height} player={reference.player} timestamps={reference.timestamps}
                    state={reference.tracks} placing={tools.placingTrack} placingLabel={`Click the ${links.linkLabel(tools.trackPart).toLowerCase()} on this frame`}
                    suggestions={tools.suggestions} allLabels flip={stageSettings.refFlip && stageSettings.refMode === 'over'}
                    labelOf={links.linkLabel} selected={links.selectedTrack}
                    onPlace={(f, x, y) => { links.placeTrack(tools.trackPart, f, x, y); tools.setPlacingTrack(false); tools.dropSuggestion(x, y); }}
                    onSeed={(id, f, x, y) => links.seedTrack(id, f, x, y)} onUnseed={links.unseed} onPick={links.pickTrack} />
    )}
    </MainViewBox>
    <PaneFrames panes={panes} cornerTop='top-10' pane0Title='The main view: the stage camera. The video, looking through its camera, the calibration and the face picture are in this one' />
    {rigMode.overlay}
    <PuppetLayer instance={instance} bus={bus} viewportRef={viewportRef} stage={stageRef} rig={rig} handles={handles}
                 visible={(stageSettings.skeleton || mapMode) && view === 'motion' && !rigging} details={stageSettings.details}
                 rings={mapMode ? links.rings : undefined} onFrame={mapMode ? sc => drawLines.current?.(sc) : undefined}
                 selected={handleId} setSelected={setHandleId}
                 pinned={pinnedHandles(rig, handles, framePose)} playing={transportState.playing}
                 options={puppetOptions} turn={gizmoMode === 'rotation'}
                 onBegin={() => { const p = beginEdit('Pose'); if (p) dragging.current = true; return p; }}
                 onPreview={previewPose} onCommit={commitEdit} onEnd={onDragEnd} onReset={resetFromViewport}
                 mapping={mapping && nextPick ? { prompt: `${FIGURE_PROMPTS[nextPick]} (${FIGURE_PICKS.indexOf(nextPick) + 1} of ${FIGURE_PICKS.length} · Esc stops)`, onPick: pickJoint } : null} />
    <ViewportOverlay
      readout={rig && <>
        {rigName} · {view === 'clip' ? `Clip “${character?.clips.find(c => c.source === sourceClip)?.name ?? sourceClip}” ${clipTime.toFixed(2)} s`
          : `${time.toFixed(2)} s${frameKey ? ' · key' : ''}`} · {doc.keys.length} key{doc.keys.length === 1 ? '' : 's'}
      </>}
      stage={{
        toggles: [
          { key: 'grid', label: 'Grid', checked: stageSettings.grid },
          { key: 'ground', label: 'Floor', checked: stageSettings.ground },
          { key: 'skeleton', label: 'Skeleton', checked: stageSettings.skeleton },
        ].map(item => ({ ...item, onChange: (v: boolean) => setStageSettings({ ...stageSettings, [item.key]: v }) })),
        sun: { yaw: stageSettings.sunYaw, elevation: stageSettings.sunElevation,
               onChange: (sunYaw, sunElevation) => setStageSettings({ ...stageSettings, sunYaw, sunElevation }) },
      }}
      controls={<>
        <SegmentedControl<PoseGizmoMode>
          joined size='sm'
          options={[
            { value: 'position', label: <MoveIcon />, title: 'Move (W): drag a joint to pull it; arrows on the picked joint' },
            { value: 'rotation', label: <RotateIcon />, title: 'Rotate (E): drag a joint to turn the bone above it; rings on the picked joint' },
          ]}
          value={gizmoMode}
          onChange={setGizmoMode} />
        <Button size='sm' variant='ghost' className='bg-surface-raised/80 px-1.5' title='Reset the camera: the front view, framing the whole figure'
                aria-label='Reset the camera' onClick={resetCamera}>
          <span className='block h-3.5 w-3.5'><HomeIcon /></span>
        </Button>
        {!mapMode && !tools.lookThrough && <PaneLayoutSelect panes={panes} what='the figure' />}
      </>}
      onFrame={frame} />
    <PoseGizmos instance={instance} scene={scene} bus={bus} viewportRef={viewportRef} stage={stageRef} rig={rig}
                pose={view === 'motion' && !transportState.playing ? framePose : null}
                handle={selected && stageSettings.skeleton && !mapping && !rigging ? selected : null}
                mode={gizmoMode} options={puppetOptions}
                onBegin={() => { const p = beginEdit(gizmoMode === 'rotation' ? 'Turn' : 'Pose'); if (p) dragging.current = true; return p; }}
                onPreview={previewPose} onCommit={commitEdit} onEnd={endEdit} onMoveEnd={onDragEnd} />
    {missing && !mapping && (
      <div data-cleo-overlay className='absolute left-1/2 top-3 z-20 -translate-x-1/2 rounded-md border border-warning/40 bg-surface-raised/95 px-3 py-1.5 text-ui-sm text-fg shadow'>
        Some of {character!.name}’s limbs were not found.{' '}
        <button className='text-accent-fg underline' onClick={() => setMapping(true)}>Show me the figure</button> (six clicks) to plant hands and feet.
      </div>
    )}
    <MotionStart show={!!rig && untouched && !missing && view === 'motion' && !mapMode && !rigging} character={character?.name ?? null} video={reference.name ?? null} />
    {studioSource.changed && character && (
      <StudioChangedBar name={character.name} busy={studioSource.busy} onUpdate={() => void studioSource.update()} onDismiss={studioSource.dismiss} />
    )}
    {hipsAsk && <HipsPrompt choice={hipsAsk.choice} onChoose={chooseFeet} onClose={hideHipsPrompt}
                            onAlways={c => setStageSettings({ ...stageSettingsRef.current, hipsFeet: c })} />}
    <HintStrip text={hipsAsk ? null : hint} />
    <DropOutline show={filesOver} />
  </>);

  // --- The toolbar: the character, the video ---
  const charInput = useRef<HTMLInputElement>(null);
  const videoInput = useRef<HTMLInputElement>(null);
  const chooseCharacter = (value: string) => {
    if (value === '__import') { charInput.current?.click(); return; }
    chooseSubject(value || null);
  };
  const chooseVideo = (value: string) => {
    if (value === '__import') { videoInput.current?.click(); return; }
    void tools.linkVideo(value || null);
  };

  return (
    <MotionCtx.Provider value={value}><RigCtx.Provider value={rigMode.value}>
      <CreatorWorkspace
        id='motion' page='creator/motion'
        assetState={asset}
        toolbar={<>
          <Select className='w-44' value={doc.characterId ?? ''} title='The character to pose: the mannequin, or a model of yours (a static one is rigged in the Rig tab)'
                  onChange={e => chooseCharacter(e.target.value)}>
            <option value=''>Mannequin</option>
            {charAsset.assets.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
            <option value='__import'>Import a model…</option>
          </Select>
          <Select className='w-44' value={doc.reference?.videoId ?? ''} title='The reference video drawn over the viewport, to pose against'
                  onChange={e => chooseVideo(e.target.value)}>
            <option value=''>No video</option>
            {reference.library.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
            <option value='__import'>Import a video…</option>
          </Select>
          <Button size='sm' active={mapMode} disabled={!doc.reference} className='px-1.5' aria-label='Map mode'
                  title={doc.reference ? 'Map the figure to the video (M): the figure and the frame side by side, to link its joints to points on the video, follow them through the clip and fit the figure to them'
                    : 'Map the figure to a video (M): link a video first'}
                  onClick={() => setMapMode(!mapMode)}>
            <span className='block h-3.5 w-3.5'><LinkIcon /></span>
          </Button>
          <Button size='sm' active={rigMode.active} disabled={!rigMode.available} className='px-1.5' aria-label='Rig mode'
                  title={rigMode.available ? 'Rig mode (B): stand the model up, give it a skeleton and bind it to the bones'
                    : 'Rig mode (B): for a character whose model came in without a skeleton'}
                  onClick={() => rigMode.setActive(!rigMode.active)}>
            <span className='block h-3.5 w-3.5'><BoneIcon /></span>
          </Button>
          <input ref={charInput} className='hidden' type='file' multiple accept={RIGGED_ACCEPT}
                 onChange={e => { const files = Array.from(e.target.files ?? []); e.target.value = ''; if (files.length) void addCharacterFiles(files); }} />
          <input ref={videoInput} className='hidden' type='file' accept={VIDEO_ACCEPT}
                 onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void addVideoFile(file); }} />
        </>}
        toolbarStatus={rigMode.value.busy ? `${rigMode.value.busy}…` : !rig && !rigMode.available ? `Loading ${doc.characterId ? 'the character' : 'the mannequin'}…` : undefined}
        primaryAction={{ label: 'Download .anim', disabled: !rig || exportJob.status.running, onClick: onExport,
                         title: 'The baked clip with its skeleton (.anim.json) and a .motion.json sidecar, named after the asset' }}
        moreActions={[{ label: 'Download animated character (.glb)', disabled: !rig || exportJob.status.running, onClick: () => void onExportGlb(),
                        title: 'The character with this motion, its face included, as one .glb: opens in a 3D package, a viewer or Studio' }]}
        right={[
          // Each tab looks its titles up in its own section of the docs first (three tabs have an Advanced).
          { id: 'pose', title: 'Pose', render: () => <DocScope page='creator/motion' section='pose'><PosePanel /></DocScope> },
          { id: 'reference', title: 'Video', render: () => <DocScope page='creator/motion' section='video'><ReferencePanel /></DocScope> },
          { id: 'face', title: 'Face', render: () => <DocScope page='creator/motion' section='face'><FacePanel wrinkles={wrinkles} /></DocScope> },
          { id: 'library', title: 'Library', render: () => <DocScope page='creator/motion' section='library'><LibraryPanel /></DocScope> },
          { id: 'motion', title: 'Feel', render: () => <DocScope page='creator/motion' section='feel'><FeelPanel /></DocScope> },
          { id: 'parts', title: 'Parts', render: () => <DocScope page='creator/motion' section='parts'><PartsPanel /></DocScope> },
          { id: 'rig', title: 'Rig', render: () => <DocScope page='creator/motion' section='rig'><RigPanel /></DocScope> },
          { id: 'material', title: 'Material', render: () => (
            <DocScope page='creator/motion' section='materials'>
              <MaterialPanel stage={stageRef.current} character={character} assign={assignMaterial} materials={materials}
                             editing={editingMaterial} setEditing={setEditingMaterial} bus={bus} dressTick={dressTick} />
            </DocScope>
          ) },
        ]}
        layoutVersion={5}
        bottom={[{ id: 'motionTimeline', title: 'Timeline', render: () => <DocScope page='creator/motion' section='timeline'><TimelinePanel /></DocScope> }]}
        viewport={overlay} viewportRef={viewportRef} onFrame={frame}
        viewportSplit={mapMode && video ? {
          ratio: stageSettings.mapSplit,
          onRatio: r => setStageSettings({ ...stageSettingsRef.current, mapSplit: r }),
          beside: (
            <DocScope page='creator/motion' section='map'>
              <VideoMapPane player={reference.player} video={video} timestamps={reference.timestamps} state={reference.tracks}
                            suggestions={tools.suggestions} proxyWidth={stageSettings.refProxy} labelOf={links.linkLabel}
                            selectedTrack={links.selectedTrack} placing={links.placing}
                            onPlace={(f, x, y) => { links.linkHere(f, x, y); tools.dropSuggestion(x, y); }}
                            onSeed={(id, f, x, y) => links.seedTrack(id, f, x, y)} onUnseed={links.unseed} onPick={links.pickTrack}
                            frameOut={paneFrame} prompt={links.prompt}
                            toolbar={<MapToolbar busy={reference.tracking} canTrack={reference.tracks.tracks.length > 0 && !!reference.player}
                                                 onTrack={() => void reference.trackAll()} onCancelTrack={reference.cancelTracking}
                                                 onSuggest={() => void tools.suggestPoints()} onMatch={links.matchCameraFromLinks}
                                                 lookThrough={tools.lookThrough} hasCamera={!!doc.reference?.camera}
                                                 onLookThrough={on => tools.setLookThrough(on)} onFitFrame={links.fitFrame} onFitKeys={links.fitKeys}
                                                 canUnlink={!!links.selectedTrack} onUnlink={links.unlinkSelected} />} />
            </DocScope>
          ),
          over: <MapConnectors drawRef={drawLines} lines={links.lines} state={reference.tracks} player={reference.player} timestamps={reference.timestamps}
                               video={video} leftRef={viewportRef} frame={paneFrame} selected={handleId} />,
        } : null}
        focusPanelRef={focusPanelRef}
        undo={rigging ? rigMode.undo : { undo, redo, canUndo: history.canUndo, canRedo: history.canRedo, undoLabel: history.undoLabel, redoLabel: history.redoLabel }}
        hotkeys={rigging ? rigMode.hotkeys : {
          b: () => rigMode.setActive(true),
          ' ': togglePlay, ',': () => stepFrames(-1), '.': () => stepFrames(1), '<': () => stepFrames(-10), '>': () => stepFrames(10),
          arrowleft: () => stepFrames(-1), arrowright: () => stepFrames(1), home: toStart, end: toEnd,
          j: () => shuttle(-1), k: () => shuttle(0), l: () => shuttle(1),
          i: () => transport.markIn(), o: () => transport.markOut(),
          p: togglePinSelected,
          w: () => setGizmoMode('position'), e: () => setGizmoMode('rotation'), m: () => setMapMode(!mapModeRef.current),
          escape: () => { if (mapping) setMapping(false); else if (hipsAsk) hideHipsPrompt(); else if (mapModeRef.current && !handleId) setMapMode(false); else setHandleId(null); },
        }} />
    </RigCtx.Provider></MotionCtx.Provider>
  );
}
