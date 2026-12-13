// The Motion Creator's undo history. A motion document is a few kilobytes, so each step keeps the whole
// document as it was. A drag in the viewport is one step (recorded as it starts, however many frames it
// commits); edits under one key in quick succession -- a slider being dragged -- coalesce into one too.
//
// A step can also carry the reference clip's links as they were (`side`): links live with the clip, not the
// motion, but placing one on the wrong spot is the edit most worth taking back.

import type { MotionDoc } from '../motionDoc';
import type { TracksState } from '../reference/tracks';

/** The reference clip's tracks at a step, by clip. */
export interface HistorySide { videoId: string; tracks: TracksState; }

interface Entry {
  label: string;
  /** The document on the other side of this step. */
  doc: MotionDoc;
  /** The clip's tracks on the other side of this step, when the step changed them. */
  side?: HistorySide;
  key?: string;
  at: number;
}

export interface HistoryStep { doc: MotionDoc; side?: HistorySide; }

/** Edits under one key this close together are one step. */
const COALESCE_MS = 1200;
const MAX_STEPS = 200;

export class MotionHistory {
  private past: Entry[] = [];
  private future: Entry[] = [];

  /** `prev` (and, for a link edit, the clip's tracks `side`) is about to be replaced by an edit named `label`. */
  record(prev: MotionDoc, label: string, key?: string, side?: HistorySide): void {
    const now = performance.now();
    const top = this.past[this.past.length - 1];
    if (key && top && top.key === key && now - top.at < COALESCE_MS) {
      top.at = now;
      this.future = [];
      return;
    }
    this.past.push({ label, doc: prev, key, at: now, ...(side ? { side } : {}) });
    this.future = [];
    while (this.past.length > MAX_STEPS) this.past.shift();
  }

  get canUndo(): boolean { return this.past.length > 0; }
  get canRedo(): boolean { return this.future.length > 0; }
  get undoLabel(): string | undefined { return this.past[this.past.length - 1]?.label; }
  get redoLabel(): string | undefined { return this.future[this.future.length - 1]?.label; }

  /** The document before the last step, or null. */
  undo(current: MotionDoc): MotionDoc | null { return this.undoStep(current)?.doc ?? null; }
  redo(current: MotionDoc): MotionDoc | null { return this.redoStep(current)?.doc ?? null; }

  /**
   * The last step taken back: the document before it, and the clip's tracks before it when it changed them.
   * `sideNow` is the open clip's tracks as they are, kept for redo.
   */
  undoStep(current: MotionDoc, sideNow?: HistorySide): HistoryStep | null {
    const e = this.past.pop();
    if (!e) return null;
    this.future.push({ ...e, doc: current, key: undefined, side: e.side && sideNow?.videoId === e.side.videoId ? sideNow : undefined });
    return { doc: e.doc, ...(e.side ? { side: e.side } : {}) };
  }

  redoStep(current: MotionDoc, sideNow?: HistorySide): HistoryStep | null {
    const e = this.future.pop();
    if (!e) return null;
    this.past.push({ ...e, doc: current, key: undefined, at: 0, side: e.side && sideNow?.videoId === e.side.videoId ? sideNow : undefined });
    return { doc: e.doc, ...(e.side ? { side: e.side } : {}) };
  }

  /** Another motion was opened: its history starts empty. */
  clear(): void {
    this.past = [];
    this.future = [];
  }
}
