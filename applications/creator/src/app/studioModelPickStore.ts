import { useSyncExternalStore } from 'react';

// The Studio model picker waiting for an answer (Assets ▸ + Add ▸ From a Studio project…): core/studioModelImport.ts
// asks, StudioModelPicker.tsx (mounted once, in index.tsx) shows it and answers. One at a time.

/** What the picker settled on: a model of a Studio project. */
export interface StudioModelPick {
  projectId: string;
  projectName: string;
  modelId: string;
}

export interface PendingPick {
  settle: (pick: StudioModelPick | null) => void;
}

let pending: PendingPick | null = null;
const listeners = new Set<() => void>();
const publish = () => { for (const l of listeners) l(); };

/** Show the picker; resolves with the model picked, or null when it was closed. */
export function pickStudioModel(): Promise<StudioModelPick | null> {
  pending?.settle(null);
  return new Promise(resolve => {
    const entry: PendingPick = {
      settle: pick => {
        if (pending === entry) { pending = null; publish(); }
        resolve(pick);
      },
    };
    pending = entry;
    publish();
  });
}

export function usePickRequest(): PendingPick | null {
  return useSyncExternalStore(fn => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => pending, () => null);
}
