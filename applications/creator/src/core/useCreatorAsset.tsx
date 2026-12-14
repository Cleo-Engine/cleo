// Saved Creator assets: a mode's document with a name, kept in the shared Creator library
// (app-kit creatorLibrary) that Studio mirrors into each linked project's /Creator folder (Settings ▸ Studio projects).
//
// The modes (Foliage, FX, World, Motion) keep their projects as TABS (`options.tabs`, app/DocumentTabs.tsx): every
// open project is a library asset, and one not saved yet is a DRAFT (`draft` on its meta) that no Studio project
// receives and the Assets explorer does not list. Every change re-publishes the shown project, debounced, so a tab
// reopens as it was; once **Save as Asset** names a draft, Studio follows it within a second. New starts a draft in
// a tab of its own (from the mode's starts, or a copy), so one project never turns into another. Opening an asset
// from the Assets explorer shows its tab. Closing a saved asset's tab leaves it in the library; an edited draft
// asks to be saved or thrown away. The tabs are kept per mode in localStorage.
//
// Without tabs (a Character, the Pose library) the old way holds: one working document, "Scratch" until saved.
//
// A mode whose bake is heavy (FX, Foliage, World: `manualBake`) never bakes on its own. An edit is KEPT (`keep`), a
// draft's as a saved asset's: the edited document is stored with the asset as its `working` copy, quietly (no
// revision, so no Studio project re-imports anything), and the asset shows "Unbaked changes" until the user presses
// Bake (`bake`), which writes the files and the document they came from as a new revision. Reopening the asset, in any
// tab or window, shows the working copy. An asset with no files yet is unbaked whatever its document.

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  creatorChannel, deleteCreatorAsset, duplicateCreatorAsset, getCreatorAsset, getCreatorFiles, hashChunks, isAssetMessage, listCreatorAssets,
  newCreatorAssetId, putCreatorAsset, renameCreatorAsset, saveCreatorDraft, saveCreatorWorkingDoc, type CreatorAssetKind, type CreatorAssetMeta,
  type CreatorFile,
} from '@cleo/app-kit/creatorLibrary';
import { choiceDialog, promptDialog } from '@cleo/app-kit/feedback/dialogStore';
import { closeTab as closeTabState, draftName, emptyTabs, focusTab, keepExisting, markEdited, readTabs, type DocTabs } from './docTabs';
import { toast } from '@cleo/app-kit/feedback/toastStore';
import { Button, cn } from '@cleo/app-kit/ui';
import type { ExportFile } from './generator';
import { subscribeOpen, takeOpen } from './creatorOpen';
import { linkedCount, whereSavedAssetsGo } from '../app/settings/studioLinks';
import { isOwnMirror, recoverablePendingMirror, recoveringQuietly, removePendingMirror, resolveMirror, writePendingMirror } from './pendingMirror';

const PUBLISH_DEBOUNCE_MS = 800;
/** How long an edit settles before its working copy is stored (`keep`). */
const KEEP_DEBOUNCE_MS = 400;
/** How often an edit in progress is mirrored for crash recovery (pendingMirror.ts). */
const MIRROR_MS = 150;
const activeKey = (kind: CreatorAssetKind) => `cleo_creator_active_${kind}`;
const tabsKey = (kind: CreatorAssetKind) => `cleo_creator_tabs_${kind}`;
/** A mode's tabs as stored, or null. */
function readStoredTabs(kind: CreatorAssetKind): DocTabs | null {
  try { return readTabs(JSON.parse(localStorage.getItem(tabsKey(kind)) ?? 'null')); } catch { return null; }
}
/** What a mode's files are named after while it is on Scratch (Download). */
export const SCRATCH_NAME = 'untitled';

export interface PublishInput<D> {
  /** The document the files were built from: a build that finishes after the document moved on is dropped. */
  from: D;
  /** Every file Studio imports, sidecar JSON included. */
  files: ExportFile[];
  /** Files only the Creator reads back (a user's texture overrides). */
  privateFiles?: ExportFile[];
  /**
   * Private files the asset already holds that stay as they are, not sent again: a character's uploaded originals,
   * which never change after the import (store.ts `keepPrivateFiles`).
   */
  keepPrivateFiles?: string[];
  /** The same for files Studio imports (store.ts `keepFiles`): a character's face maps, written once. */
  keepFiles?: string[];
  /**
   * Files too heavy to make on every edit (a skinned model): made once, when the publish actually runs (after
   * the debounce), and used in place of `files` and `privateFiles`.
   */
  build?: () => Promise<{ files: ExportFile[]; privateFiles?: ExportFile[] }>;
}

/** A way to start a new project in a tab: File ▸ New, the tab strip's +. */
export interface TabStart<D> {
  id: string;
  label: string;
  /** Its heading in the menu ("Tree", "Presets"). */
  group?: string;
  description?: string;
  /** The project's name (default: the label). */
  name?: string;
  make: () => D;
}

/** The start that copies the project shown (its document and its private files). */
export const COPY_START = 'copy';

export interface CreatorAssetState<D> {
  kind: CreatorAssetKind;
  /** This mode's saved assets, by name (drafts left out). */
  assets: CreatorAssetMeta[];
  /** Whether `assets` has been read from the library yet. */
  loaded: boolean;
  /** The project shown: a saved asset, or (a mode with tabs) a draft; null on Scratch (a mode without). */
  active: CreatorAssetMeta | null;
  /** The project shown is a saved asset (linked Studio projects receive it), not a draft. */
  shared: boolean;
  /** The name files are written under: the project's, or `untitled` on Scratch. */
  name: string;
  /** The last revision written for the active asset (shown as "synced"). */
  syncedRevision: number | null;
  saveAs: () => Promise<void>;
  /** Show an asset (in its tab, or a new one, in a mode with tabs); null: back to Scratch, or close the tab shown. */
  open: (id: string | null) => Promise<void>;
  rename: () => Promise<void>;
  /** Queue the active asset's files; written after a quiet spell. A no-op on Scratch. */
  publish: (input: PublishInput<D>) => void;
  /** Whether the mode keeps its projects as tabs. */
  tabbed: boolean;
  /** The projects open as tabs, in order (drafts included); empty in a mode without tabs. */
  tabs: CreatorAssetMeta[];
  /** What a new tab can start from: the mode's starts, then a copy of the project shown. */
  starts: TabStart<D>[];
  newTab: (start: TabStart<D>) => Promise<void>;
  /** Close a tab; an edited draft asks to save or discard first. */
  closeTab: (id: string) => Promise<void>;
  renameTab: (id: string) => Promise<void>;
  /** A draft changed since it was made (closing it asks first). */
  isEdited: (id: string) => boolean;
  /** The mode bakes by hand (`options.manualBake`): an edit is kept, never baked, until Bake. */
  manualBake: boolean;
  /** The project shown has edits its last bake does not have. */
  unbaked: boolean;
  /** A tab's project has edits its last bake does not have. */
  isUnbaked: (id: string) => boolean;
  /**
   * Keep an edit (manual-bake modes): the document stored with the asset as its working copy, quietly, and the asset
   * marked unbaked while it differs from the last bake. `signature`: what counts as a change (default: the document);
   * `privateFiles`: the asset's private files as edited (a world's masks), stored with it. `id`: the asset the edit is
   * of, when it was made before an await (ignored unless that asset is still the one shown).
   */
  keep: (doc: D, options?: { id?: string; signature?: string; privateFiles?: ExportFile[] }) => void;
  /**
   * Bake: write `input`'s files and document now, as a new revision (Studio follows); its working copy goes. `id`: the
   * asset the bake was started for (default: the one shown), so a long bake lands where it began; `signature` as `keep`.
   */
  bake: (input: PublishInput<D>, options?: { id?: string; signature?: string }) => Promise<boolean>;
}

export interface CreatorAssetOptions<D = unknown> {
  /**
   * The Assets explorer asked to open an asset of this kind. Without it the asset is opened as the working
   * document; with it, the mode decides (the Motion Creator opens a Pose asset in its Pose view).
   */
  onExternalOpen?: (id: string) => void;
  /** An asset of this kind was written (after a publish). */
  onPublished?: (meta: CreatorAssetMeta) => void;
  /**
   * The mode's bake is heavy (a simulation, a full-resolution world, an impostor): edits are kept (`keep`) and baked
   * only when the user asks (`bake`), never on their own.
   */
  manualBake?: boolean;
  /**
   * The mode's projects as tabs: each open project a library asset, an unsaved one a DRAFT (no Studio project
   * receives it until Save as Asset). `starts`: what New offers (the first makes a fresh tab when the last closes);
   * `noun`: names an untitled draft ("Untitled foliage").
   */
  tabs?: { starts: TabStart<D>[]; noun: string };
}

const toFile = (f: ExportFile): CreatorFile => ({ name: f.name, mime: f.mime, blob: new Blob([f.bytes as BlobPart], { type: f.mime }) });

/** The sidecar among the files (`*.json` with a `generator`), parsed. */
function sidecarOf(files: ExportFile[]): Record<string, unknown> | null {
  for (const f of files) {
    if (!f.name.endsWith('.json')) continue;
    try {
      const j = JSON.parse(new TextDecoder().decode(f.bytes));
      if (j && typeof j === 'object' && 'generator' in j) return j;
    } catch { /* not the sidecar */ }
  }
  return null;
}

/**
 * Write an asset's document and files to the library (a new revision when anything changed): what a
 * publish does, also used to write assets that are not the one being edited (a motion that uses a pose
 * just changed, a migrated pose or variant).
 */
export async function writeCreatorAsset(input: {
  id: string; kind: CreatorAssetKind; name: string; doc: unknown; files: ExportFile[]; privateFiles?: ExportFile[];
  keepPrivateFiles?: string[]; keepFiles?: string[]; thumbnail?: string; draft?: boolean;
}): Promise<CreatorAssetMeta | null> {
  const { files, privateFiles = [], keepPrivateFiles = [], keepFiles = [] } = input;
  const enc = new TextEncoder();
  // A kept file counts by name: its bytes are the ones already stored, and they do not change.
  const contentHash = hashChunks([enc.encode(JSON.stringify(input.doc)), ...files.map(f => enc.encode(f.name)), ...files.map(f => f.bytes),
                                  ...privateFiles.map(f => f.bytes), ...keepPrivateFiles.map(n => enc.encode(`keep:${n}`)), ...keepFiles.map(n => enc.encode(`keep-file:${n}`))]);
  return putCreatorAsset({
    id: input.id, kind: input.kind, name: input.name, doc: input.doc, sidecar: sidecarOf(files),
    files: files.map(toFile), privateFiles: privateFiles.map(toFile), keepPrivateFiles, keepFiles, contentHash, thumbnail: input.thumbnail,
    ...(input.draft ? { draft: true } : {}),
  });
}

/** A new library asset (an id of its kind), written at once; `draft`: a tab's unsaved project (no Studio sees it). */
export async function createCreatorAsset(kind: CreatorAssetKind, name: string, doc: unknown, files: ExportFile[] = [], thumbnail?: string,
                                         draft = false): Promise<string> {
  const id = newCreatorAssetId(kind);
  await writeCreatorAsset({ id, kind, name, doc, files, thumbnail, draft });
  return id;
}

/**
 * The mode's saved assets and the active one. `doc`/`setDoc` are the mode's document; `restore` hands
 * back an opened asset's private files (texture overrides) so the mode can re-apply them -- every open, an empty list
 * when it has none -- with the id they belong to. Only the latest open restores: one overtaken by another is dropped.
 */
export function useCreatorAsset<D>(kind: CreatorAssetKind, doc: D, setDoc: (d: D) => void,
                                   restore?: (files: CreatorFile[], id: string) => void,
                                   /** A small PNG data URL of the stage, for the Assets explorer's card. */
                                   capture?: () => Promise<string>,
                                   options: CreatorAssetOptions<D> = {}): CreatorAssetState<D> {
  const captureRef = useRef(capture);
  captureRef.current = capture;
  const optionsRef = useRef(options);
  optionsRef.current = options;
  // Fixed for the hook's life: a mode keeps tabs or it does not.
  const tabbed = useRef(!!options.tabs).current;
  /** This kind's assets, drafts included. */
  const [all, setAll] = useState<CreatorAssetMeta[]>([]);
  const allRef = useRef(all);
  const [loaded, setLoaded] = useState(false);
  const [tabs, setTabsState] = useState<DocTabs>(() => (tabbed ? readStoredTabs(kind) : null) ?? emptyTabs());
  const tabsRef = useRef(tabs);
  const setTabs = (t: DocTabs) => {
    tabsRef.current = t;
    setTabsState(t);
    try { localStorage.setItem(tabsKey(kind), JSON.stringify(t)); } catch { /* quota */ }
  };
  const [activeId, setActiveId] = useState<string | null>(() => (tabbed ? tabs.active : localStorage.getItem(activeKey(kind))));
  const [syncedRevision, setSynced] = useState<number | null>(null);
  const docRef = useRef(doc);
  docRef.current = doc;

  // --- crash recovery: the latest edit, mirrored to localStorage as it is made (pendingMirror.ts) ---
  /** The document `open` showed: what the asset holds, so not an edit. */
  const openedDoc = useRef<{ id: string; doc: unknown } | null>(null);
  /** An edit waiting to be mirrored (written at most every MIRROR_MS while editing goes on, and at once as the page goes). */
  const mirrorWaiting = useRef<{ id: string; doc: unknown } | null>(null);
  /** The document the stored mirror holds, by identity: the write that lands it deletes the mirror. */
  const mirrored = useRef<{ id: string; doc: unknown } | null>(null);
  const mirrorTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const writeMirror = () => {
    if (mirrorTimer.current) { clearTimeout(mirrorTimer.current); mirrorTimer.current = null; }
    const m = mirrorWaiting.current;
    mirrorWaiting.current = null;
    if (!m) return;
    if (writePendingMirror(m.id, m.doc)) mirrored.current = m;
    else if (mirrored.current?.id === m.id) mirrored.current = null;
  };
  /** The library now holds `d` for `id`: a mirror of exactly that document is no longer ahead of it. */
  const landed = (id: string, d: unknown) => {
    const waiting = mirrorWaiting.current;
    if (waiting?.id === id && waiting.doc === d) {
      mirrorWaiting.current = null;
      if (mirrorTimer.current) { clearTimeout(mirrorTimer.current); mirrorTimer.current = null; }
    }
    if (mirrored.current?.id === id && mirrored.current.doc === d) { removePendingMirror(id); mirrored.current = null; }
  };
  /** Forget `id`'s unsaved edits on purpose (its draft thrown away, the asset deleted, Discard). */
  const forgetMirror = (id: string) => {
    if (mirrorWaiting.current?.id === id) mirrorWaiting.current = null;
    if (mirrored.current?.id === id) mirrored.current = null;
    removePendingMirror(id);
  };
  useEffect(() => {
    const id = activeRef.current;
    const opened = openedDoc.current;
    if (!id || !opened || opened.id !== id || doc === opened.doc) return;
    mirrorWaiting.current = { id, doc };
    // A throttle, not a debounce: a drag that never pauses is still mirrored as it goes.
    if (!mirrorTimer.current) mirrorTimer.current = setTimeout(writeMirror, MIRROR_MS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc]);
  useEffect(() => {
    // As the page goes (a reload, a closed window, a hidden tab that may be discarded): the last edit, now.
    const now = () => writeMirror();
    const hidden = () => { if (document.visibilityState === 'hidden') writeMirror(); };
    window.addEventListener('pagehide', now);
    document.addEventListener('visibilitychange', hidden);
    return () => { writeMirror(); window.removeEventListener('pagehide', now); document.removeEventListener('visibilitychange', hidden); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const refresh = useCallback(async () => {
    const list = (await listCreatorAssets()).filter(a => a.kind === kind && !a.deleted).sort((a, b) => a.name.localeCompare(b.name));
    allRef.current = list;
    setAll(list);
    setLoaded(true);
    return list;
  }, [kind]);

  const activeRef = useRef(activeId);
  activeRef.current = activeId;
  const choose = (id: string | null) => {
    setActiveId(id);
    activeRef.current = id;
    setSynced(null);
    if (tabbed) { if (id) setTabs(focusTab(tabsRef.current, id)); return; }
    if (id) localStorage.setItem(activeKey(kind), id); else localStorage.removeItem(activeKey(kind));
  };
  const active = all.find(a => a.id === activeId) ?? null;

  // --- publishing, debounced ---
  const pending = useRef<{ input: PublishInput<D>; id: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useCallback(async () => {
    timer.current = null;
    const job = pending.current;
    pending.current = null;
    if (!job || job.input.from !== docRef.current) return;
    const meta = await getCreatorAsset(job.id);
    if (!meta || meta.deleted) return;
    let thumbnail: string | undefined;
    try { thumbnail = await captureRef.current?.() || undefined; } catch { /* a missing picture is fine */ }
    try {
      // The heavy files, made now (once per publish, not per edit).
      const built = job.input.build ? await job.input.build() : null;
      // The document the files were built from (the working one when the job was taken; it may have moved
      // on, or gone, while the thumbnail was taken).
      const written = await writeCreatorAsset({
        id: meta.id, kind, name: meta.name, doc: job.input.from, files: built?.files ?? job.input.files,
        privateFiles: built ? built.privateFiles : job.input.privateFiles, keepPrivateFiles: job.input.keepPrivateFiles, keepFiles: job.input.keepFiles, thumbnail,
      });
      setSynced(written?.revision ?? meta.revision);
      if (written) optionsRef.current.onPublished?.(written);
      landed(job.id, job.input.from);
    } catch (e) {
      toast.error(String((e as Error)?.message ?? e), { title: 'Could not save the asset' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);
  const flushNow = async () => { if (timer.current) { clearTimeout(timer.current); await flush(); } };

  // --- manual bakes: the working copy, and what the last bake was of ---
  const manualBake = !!options.manualBake;
  /**
   * What the shown asset's last bake was of, by signature: undefined until the first edit after opening it clean (that
   * document is the baked one), null when it opened unbaked (only a bake makes it clean again).
   */
  const baked = useRef<{ id: string; sig: string | null | undefined } | null>(null);
  const [unbaked, setUnbaked] = useState(false);
  const keepJob = useRef<{ id: string; doc: D; dirty: boolean; privateFiles?: ExportFile[] } | null>(null);
  const keepTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** An asset's working copy changed: the list follows without a read, for the tabs' marks. */
  const noteWorking = (id: string, working: unknown) => {
    const list = allRef.current.map(a => (a.id !== id ? a : working === undefined ? (({ working: _w, ...rest }) => rest)(a) : { ...a, working }));
    allRef.current = list;
    setAll(list);
  };
  const writeKept = async () => {
    keepTimer.current = null;
    const job = keepJob.current;
    keepJob.current = null;
    if (!job) return;
    const files = job.privateFiles?.map(toFile);
    if (await saveCreatorWorkingDoc(job.id, job.dirty ? job.doc : null, files)) {
      noteWorking(job.id, job.dirty ? job.doc : undefined);
      landed(job.id, job.doc);
    }
  };
  const keepNow = async () => { if (keepTimer.current) { clearTimeout(keepTimer.current); await writeKept(); } };
  const keep = useCallback((d: D, opts: { id?: string; signature?: string; privateFiles?: ExportFile[] } = {}) => {
    const id = activeRef.current;
    const b = baked.current;
    if (!manualBake || !id || !b || b.id !== id || (opts.id && opts.id !== id)) return;
    const sig = opts.signature ?? JSON.stringify(d);
    noteEdit(id, sig);
    if (b.sig === undefined) b.sig = sig;
    const dirty = b.sig !== sig;
    setUnbaked(dirty);
    const was = allRef.current.find(a => a.id === id)?.working !== undefined;
    // Nothing to write: the library holds this document already, so its mirror is not ahead of it.
    if (!dirty && !was && !opts.privateFiles) { landed(id, d); return; }
    // Private files waiting from an earlier edit still go, unless this one brings newer.
    const waiting = keepJob.current?.id === id ? keepJob.current.privateFiles : undefined;
    keepJob.current = { id, doc: d, dirty, privateFiles: opts.privateFiles ?? waiting };
    if (keepTimer.current) clearTimeout(keepTimer.current);
    keepTimer.current = setTimeout(() => { void writeKept(); }, KEEP_DEBOUNCE_MS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manualBake]);
  useEffect(() => () => { if (keepTimer.current) { clearTimeout(keepTimer.current); void writeKept(); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const bake = async (input: PublishInput<D>, opts: { id?: string; signature?: string } = {}): Promise<boolean> => {
    const id = opts.id ?? activeRef.current;
    if (!id) return false;
    // A pending working copy of this asset is older than this bake.
    if (keepTimer.current && keepJob.current?.id === id) { clearTimeout(keepTimer.current); keepTimer.current = null; keepJob.current = null; }
    const meta = await getCreatorAsset(id);
    if (!meta || meta.deleted) return false;
    let thumbnail: string | undefined;
    // The stage pictures the asset only while it is the one shown.
    if (activeRef.current === id) try { thumbnail = await captureRef.current?.() || undefined; } catch { /* a missing picture is fine */ }
    try {
      const built = input.build ? await input.build() : null;
      const written = await writeCreatorAsset({
        id, kind, name: meta.name, doc: input.from, files: built?.files ?? input.files,
        privateFiles: built ? built.privateFiles : input.privateFiles, keepPrivateFiles: input.keepPrivateFiles, keepFiles: input.keepFiles, thumbnail,
      });
      if (activeRef.current === id) setSynced(written?.revision ?? meta.revision);
      if (written) optionsRef.current.onPublished?.(written);
      // A bake the library already had (the same document and files) writes nothing: its working copy goes all the same.
      else await saveCreatorWorkingDoc(id, null);
      landed(id, input.from);
    } catch (e) {
      toast.error(String((e as Error)?.message ?? e), { title: 'Could not bake the asset' });
      return false;
    }
    noteWorking(id, undefined);
    if (activeRef.current === id) {
      baked.current = { id, sig: opts.signature ?? JSON.stringify(input.from) };
      // Edited while it baked: still unbaked, and the working copy kept.
      const moved = JSON.stringify(docRef.current) !== JSON.stringify(input.from);
      setUnbaked(moved);
      if (moved) { keepJob.current = { id, doc: docRef.current, dirty: true }; await writeKept(); }
    }
    await refresh();
    return true;
  };
  // The document a tab showed first: a later publish (or keep) of another one marks the tab edited.
  const baseline = useRef<{ id: string; json: string } | null>(null);
  function noteEdit(id: string, json: string) {
    if (!tabbed || tabsRef.current.edited.includes(id)) return;
    if (baseline.current?.id !== id) baseline.current = { id, json };
    else if (baseline.current.json !== json) setTabs(markEdited(tabsRef.current, id));
  }
  const publish = useCallback((input: PublishInput<D>) => {
    if (!activeId || input.from !== docRef.current) return;
    noteEdit(activeId, JSON.stringify(input.from));
    pending.current = { input, id: activeId };
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { void flush(); }, PUBLISH_DEBOUNCE_MS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, flush]);
  // Leaving the mode (or the page) writes what is queued rather than dropping it.
  useEffect(() => () => { if (timer.current) { clearTimeout(timer.current); void flush(); } }, [flush]);
  useEffect(() => {
    const leave = () => {
      if (timer.current) { clearTimeout(timer.current); void flush(); }
      if (keepTimer.current) { clearTimeout(keepTimer.current); void writeKept(); }
    };
    window.addEventListener('pagehide', leave);
    return () => window.removeEventListener('pagehide', leave);
  }, [flush]);

  // Each open takes a number; an open overtaken by a later one (two asked at once, a slow read) stops where it is.
  const openSeq = useRef(0);
  const open = async (id: string | null) => {
    if (!id && tabbed) { if (activeRef.current) await closeTab(activeRef.current); return; }
    const seq = ++openSeq.current;
    await flushNow();
    if (seq !== openSeq.current) return;
    if (!id) { choose(null); return; }
    await keepNow();
    if (seq !== openSeq.current) return;
    const meta = await getCreatorAsset(id);
    if (seq !== openSeq.current || !meta || meta.deleted) return;
    baseline.current = null;
    choose(id);
    // A manual-bake mode reopens the asset as it was being edited: its working copy, unbaked until the next bake (as is
    // one never baked). What the library holds is what Studio has: nothing to sync until a bake.
    const working = manualBake && meta.working !== undefined;
    const never = manualBake && !meta.fileNames.length;
    baked.current = { id, sig: working || never ? null : undefined };
    setUnbaked(working || never);
    if (manualBake) setSynced(meta.revision);
    let shown = working ? meta.working : meta.doc;
    const held = shown;
    // Edits the library never got (a crash, a reload, a mode not ready to write them): the project opens with them,
    // unbaked, and they are written as any edit is.
    const mirror = await recoverablePendingMirror(id);
    if (seq !== openSeq.current) return;
    const verdict = resolveMirror(shown, mirror);
    if (mirror && verdict === 'recover') {
      shown = mirror.doc;
      mirrored.current = { id, doc: shown };
      if (manualBake) { baked.current = { id, sig: null }; setUnbaked(true); }
      if (!isOwnMirror(mirror) && !recoveringQuietly()) announceRecovered(id, meta.name, held, meta.working);
    } else if (verdict === 'stale') {
      forgetMirror(id);
    }
    openedDoc.current = { id, doc: shown };
    if (shown) setDoc(shown as D);
    if (!restore) return;
    const files = meta.privateFileNames.length ? await getCreatorFiles(id, meta.privateFileNames) : [];
    if (seq === openSeq.current) restore(files, id);
  };

  /**
   * Say that `id` opened with edits a crash or a reload took away, with a way back to what the library held (`held`:
   * the document it showed; `heldWorking`: a manual-bake mode's working copy then).
   */
  const announceRecovered = (id: string, name: string, held: unknown, heldWorking: unknown) => {
    toast.info(`${name} is back as it was before Cleo Creator closed.`, {
      title: 'Recovered unsaved changes',
      duration: 0,
      actions: [{
        label: 'Discard',
        run: () => void (async () => {
          forgetMirror(id);
          if (activeRef.current !== id) return;
          if (manualBake) {
            // The working copy back as it was, then the project opened again from it.
            await keepNow();
            await saveCreatorWorkingDoc(id, heldWorking ?? null);
            await refresh();
            await open(id);
          } else if (held) {
            // Written back as an edit is.
            setDoc(held as D);
          }
        })(),
      }],
    });
  };

  // --- tabs ---
  const untitled = () => draftName(`Untitled ${optionsRef.current.tabs?.noun ?? kind}`, allRef.current.map(a => a.name));
  /** A draft of `doc`, written at once; its id. */
  const makeDraft = (d: D, name: string) => createCreatorAsset(kind, name, d, [], undefined, true);
  /** `id`'s tab gone: the neighbour shown, or a fresh draft when it was the last. */
  const dropTab = async (id: string) => {
    const wasActive = activeRef.current === id;
    let t = closeTabState(tabsRef.current, id);
    if (!t.open.length) {
      const first = optionsRef.current.tabs?.starts[0];
      const fresh = await makeDraft(first ? first.make() : docRef.current, first ? draftName(first.name ?? first.label, allRef.current.map(a => a.name)) : untitled());
      t = focusTab(t, fresh);
      await refresh();
    }
    setTabs(t);
    if (wasActive || activeRef.current !== t.active) await open(t.active);
  };
  const closeTab = async (id: string) => {
    const meta = allRef.current.find(a => a.id === id) ?? await getCreatorAsset(id);
    let discard = false;
    if (meta?.draft) {
      if (tabsRef.current.edited.includes(id)) {
        const choice = await choiceDialog({
          title: `Close ${meta.name}?`,
          message: 'It is a draft: no Studio project has it, and closing it throws it away. Save it as an asset to keep it.',
          choices: [{ id: 'discard', label: 'Discard', tone: 'danger' }, { id: 'save', label: 'Save as Asset…' }],
        });
        if (!choice) return;
        if (choice === 'save') {
          if (activeRef.current !== id) await open(id);
          await saveAs();
          if ((await getCreatorAsset(id))?.draft) return;
        } else discard = true;
      } else discard = true;
    }
    if (activeRef.current === id) { await flushNow(); await keepNow(); }
    await dropTab(id);
    if (discard) { forgetMirror(id); await deleteCreatorAsset(id); }
    await refresh();
  };
  const newTab = async (start: TabStart<D>) => {
    await flushNow();
    const name = draftName(start.name ?? start.label, allRef.current.map(a => a.name));
    let id: string | null = null;
    if (start.id === COPY_START && activeRef.current) id = (await duplicateCreatorAsset(activeRef.current, name, { draft: true }))?.id ?? null;
    else id = await makeDraft(start.make(), name);
    if (!id) return;
    await refresh();
    await open(id);
  };
  const renameTab = async (id: string) => {
    const meta = allRef.current.find(a => a.id === id);
    if (!meta) return;
    const name = await promptDialog({
      title: meta.draft ? 'Rename draft' : 'Rename asset', defaultValue: meta.name, confirmLabel: 'Rename',
      message: meta.draft ? undefined : 'The files it writes, and its copy in Studio, take the new name.',
      validate: v => v.trim() ? null : 'Give it a name.',
    });
    if (name && name.trim() !== meta.name) { await renameCreatorAsset(id, name.trim()); await refresh(); }
  };

  // The library, read once and followed; a mode with tabs starts on them (made from today's single document the
  // first time: the asset that was open, else Scratch as a draft, so nothing is lost).
  useEffect(() => {
    void (async () => {
      const list = await refresh();
      const exists = (id: string) => list.some(a => a.id === id);
      if (!tabbed) { if (activeRef.current && !exists(activeRef.current)) choose(null); return; }
      let t = keepExisting(tabsRef.current, exists);
      if (!t.open.length) {
        const legacy = localStorage.getItem(activeKey(kind));
        t = focusTab(t, legacy && exists(legacy) ? legacy : await makeDraft(docRef.current, untitled()));
        localStorage.removeItem(activeKey(kind));
        await refresh();
      }
      setTabs(t);
      await open(t.active);
    })();
    return creatorChannel().subscribe(msg => {
      if (!isAssetMessage(msg)) return;
      void refresh().then(list => {
        if (msg.type !== 'delete' || list.some(a => a.id === msg.id)) return;
        forgetMirror(msg.id);
        // Deleted (in the Assets explorer, or another window): its tab closes; without tabs, back to Scratch.
        if (tabbed) { if (tabsRef.current.open.includes(msg.id)) void dropTab(msg.id); }
        else if (msg.id === activeRef.current) choose(null);
      });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refresh]);

  // An asset the Assets explorer asked this tool to open: one waiting from before it mounted, or a later one.
  const openRef = useRef<(id: string | null) => Promise<void>>(async () => {});
  useEffect(() => {
    const take = () => {
      const id = takeOpen(kind);
      if (!id) return;
      if (optionsRef.current.onExternalOpen) optionsRef.current.onExternalOpen(id);
      else void openRef.current(id);
    };
    take();
    return subscribeOpen(take);
  }, [kind]);
  openRef.current = open;

  const askName = async (title: string, defaultValue: string) => promptDialog({
    title, defaultValue, confirmLabel: 'Save',
    message: await whereSavedAssetsGo(manualBake),
    validate: v => v.trim() ? null : 'Give the asset a name.',
  });

  /** How the saved toast ends: when Studio gets it. */
  const savedSyncs = manualBake ? ': Studio receives each Bake' : ' and syncs to Studio';
  const saveAs = async () => {
    const shown = allRef.current.find(a => a.id === activeRef.current) ?? null;
    // A draft becomes the asset: same tab, from now on received by the linked Studio projects.
    if (tabbed && shown?.draft) {
      const name = await askName('Save as asset', shown.name);
      if (!name) return;
      await flushNow();
      await keepNow();
      await saveCreatorDraft(shown.id, name.trim());
      await refresh();
      setTabs(markEdited(tabsRef.current, shown.id, false));
      toast.success(`${name.trim()} is saved${await linkedCount() === 0 ? ': no Studio project is linked yet (Settings ▸ Studio projects)' : savedSyncs}.`);
      return;
    }
    const name = await askName('Save as asset', shown ? `${shown.name} copy` : '');
    if (!name) return;
    // An empty first revision; the mode's next build publishes its files into it.
    const id = await createCreatorAsset(kind, name.trim(), docRef.current);
    await refresh();
    if (tabbed) await open(id); else choose(id);
    toast.success(`${name.trim()} is saved${await linkedCount() === 0 ? ': no Studio project is linked yet (Settings ▸ Studio projects)' : savedSyncs}.`);
  };

  const rename = async () => { if (active) await renameTab(active.id); };

  const starts: TabStart<D>[] = tabbed
    ? [...(options.tabs?.starts ?? []), ...(active ? [{ id: COPY_START, label: `Copy of ${active.name}`, group: 'This project', make: () => docRef.current }] : [])]
    : [];
  return {
    kind, assets: all.filter(a => !a.draft), loaded, active, shared: !!active && !active.draft, name: active?.name ?? SCRATCH_NAME,
    syncedRevision, saveAs, open, rename, publish,
    tabbed, tabs: tabbed ? tabs.open.map(id => all.find(a => a.id === id)).filter((a): a is CreatorAssetMeta => !!a) : [],
    starts, newTab, closeTab, renameTab, isEdited: id => tabs.edited.includes(id),
    manualBake, unbaked, keep, bake,
    isUnbaked: id => {
      if (!manualBake) return false;
      if (id === activeId) return unbaked;
      const a = all.find(x => x.id === id);
      return !!a && (a.working !== undefined || !a.fileNames.length);
    },
  };
}

/**
 * A manual-bake mode's Bake button (`CreatorAssetState.bake`): the primary colour while the project shown has edits its
 * last bake does not, quiet once baked. `onBake` runs the mode's bake and hands its files to `state.bake`.
 */
export function BakeButton<D>({ state, onBake, busy, title }: {
  state: CreatorAssetState<D>; onBake: () => void; busy?: boolean; title?: string;
}) {
  if (!state.manualBake || !state.active) return null;
  const tip = title ?? (state.unbaked
    ? `Unbaked changes: ${state.shared ? 'Studio keeps the last bake until this one' : 'bake before saving it as an asset, or after'}`
    : 'Baked: Studio has this version');
  return (
    <Button size='sm' variant={state.unbaked ? 'primary' : 'default'} disabled={busy} onClick={onBake} title={tip}
            aria-label={state.unbaked ? 'Bake (unbaked changes)' : 'Bake'}>
      {busy ? 'Baking…' : 'Bake'}
    </Button>
  );
}

/**
 * The toolbar's asset chip: which document this is -- Scratch, or a saved asset's name with a dot that is
 * green once the last change reached the library. Status only: saving, renaming and closing it are the
 * menu bar's File menu (App.tsx); open, duplicate, move and delete are the Assets explorer's.
 */
export function AssetStatus<D>({ state }: { state: CreatorAssetState<D> }) {
  const { active, syncedRevision } = state;
  if (!active) {
    return <span className='text-ui-sm text-dim px-1' title='Not shared: this document lives in the browser until it is saved as an asset (File ▸ Save as Asset…)'>Scratch</span>;
  }
  return (
    <span title={`${active.name} · ${syncedRevision ? `synced (revision ${syncedRevision})` : 'saving…'}`}
          className='flex items-center gap-1.5 max-w-[220px] rounded border border-border bg-surface-raised/60 px-2 py-0.5 text-ui-sm text-fg'>
      <span className={cn('inline-block h-2 w-2 shrink-0 rounded-full', syncedRevision ? 'bg-success' : 'bg-warning')} />
      <span className='truncate'>{active.name}</span>
    </span>
  );
}
