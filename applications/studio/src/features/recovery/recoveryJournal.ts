import { Logger } from 'cleo';
import { RecoveryScheduler, type RecoveryWeight } from '@cleo/app-kit/recovery/scheduler';
import { liveRecoverySessions, recoverySessionId } from '@cleo/app-kit/recovery/session';
import { trackProjectWrite } from '../../utils/projectLifecycle';
import { LS_KEYS, lsKey } from '../../utils/lsScope';
import { activeProjectId } from '../../utils/projectScope';
import { editorPrefsStore, getEditorPrefs } from '../options/editorPrefs';
import type { EditorTab, TabKind } from '../engineContextTypes';
import {
  RECOVERY_RECORD_VERSION, deleteRecoveryRecord, deleteSessionRecords, listRecoveryRecords, mergeLastChance, planRecovery,
  putRecoveryRecord, type RecoveryPlan, type RecoveryRecord,
} from './recoveryStore';
import { draftKeyOfTab, onDraftChange } from './sessionDrafts';

// Crash recovery for Studio's open documents.
//
// While a tab has unsaved edits, a copy of them is kept in IndexedDB (recoveryStore.ts), taken when the editing
// settles (app-kit recovery/scheduler.ts decides when) and deleted the moment the tab comes clean. So a copy found
// when a project opens is work the page lost: a crash, a reload, a closed browser tab. EngineContext brings those
// tabs back with the copies in them, marked unsaved.
//
// EngineContext owns what a copy IS (its tabs, its scene); this module only knows when to take one, where it goes,
// and what to bring back. A deliberate discard (Discard in a confirm, Don't Save on a closed tab, another project
// opened) deletes the copies, so thrown-away work never comes back.

/** How long a document must be left alone before it is copied, by kind: a scene or a model costs a serialize. */
export const RECOVERY_WEIGHT: Record<TabKind, RecoveryWeight> = {
  scene: 'heavy', template: 'heavy', model: 'heavy', material: 'heavy', terrainMaterial: 'heavy',
  script: 'light', tileset: 'light', texture: 'light', soundSample: 'light', aiBrain: 'light', rig: 'light',
  particleSystem: 'light', sequence: 'light', surface: 'light', music: 'light', dialogue: 'light',
  spriteAnim: 'light', face: 'light', spriteEffect: 'light', stateMachine: 'light', animationField: 'light', motionDatabase: 'light',
  animation: 'light',
};

/** What EngineContext hands the journal: its tabs, and how to copy one. */
export interface RecoveryHost {
  tabs(): readonly EditorTab[];
  isDirty(tabId: string): boolean;
  /** The document a tab's copy is filed under (recoveryStore RecoveryRecord.docKey). */
  docKeyOf(tab: EditorTab): string;
  /** The stored document's stamp when its editing began, or null. */
  baseStampOf(tab: EditorTab): number | null;
  /** The tab's working copy, or null when there is nothing to copy right now (a tab not built yet). */
  capture(tab: EditorTab): Promise<unknown> | unknown;
  /** True while copies must wait: Play, a save. */
  busy(): boolean;
}

interface Journal {
  host: RecoveryHost;
  scheduler: RecoveryScheduler;
  /** The document each tab's stored copy is filed under, so a drop deletes the right one. */
  written: Map<string, string>;
  projectId: string;
  stopDrafts: () => void;
  stopPageHide: () => void;
  stopPrefs: () => void;
}

let journal: Journal | null = null;

export function recoveryEnabled(): boolean {
  return getEditorPrefs().recoverUnsavedWork;
}

/** The record the journal stores for `tab`, built around its working copy. */
function recordFor(host: RecoveryHost, tab: EditorTab, payload: unknown): RecoveryRecord {
  return {
    v: RECOVERY_RECORD_VERSION, docKey: host.docKeyOf(tab), session: recoverySessionId(), tab: { ...tab },
    capturedAt: Date.now(), baseStamp: host.baseStampOf(tab), payload,
  };
}

/**
 * Start keeping copies for the open project. Returns the stop, for the provider's cleanup: copies still being
 * taken finish (counted as the project's writes, so a project switch waits for them); nothing new starts.
 */
export function startRecoveryJournal(host: RecoveryHost): () => void {
  stopRecoveryJournal();
  const projectId = activeProjectId();
  const written = new Map<string, string>();
  const scheduler = new RecoveryScheduler({
    weightOf: tabId => RECOVERY_WEIGHT[host.tabs().find(t => t.id === tabId)?.kind ?? 'script'],
    blocked: () => host.busy() || !recoveryEnabled(),
    onError: (tabId, e) => Logger.warn(`Could not keep a recovery copy of "${host.tabs().find(t => t.id === tabId)?.title ?? tabId}": ${(e as Error)?.message ?? e}`, 'Studio'),
    write: tabId => trackProjectWrite((async () => {
      const tab = host.tabs().find(t => t.id === tabId);
      if (!tab || !host.isDirty(tabId) || !recoveryEnabled()) return;
      const payload = await host.capture(tab);
      if (payload == null) return;
      const record = recordFor(host, tab, payload);
      await putRecoveryRecord(record, projectId);
      // The tab's document changed under it (a never-saved tab saved for the first time, another scene opened):
      // its old copy goes.
      const before = written.get(tabId);
      written.set(tabId, record.docKey);
      if (before && before !== record.docKey) await deleteRecoveryRecord(before, projectId);
    })()),
    remove: tabId => {
      const docKey = written.get(tabId);
      written.delete(tabId);
      if (docKey) return trackProjectWrite(deleteRecoveryRecord(docKey, projectId)).catch(() => {});
    },
  });

  const stopDrafts = onDraftChange(key => {
    // A provider wrote a draft: copy the tab it belongs to.
    for (const tab of host.tabs()) if (draftKeyOfTab(tab) === key) touchRecovery(tab.id);
  });
  const onPageHide = () => writeLastChance();
  window.addEventListener('pagehide', onPageHide);
  // Options ▸ Studio ▸ Interface ▸ Recover after a crash. Off: the copies kept so far go. On: every tab already
  // unsaved is copied, not only the ones edited from now on.
  let wasOn = recoveryEnabled();
  const stopPrefs = editorPrefsStore.subscribe(() => {
    const on = recoveryEnabled();
    if (on === wasOn) return;
    wasOn = on;
    if (on) { for (const tab of host.tabs()) if (host.isDirty(tab.id)) scheduler.touch(tab.id); }
    else void discardRecovery(projectId);
  });
  journal = {
    host, scheduler, written, projectId, stopDrafts, stopPrefs,
    stopPageHide: () => window.removeEventListener('pagehide', onPageHide),
  };
  const mine = journal;
  return () => { if (journal === mine) stopRecoveryJournal(); };
}

function stopRecoveryJournal(): void {
  if (!journal) return;
  journal.scheduler.dispose();
  journal.stopDrafts();
  journal.stopPageHide();
  journal.stopPrefs();
  journal = null;
}

/** A tab was edited: copy it once the editing settles. */
export function touchRecovery(tabId: string): void {
  if (!journal || !recoveryEnabled()) return;
  journal.scheduler.touch(tabId);
}

/** A tab came clean (saved, discarded) or closed: forget its copy. */
export function dropRecovery(tabId: string): void {
  if (!journal) return;
  void journal.scheduler.drop(tabId);
}

/** Note that `tabId`'s stored copy is filed under `docKey` (a copy brought back at boot), so a drop finds it. */
export function adoptRecoveryRecord(tabId: string, docKey: string): void {
  journal?.written.set(tabId, docKey);
}

/**
 * Copy every waiting document now and wait for the copies: for a page about to go on purpose (Reload Studio,
 * restarting into an update). False when recovery is off, or nothing could be kept: then the caller asks about the
 * unsaved work as it always did.
 */
export async function flushRecovery(): Promise<boolean> {
  if (!journal || !recoveryEnabled()) return false;
  // Every dirty tab, not only the waiting ones: one edited before the journal started has no copy yet.
  for (const tab of journal.host.tabs()) if (journal.host.isDirty(tab.id) && !journal.written.has(tab.id)) journal.scheduler.touch(tab.id);
  try {
    await journal.scheduler.flushAll();
  } catch (e) {
    Logger.warn(`Could not keep the unsaved work for the reload: ${(e as Error)?.message ?? e}`, 'Studio');
    return false;
  }
  // Every dirty tab must have its copy, or the reload would lose the ones that have none (a session tab not live).
  const missing = journal.host.tabs().filter(t => journal!.host.isDirty(t.id) && !journal!.written.has(t.id));
  if (missing.length) {
    Logger.warn(`No recovery copy of ${missing.map(t => `"${t.title}"`).join(', ')}`, 'Studio');
    return false;
  }
  return true;
}

/**
 * Delete this page's copies of the project (`projectId`, else the open one): the unsaved work was thrown away on
 * purpose. Another open window's copies stay.
 */
export async function discardRecovery(projectId = journal?.projectId ?? activeProjectId()): Promise<void> {
  if (journal && journal.projectId === projectId) {
    for (const tabId of [...journal.written.keys()]) await journal.scheduler.drop(tabId);
  }
  try {
    await deleteSessionRecords(recoverySessionId(), projectId);
  } catch (e) {
    Logger.warn(`Could not delete the recovery copies: ${(e as Error)?.message ?? e}`, 'Studio');
  }
  clearLastChance(projectId);
}

// ---- the last chance: script buffers written as the page goes ------------------------------------------------
//
// A copy waits for the editing to settle, and a crash gives no notice. A reload does (`pagehide`), but too late for
// anything asynchronous: so the script buffers still waiting, the work most often typed right up to the reload, are
// written synchronously to localStorage there, and folded in at the next open.

const LAST_CHANCE_LIMIT = 1_000_000;

function writeLastChance(): void {
  const j = journal;
  if (!j || !recoveryEnabled()) return;
  const pending = new Set(j.scheduler.pendingKeys());
  const records: RecoveryRecord[] = [];
  for (const tab of j.host.tabs()) {
    if (tab.kind !== 'script' || !pending.has(tab.id) || !j.host.isDirty(tab.id)) continue;
    const payload = j.host.capture(tab);
    if (typeof payload === 'string') records.push(recordFor(j.host, tab, payload));
  }
  if (!records.length) return;
  try {
    const text = JSON.stringify(records);
    if (text.length <= LAST_CHANCE_LIMIT) localStorage.setItem(lsKey(LS_KEYS.recoveryLastChance, j.projectId), text);
  } catch { /* quota: the stored copies are all there is */ }
}

function readLastChance(projectId: string): RecoveryRecord[] {
  try {
    const raw = localStorage.getItem(lsKey(LS_KEYS.recoveryLastChance, projectId));
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function clearLastChance(projectId: string): void {
  try { localStorage.removeItem(lsKey(LS_KEYS.recoveryLastChance, projectId)); } catch { /* ignore */ }
}

// ---- opening a project -------------------------------------------------------------------------------------

/**
 * What the opening project brings back: its copies whose pages are gone, the newest of each document, with this
 * page's session stamped on them (they are its work now: a second window opening the project leaves them alone).
 * Empty when recovery is off — and then the copies are deleted, as the switch promises.
 */
export async function loadRecovery(projectId = activeProjectId()): Promise<RecoveryPlan> {
  const empty: RecoveryPlan = { scene: null, tabs: [], stale: [] };
  try {
    const mine = recoverySessionId();
    const lastChance = readLastChance(projectId);
    const stored = await listRecoveryRecords(projectId);
    if (!recoveryEnabled()) {
      for (const record of stored) if (record.session === mine) await deleteRecoveryRecord(record.docKey, projectId);
      clearLastChance(projectId);
      return empty;
    }
    const live = await liveRecoverySessions();
    const plan = planRecovery(mergeLastChance(stored, lastChance), mine, live);
    for (const record of plan.stale) await deleteRecoveryRecord(record.docKey, projectId);
    for (const record of [...(plan.scene ? [plan.scene] : []), ...plan.tabs]) {
      if (record.session === mine && !lastChance.includes(record)) continue;
      record.session = mine;
      await putRecoveryRecord(record, projectId);
    }
    clearLastChance(projectId);
    return plan;
  } catch (e) {
    Logger.warn(`Could not read the recovery copies: ${(e as Error)?.message ?? e}`, 'Studio');
    return empty;
  }
}

/** Delete one copy brought back that could not be used (its asset is gone). */
export function forgetRecoveryRecord(docKey: string, projectId = activeProjectId()): void {
  void deleteRecoveryRecord(docKey, projectId).catch(() => {});
}
