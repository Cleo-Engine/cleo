import { createContext, useContext } from 'react';
import type { CharacterRig, FingerCount, MarkerId, RigTemplate } from '../../rig/rigDoc';
import type { RigBake } from '../../rig/bake';
import type { RigTool } from './RigLayer';
import type { BrushSettings } from '../../rig/paintSession';

// Rig mode's shared state, for the Rig tab and the viewport layers (useRigMode.tsx owns it). Kept apart from
// the motion's context: rigging is its own job, with its own undo history.

export interface RigUiState {
  /** The subject is a character rigged here (its model was static). */
  available: boolean;
  /** Rig mode is on. */
  active: boolean;
  setActive: (on: boolean) => void;
  rig: CharacterRig | null;
  /** The model as baked for rigging, once read. */
  bake: RigBake | null;
  /** What is being worked on in the background (reading the model…), or null. */
  busy: string | null;
  /** A rig edit, undoable in Rig mode; edits under one `key` in quick succession are one step. */
  editRig: (change: (r: CharacterRig) => CharacterRig, label: string, key?: string) => void;
  /** The character's name, for messages. */
  name: string;
  /** The bone picked in the viewport or the tree, by id. */
  selected: string | null;
  setSelected: (id: string | null) => void;
  /** Joints let go go to the middle of the limb along the view. */
  centre: boolean;
  setCentre: (on: boolean) => void;
  /** What the viewport edits: the markers, the bones, or nothing yet. */
  tool: RigTool;
  /** The marker the next click on the model places. */
  placing: MarkerId | null;
  /** Ask for one marker again (null: back to the order). */
  setReplacing: (id: MarkerId | null) => void;
  /** The markers are being edited again over a fitted skeleton (to fit it anew). */
  markerTool: boolean;
  setMarkerTool: (on: boolean) => void;
  /** The humanoid template fitted to the markers. */
  fit: () => void;
  chooseTemplate: (t: RigTemplate) => void;
  startOver: () => void;
  setFingers: (n: FingerCount) => void;
  setMirror: (on: boolean) => void;
  removeSelected: () => void;
  rename: (id: string, name: string) => void;
  reparent: (id: string, parent: string) => void;
  /** The chain from a bone down copied onto the other side. */
  mirror: (id: string) => void;
  /** The weights made here bind the model (else the quick, nearest-bone ones do). */
  bound: boolean;
  /** The weights are being made. */
  making: boolean;
  makeWeights: () => void;
  cancelWeights: () => void;
  /** The test motion: playing, or held at a time (null: the figure at rest). */
  testing: { playing: boolean; time: number } | null;
  setTesting: (t: { playing: boolean; time: number } | null) => void;
  /** The test motion's length, seconds. */
  testLength: number;
  /** Painting weights (rather than editing bones). */
  weightsTool: boolean;
  setWeightsTool: (on: boolean) => void;
  brush: BrushSettings;
  setBrush: (b: BrushSettings) => void;
  /** The bone the brush paints (the picked one, or the first that weights anything). */
  paintBone: string | null;
  /** Save the rigged character as a skinned .glb. */
  downloadGlb: () => void;
}

export const RigCtx = createContext<RigUiState | null>(null);

export function useRig(): RigUiState {
  const v = useContext(RigCtx);
  if (!v) throw new Error('useRig outside the Motion Creator');
  return v;
}
