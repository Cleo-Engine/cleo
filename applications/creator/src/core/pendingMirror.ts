import { isRecoverable, liveRecoverySessions, recoverySessionId } from '@cleo/app-kit/recovery/session';

// The latest edit of each Creator project, written to localStorage as it is made: crash recovery for the Creator.
//
// A project's edits reach the library after a short wait (useCreatorAsset: `keep` 400 ms, `publish` 800 ms plus its
// build), and only once its mode is ready to write them (a character needs its rig). A crash or a reload in between
// used to lose them. localStorage is written synchronously, so the page's last edit is here even when it went with
// no warning; the mirror is deleted the moment the library has that same document. One found when a project opens is
// therefore work the library never got, and the project opens with it.
//
// Small documents only (a mode's JSON, never its pictures): a world's painted masks have their own copy
// (world/paintStore.ts pending masks).

const PREFIX = 'cleo_creator_pending:';
/** Past this the document is not mirrored: localStorage is shared with Studio and holds a few megabytes in all. */
const LIMIT = 1_000_000;

export interface PendingMirror {
  v: 1;
  /** The library asset the document is of. */
  id: string;
  /** The page that wrote it (app-kit recovery/session.ts). */
  session: string;
  at: number;
  doc: unknown;
}

const keyOf = (id: string) => `${PREFIX}${id}`;

/** Keep `doc` as `id`'s latest edit. False when it could not be kept (too large, no storage). */
export function writePendingMirror(id: string, doc: unknown): boolean {
  try {
    const text = JSON.stringify({ v: 1, id, session: recoverySessionId(), at: Date.now(), doc } satisfies PendingMirror);
    if (text.length > LIMIT) { localStorage.removeItem(keyOf(id)); return false; }
    localStorage.setItem(keyOf(id), text);
    return true;
  } catch {
    return false;
  }
}

export function readPendingMirror(id: string): PendingMirror | null {
  try {
    const raw = localStorage.getItem(keyOf(id));
    const parsed = raw ? JSON.parse(raw) as PendingMirror : null;
    return parsed && parsed.v === 1 && parsed.id === id ? parsed : null;
  } catch {
    return null;
  }
}

export function removePendingMirror(id: string): void {
  try { localStorage.removeItem(keyOf(id)); } catch { /* ignore */ }
}

/**
 * `id`'s mirror when it is this page's to bring back: its own, or one whose page is gone. A mirror another open
 * window is still writing (the same project open twice) is that window's.
 */
export async function recoverablePendingMirror(id: string): Promise<PendingMirror | null> {
  const mirror = readPendingMirror(id);
  if (!mirror) return null;
  return isRecoverable(mirror.session, recoverySessionId(), await liveRecoverySessions()) ? mirror : null;
}

/**
 * What opening an asset does with its mirror, given the document the library holds (`held`): `recover` opens with the
 * mirror's document; `stale` drops a mirror the library has caught up with; `none` when there is no mirror.
 */
export function resolveMirror(held: unknown, mirror: PendingMirror | null): 'none' | 'recover' | 'stale' {
  if (!mirror) return 'none';
  return JSON.stringify(mirror.doc) === JSON.stringify(held ?? null) ? 'stale' : 'recover';
}

/** Whether a mirror was written by this very page (a project reopened in the same session, not a crash). */
export function isOwnMirror(mirror: PendingMirror): boolean {
  return mirror.session === recoverySessionId();
}

// ---- a reload on purpose ----------------------------------------------------------------------------------------
//
// Switching the graphics backend reloads the page. The edits come back through the mirrors as after a crash, but
// saying "recovered" about a reload the user asked for would only alarm: the next page load recovers quietly.

const QUIET_KEY = 'cleo_creator_quiet_recovery';

const quiet = (() => {
  try {
    const q = sessionStorage.getItem(QUIET_KEY) === '1';
    sessionStorage.removeItem(QUIET_KEY);
    return q;
  } catch {
    return false;
  }
})();

/** This page load follows a reload the Creator made on purpose: what comes back is not news. */
export function recoveringQuietly(): boolean {
  return quiet;
}

/** Reload the page, its unsaved edits coming back with it, without the recovery notice. */
export function reloadKeepingWork(): void {
  try { sessionStorage.setItem(QUIET_KEY, '1'); } catch { /* the notice shows; nothing is lost */ }
  location.reload();
}
