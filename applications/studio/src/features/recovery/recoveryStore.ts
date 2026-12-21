import { idbDelete, idbGet, idbKeysByPrefix, idbSet } from '@cleo/app-kit/utils/idb';
import { isRecoverable } from '@cleo/app-kit/recovery/session';
import { recoveryKey, recoveryPrefix } from '../../utils/storageKeys';
import { projectPrefix } from '../../utils/projectScope';
import type { EditorTab } from '../engineContextTypes';

// Where Studio keeps the recovery copies of open documents with unsaved edits: one IndexedDB key per document,
// under the project's prefix (storageKeys.ts recoveryKey). Structured clone, so a scene's typed arrays go in as
// they are. A copy is written while its tab is dirty and deleted as soon as the tab comes clean, so a copy still
// here when a project opens is work a crash or a reload took away.

export const RECOVERY_RECORD_VERSION = 1;

export interface RecoveryRecord {
  v: typeof RECOVERY_RECORD_VERSION;
  /** What the copy is of: `scene:<sceneId>`, `<kind>:<assetId>`, or `new:<tabId>` for a never-saved tab. */
  docKey: string;
  /** The page that wrote it (app-kit recovery/session.ts). */
  session: string;
  /** The tab, as it was: what reopens it, title and all (a rename not yet saved is part of the work). */
  tab: EditorTab;
  /** When the copy was taken (epoch ms). */
  capturedAt: number;
  /**
   * The stored document's stamp when its editing began (a scene's `savedAt`, an asset's `updatedAt`), or null
   * when it has none. A stored copy whose stamp differs was changed elsewhere since: the recovered work is still
   * restored, and the notice says so.
   */
  baseStamp: number | null;
  /** The working copy, in the shape its tab kind seeds from (EngineContext captureForRecovery). */
  payload: unknown;
}

export function sceneDocKey(sceneId: string): string {
  return `scene:${sceneId}`;
}

export function isSceneDocKey(docKey: string): boolean {
  return docKey.startsWith('scene:');
}

export function sceneIdOfDocKey(docKey: string): string | null {
  return isSceneDocKey(docKey) ? docKey.slice('scene:'.length) : null;
}

export async function putRecoveryRecord(record: RecoveryRecord, projectId?: string): Promise<void> {
  await idbSet(recoveryKey(record.docKey, projectId), record);
}

export async function deleteRecoveryRecord(docKey: string, projectId?: string): Promise<void> {
  await idbDelete(recoveryKey(docKey, projectId));
}

/** Every recovery copy the project holds, any session's. Unreadable or foreign-version ones are left out. */
export async function listRecoveryRecords(projectId?: string): Promise<RecoveryRecord[]> {
  const out: RecoveryRecord[] = [];
  for (const key of await idbKeysByPrefix(recoveryPrefix(projectId))) {
    try {
      const record = await idbGet<RecoveryRecord>(key);
      if (record && record.v === RECOVERY_RECORD_VERSION && typeof record.docKey === 'string') out.push(record);
    } catch { /* one unreadable copy must not cost the rest */ }
  }
  return out;
}

/** Delete the project's copies written by `session` (this page's, adopted ones included). Others' stay. */
export async function deleteSessionRecords(session: string, projectId?: string): Promise<void> {
  for (const record of await listRecoveryRecords(projectId)) {
    if (record.session === session) await deleteRecoveryRecord(record.docKey, projectId);
  }
}

/** The projects holding recovery copies, in one pass over the store (the launcher's "unsaved changes" mark). */
export async function projectsWithRecovery(): Promise<Set<string>> {
  const out = new Set<string>();
  for (const key of await idbKeysByPrefix('p:')) {
    const at = key.indexOf(':cleo_recovery:');
    if (at > 2) out.add(key.slice(2, at));
  }
  return out;
}

/** Whether `projectId` holds recovery copies. */
export async function projectHasRecovery(projectId: string): Promise<boolean> {
  return (await idbKeysByPrefix(projectPrefix(projectId) + 'cleo_recovery:')).length > 0;
}

/**
 * What a project opening brings back, from the copies it holds: the ones whose page is gone (or that are this
 * page's own). For each document only the newest copy counts; the scene's is apart, since it replaces the stored
 * scene before anything parses.
 */
export interface RecoveryPlan {
  scene: RecoveryRecord | null;
  tabs: RecoveryRecord[];
  /** Copies superseded by a newer one of the open scene: to delete. */
  stale: RecoveryRecord[];
}

export function planRecovery(records: readonly RecoveryRecord[], mine: string, live: Set<string> | null): RecoveryPlan {
  const newest = new Map<string, RecoveryRecord>();
  for (const record of records) {
    if (!isRecoverable(record.session, mine, live)) continue;
    const held = newest.get(record.docKey);
    if (!held || record.capturedAt > held.capturedAt) newest.set(record.docKey, record);
  }
  let scene: RecoveryRecord | null = null;
  const tabs: RecoveryRecord[] = [];
  const stale: RecoveryRecord[] = [];
  for (const record of newest.values()) {
    if (isSceneDocKey(record.docKey)) {
      // One scene is open at a time; two copies means one outlived its scene being switched away from, and the
      // newer is the one that was open.
      if (!scene) { scene = record; continue; }
      if (record.capturedAt > scene.capturedAt) { stale.push(scene); scene = record; } else stale.push(record);
    } else {
      tabs.push(record);
    }
  }
  tabs.sort((a, b) => a.capturedAt - b.capturedAt);
  return { scene, tabs, stale };
}

/**
 * Merge the copies a page wrote synchronously as it went (`lastChance`, localStorage: what the journal had not
 * stored yet when the page went) over the stored ones: the newer copy of each document wins.
 */
export function mergeLastChance(records: readonly RecoveryRecord[], lastChance: readonly RecoveryRecord[]): RecoveryRecord[] {
  const byKey = new Map(records.map(r => [r.docKey, r] as const));
  for (const extra of lastChance) {
    if (!extra || extra.v !== RECOVERY_RECORD_VERSION) continue;
    const held = byKey.get(extra.docKey);
    if (!held || extra.capturedAt > held.capturedAt) byKey.set(extra.docKey, extra);
  }
  return [...byKey.values()];
}
