import { useSyncExternalStore } from 'react';
import type { ImportReview } from './importReview';

// The import review waiting for an answer: core/creatorImports.ts asks, CharacterImportReview.tsx (mounted once,
// in index.tsx) shows it and answers. One at a time; a second ask while one is open cancels the first.

/** What the review settled on. */
export interface ReviewChoice {
  name: string;
  /** The folder under /Characters ('' at its root), '/'-separated. */
  folder: string;
  /** Clips (by their name in the file) kept out of what Studio gets. */
  hiddenClips: string[];
  /** Make a Material asset of each of the model's materials (on by default). */
  makeMaterials: boolean;
  /** Images supplied for what the model names and the upload lacked. */
  extra: File[];
}

export interface PendingReview {
  review: ImportReview;
  /** Folders already holding characters, to pick from. */
  folders: string[];
  settle: (choice: ReviewChoice | null) => void;
}

let pending: PendingReview | null = null;
const listeners = new Set<() => void>();
const publish = () => { for (const l of listeners) l(); };

/** Show the review; resolves with the choice, or null when it was cancelled. */
export function askReview(review: ImportReview, folders: string[] = []): Promise<ReviewChoice | null> {
  pending?.settle(null);
  return new Promise(resolve => {
    const entry: PendingReview = {
      review, folders,
      settle: choice => {
        if (pending === entry) { pending = null; publish(); }
        resolve(choice);
      },
    };
    pending = entry;
    publish();
  });
}

export function useReviewRequest(): PendingReview | null {
  return useSyncExternalStore(fn => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => pending, () => null);
}
