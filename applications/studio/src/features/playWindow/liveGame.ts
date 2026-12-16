// Studio's Application tree: the scene tree and an inspector of an application running in a window (Play in window),
// live. The Scene panel switches to it (sceneInspector/LiveGameTree.tsx) and the Properties panel shows the node picked
// in it (nodeInspector/LiveNodeInspector.tsx). The application sends what it is watched for over the play channel
// (protocol.ts `live-watch`); its side is liveTree.ts.

import { useSyncExternalStore } from 'react';
import { windowPlay } from './windowPlay';
import type { LiveEdit, LiveNodeDetail, LiveTree } from './protocol';

export interface LiveGameState {
  /** The Scene panel shows the running application's tree instead of the scene's. */
  viewing: boolean;
  /** The application's tree, once it sent one. */
  tree: LiveTree | null;
  /** The node picked in it, which the Properties panel shows. */
  selectedId: string | null;
  /** That node as the application last sent it; null until it has (or once it is gone). */
  detail: LiveNodeDetail | null;
  /** The picked node is gone from the application. */
  gone: boolean;
}

const CLOSED: LiveGameState = { viewing: false, tree: null, selectedId: null, detail: null, gone: false };

/**
 * How long an edit's value stands before the application's word on the node counts again. A drag sends many edits, and
 * a detail sent before the application had them would pull the field back under the pointer.
 */
const EDIT_HOLD_MS = 400;

let state: LiveGameState = CLOSED;
let holdUntil = 0;
const listeners = new Set<() => void>();
let wired = false;

function set(patch: Partial<LiveGameState>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

function wire(): void {
  if (wired) return;
  wired = true;
  const play = windowPlay();
  play.onLive(event => {
    if (!state.viewing) return;
    if (event.type === 'live-tree') { set({ tree: event.tree }); return; }
    if (event.id !== state.selectedId) return;
    if (!event.node) { set({ detail: null, gone: true }); return; }
    if (performance.now() < holdUntil) return;
    set({ detail: event.node, gone: false });
  });
  // The application ended: back to the scene's own tree.
  let active = play.getSnapshot().active;
  play.subscribe(() => {
    const now = play.getSnapshot().active;
    if (active && !now && state.viewing) liveGame.setViewing(false);
    active = now;
  });
}

export const liveGame = {
  getState: (): LiveGameState => state,

  /** Show the running application's tree in the Scene panel, or the scene's again. */
  setViewing(viewing: boolean): void {
    wire();
    set(viewing ? { viewing: true } : CLOSED);
    windowPlay().watchLive(viewing, viewing ? state.selectedId : null);
  },

  /** Pick a node of the application's tree (the Properties panel shows it), or none. */
  select(id: string | null): void {
    wire();
    if (id === state.selectedId) return;
    set({ selectedId: id, detail: null, gone: false });
    windowPlay().watchLive(state.viewing, id);
  },

  /** Change the picked node in the running application. Shown at once; the application's word follows. */
  edit(edit: LiveEdit): void {
    const { selectedId: id, detail } = state;
    if (!id || !detail) return;
    holdUntil = performance.now() + EDIT_HOLD_MS;
    set({ detail: withEdit(detail, edit) });
    windowPlay().editLive(id, edit);
  },
};

/** `detail` as it reads once `edit` is made. */
export function withEdit(detail: LiveNodeDetail, edit: LiveEdit): LiveNodeDetail {
  switch (edit.key) {
    case 'field':
      return { ...detail, fields: detail.fields.map(f => f.name !== edit.field ? f : { name: f.name, value:
        Array.isArray(edit.value) ? { kind: 'vector', value: edit.value }
        : typeof edit.value === 'number' ? { kind: 'number', value: edit.value }
        : typeof edit.value === 'boolean' ? { kind: 'boolean', value: edit.value }
        : { kind: 'string', value: edit.value } }) };
    default:
      return { ...detail, [edit.key]: edit.value };
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The Application tree's state, for a component. */
export function useLiveGame(): LiveGameState {
  wire();
  return useSyncExternalStore(subscribe, liveGame.getState, liveGame.getState);
}
