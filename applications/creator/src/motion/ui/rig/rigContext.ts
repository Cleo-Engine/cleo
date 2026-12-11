import { createContext, useContext } from 'react';
import type { CharacterRig } from '../../rig/rigDoc';
import type { RigBake } from '../../rig/bake';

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
}

export const RigCtx = createContext<RigUiState | null>(null);

export function useRig(): RigUiState {
  const v = useContext(RigCtx);
  if (!v) throw new Error('useRig outside the Motion Creator');
  return v;
}
