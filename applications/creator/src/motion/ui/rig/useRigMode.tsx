import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { Loader, type Material } from 'cleo';
import { toast } from '@cleo/app-kit/feedback/toastStore';
import { parseRiggedDescriptors, type RiggedParse } from '../../../core/riggedImport';
import type { CharacterDoc } from '../../character';
import type { MotionRig } from '../../motionRig';
import { bakeParts, type RigBake } from '../../rig/bake';
import { RIG_WEIGHTS_FILE, type CharacterRig } from '../../rig/rigDoc';
import { RigHistory } from '../../rig/rigHistory';
import type { MotionStage } from '../motionStage';
import type { RigUiState } from './rigContext';

// Rig mode: a character whose model came in static gets its skeleton and weights here. This hook owns the
// mode's state -- the model read for rigging and baked into the character's space (rig/bake.ts), what the
// stage shows of it, the rig's own undo history -- and hands the workspace what to put where: the Rig tab's
// context, the hotkeys and the undo of the mode, the hint along the viewport.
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
  /**
   * The stage shows the character being rigged: `rig` is its skeleton as the Motion Creator reads it (null
   * while it has none). `reframe`: the model itself changed (first shown, stood up anew), worth framing.
   */
  onLoaded: (rig: MotionRig | null, forSubject: string | null, reframe: boolean) => void;
  focusPanel: (id: string) => void;
  /** Rig mode is turning on: the workspace's other modes (Map mode, Show me the figure) end. */
  onActivate?: () => void;
}

export interface RigMode {
  available: boolean;
  active: boolean;
  activeRef: MutableRefObject<boolean>;
  setActive: (on: boolean) => void;
  value: RigUiState;
  undo: { undo: () => void; redo: () => void; canUndo: boolean; canRedo: boolean; undoLabel?: string; redoLabel?: string };
  hotkeys: Record<string, () => void>;
  hint: string | null;
}

interface Source { files: File[]; parse: RiggedParse; materials: Material[] }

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

  // --- What the stage shows ---
  const shownBake = useRef<string | null>(null);
  useEffect(() => {
    const s = p.stageRef.current;
    if (!s || !bake || !source || !rig) return;
    const r = s.loadRigging({ parts: bake.parts, materials: source.materials, min: bake.min, max: bake.max });
    const reframe = shownBake.current !== `${p.subject}|${bake.key}`;
    shownBake.current = `${p.subject}|${bake.key}`;
    p.onLoaded(r, p.subject, reframe);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bake, source, active]);

  // --- Edits, and their own undo ---
  const historyRef = useRef<RigHistory | null>(null);
  const history = historyRef.current ??= new RigHistory();
  const [, setTick] = useState(0);
  useEffect(() => { history.clear(); setTick(x => x + 1); }, [p.subject]); // eslint-disable-line react-hooks/exhaustive-deps
  const putRig = (next: CharacterRig) => {
    const c = characterRef.current;
    if (c) p.setCharacter({ ...c, rig: next });
  };
  const editRig = (change: (r: CharacterRig) => CharacterRig, label: string, key?: string) => {
    const current = characterRef.current?.rig;
    if (!current) return;
    history.record(current, label, key);
    putRig(change(current));
    setTick(x => x + 1);
  };
  const step = (dir: 'undo' | 'redo') => {
    const current = characterRef.current?.rig;
    if (!current) return;
    const s = dir === 'undo' ? history.undoStep(current) : history.redoStep(current);
    if (s?.rig) putRig(s.rig);
    setTick(x => x + 1);
  };

  const value: RigUiState = {
    available, active, setActive, rig, bake, busy, editRig, name: p.character?.name ?? 'The character',
  };

  const hint = !active || !rig ? null
    : busy ? `${busy}…`
    : rig.state === 'pending' ? 'Rig ▸ Model: stand the model up, facing you, before its skeleton is made'
    : null;

  return {
    available, active, activeRef, setActive, value, hint,
    undo: { undo: () => step('undo'), redo: () => step('redo'), canUndo: history.canUndo, canRedo: history.canRedo,
            undoLabel: history.undoLabel, redoLabel: history.redoLabel },
    hotkeys: {
      b: () => setActive(!activeRef.current),
      escape: () => setActive(false),
    },
  };
}
