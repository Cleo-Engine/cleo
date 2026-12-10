// The Motion Creator's undo history. A motion document is a few kilobytes, so each step keeps the whole
// document as it was. A drag in the viewport is one step (recorded as it starts, however many frames it
// commits); edits under one key in quick succession -- a slider being dragged -- coalesce into one too.

import type { MotionDoc } from '../motionDoc';

interface Entry {
  label: string;
  /** The document on the other side of this step. */
  doc: MotionDoc;
  key?: string;
  at: number;
}

/** Edits under one key this close together are one step. */
const COALESCE_MS = 1200;
const MAX_STEPS = 200;

export class MotionHistory {
  private past: Entry[] = [];
  private future: Entry[] = [];

  /** `prev` is about to be replaced by an edit named `label`. */
  record(prev: MotionDoc, label: string, key?: string): void {
    const now = performance.now();
    const top = this.past[this.past.length - 1];
    if (key && top && top.key === key && now - top.at < COALESCE_MS) {
      top.at = now;
      this.future = [];
      return;
    }
    this.past.push({ label, doc: prev, key, at: now });
    this.future = [];
    while (this.past.length > MAX_STEPS) this.past.shift();
  }

  get canUndo(): boolean { return this.past.length > 0; }
  get canRedo(): boolean { return this.future.length > 0; }
  get undoLabel(): string | undefined { return this.past[this.past.length - 1]?.label; }
  get redoLabel(): string | undefined { return this.future[this.future.length - 1]?.label; }

  /** The document before the last step, or null. */
  undo(current: MotionDoc): MotionDoc | null {
    const e = this.past.pop();
    if (!e) return null;
    this.future.push({ ...e, doc: current, key: undefined });
    return e.doc;
  }

  redo(current: MotionDoc): MotionDoc | null {
    const e = this.future.pop();
    if (!e) return null;
    this.past.push({ ...e, doc: current, key: undefined, at: 0 });
    return e.doc;
  }

  /** Another motion was opened: its history starts empty. */
  clear(): void {
    this.past = [];
    this.future = [];
  }
}
