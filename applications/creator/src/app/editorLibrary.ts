// Which Creator library this window uses, settled before anything reads it.
//
// Served on Studio's origin (the desktop app's app://studio/creator/, dev through Studio's /creator proxy),
// the Creator opens the shared library itself: nothing to do. On a site of its own (creator.cleoengine.com, the
// web build: VITE_CLEO_STUDIO_ORIGIN), it reaches Studio's library through Studio's storage frame
// (app-kit creatorLibrary/frame.ts); if that does not answer, it keeps a library of its own and says Studio
// will not see what it saves.

import { connectCreatorFrame } from '@cleo/app-kit/creatorLibrary/frame';
import { toast } from '@cleo/app-kit/feedback/toastStore';

/**
 * How this window reaches Studio's library, once settled: on Studio's own origin (`shared`), through the storage
 * frame of `origin`, or not at all (`unreached`: what is saved here stays in this browser). The Settings say which.
 */
export type LibraryConnection =
  | { kind: 'shared' }
  | { kind: 'frame'; origin: string }
  | { kind: 'unreached'; origin: string; reason: string };

let connection: LibraryConnection = { kind: 'shared' };
export function libraryConnection(): LibraryConnection { return connection; }

/** Studio's origin, when it is not this page's: where the storage frame is. */
export function editorOriginToReach(configured: string | undefined, here: string): string | null {
  if (!configured) return null;
  let origin: string;
  try { origin = new URL(configured).origin; } catch { return null; }
  return origin === here ? null : origin;
}

/** Settle the library; resolves once reads and writes may begin. Never rejects. */
export async function settleEditorLibrary(): Promise<void> {
  const origin = editorOriginToReach(import.meta.env.VITE_CLEO_STUDIO_ORIGIN, location.origin);
  if (!origin) return;
  let reason = `Studio at ${origin} did not answer`;
  try {
    const result = await connectCreatorFrame(`${origin}/creator-library.html`);
    if (result.connected) { connection = { kind: 'frame', origin }; return; }
    console.warn(`[Creator library] ${result.reason}`);
    if (result.reason) reason = result.reason;
  } catch (e) {
    console.warn('[Creator library] could not reach Studio\'s library', e);
  }
  connection = { kind: 'unreached', origin, reason };
  toast.warning('What you save here is kept in this browser but will not appear in Studio until it reconnects. Reload to try again.', {
    title: 'Not syncing with Studio',
    duration: 0,
  });
}
