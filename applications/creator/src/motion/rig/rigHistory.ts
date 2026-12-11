// The Rigger's undo history, apart from the motion's: in Rig mode Ctrl+Z takes back rig edits (how the model
// stands, the skeleton, the weights), out of it the motion's. A rig document is small, so a skeleton step keeps
// the whole rig as it was; a weight step keeps only the vertices it changed, before and after (`WeightPatch`),
// since the weights themselves are megabytes. Edits under one key in quick succession -- a slider being
// dragged -- are one step, and the oldest steps go once the history holds more than its byte budget.

import type { CharacterRig } from './rigDoc';

/**
 * The vertices of one part a weight step changed, and their four (bone slot, weight) pairs before and after:
 * 8 numbers per vertex, slots then weights.
 */
export interface WeightPatch {
  part: number;
  verts: Uint32Array;
  before: Float32Array;
  after: Float32Array;
}

interface Entry {
  label: string;
  /** The rig on the other side of this step, when the step changed it. */
  rig?: CharacterRig;
  patches?: WeightPatch[];
  key?: string;
  at: number;
  bytes: number;
}

/** What taking a step back (or redoing it) asks of the rig and its weights. */
export interface RigStep {
  rig?: CharacterRig;
  /** Patches to apply, each with the side to write (`before` for an undo, `after` for a redo). */
  weights?: { patch: WeightPatch; side: 'before' | 'after' }[];
}

const COALESCE_MS = 1200;
const MAX_STEPS = 300;
/** Weight steps are kept up to about this many bytes in all. */
export const HISTORY_BUDGET = 96 * 1024 * 1024;

const rigBytes = (r?: CharacterRig) => (r ? 200 + r.bones.length * 120 : 0);
const patchBytes = (ps?: WeightPatch[]) => (ps ?? []).reduce((n, p) => n + p.verts.byteLength + p.before.byteLength + p.after.byteLength, 0);

export class RigHistory {
  private past: Entry[] = [];
  private future: Entry[] = [];

  /** `prev` is about to be replaced by an edit named `label`. */
  record(prev: CharacterRig, label: string, key?: string): void {
    const now = performance.now();
    const top = this.past[this.past.length - 1];
    if (key && top && top.key === key && top.rig && !top.patches && now - top.at < COALESCE_MS) {
      top.at = now;
      this.future = [];
      return;
    }
    this.push({ label, rig: prev, key, at: now, bytes: rigBytes(prev) });
  }

  /** A weight edit (a brush stroke, a recompute): the vertices it changed, before and after. `prev`: the rig, if it changed too. */
  recordWeights(label: string, patches: WeightPatch[], prev?: CharacterRig): void {
    if (!patches.length && !prev) return;
    this.push({ label, patches, ...(prev ? { rig: prev } : {}), at: performance.now(), bytes: patchBytes(patches) + rigBytes(prev) });
  }

  private push(e: Entry): void {
    this.past.push(e);
    this.future = [];
    let total = this.past.reduce((n, x) => n + x.bytes, 0);
    while (this.past.length > MAX_STEPS || (total > HISTORY_BUDGET && this.past.length > 1)) total -= this.past.shift()!.bytes;
  }

  get canUndo(): boolean { return this.past.length > 0; }
  get canRedo(): boolean { return this.future.length > 0; }
  get undoLabel(): string | undefined { return this.past[this.past.length - 1]?.label; }
  get redoLabel(): string | undefined { return this.future[this.future.length - 1]?.label; }

  /** The last step taken back. `current` is the rig as it is now, kept for redo. */
  undoStep(current: CharacterRig): RigStep | null {
    const e = this.past.pop();
    if (!e) return null;
    this.future.push({ ...e, ...(e.rig ? { rig: current } : {}), key: undefined });
    return { ...(e.rig ? { rig: e.rig } : {}), ...(e.patches ? { weights: e.patches.map(patch => ({ patch, side: 'before' as const })) } : {}) };
  }

  redoStep(current: CharacterRig): RigStep | null {
    const e = this.future.pop();
    if (!e) return null;
    this.past.push({ ...e, ...(e.rig ? { rig: current } : {}), key: undefined, at: 0 });
    return { ...(e.rig ? { rig: e.rig } : {}), ...(e.patches ? { weights: e.patches.map(patch => ({ patch, side: 'after' as const })) } : {}) };
  }

  clear(): void {
    this.past = [];
    this.future = [];
  }
}
