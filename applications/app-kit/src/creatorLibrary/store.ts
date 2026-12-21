// The Creator library's storage: its own IndexedDB database, `cleo_creator`, beside Studio's `cleo`.
//
// Its own database rather than a store in `cleo`: adding one there means a version bump, which a Studio
// tab still open at the old version blocks, and a project delete sweeps `cleo` by prefix. Three stores:
//   'assets'    id -> CreatorAssetMeta. Small; listing reads only this.
//   'files'     `${id}/${name}` -> { mime, blob }. The payloads, read only for the asset being imported.
//   'settings'  'links' | 'directory' -> which Studio projects the assets go to (links.ts). Version 2's: a
//               window still open at version 1 steps aside (onversionchange) and loses the library until reloaded.
//
// The backend is an interface so the tests run on a Map; the browser uses IndexedDB.

import { creatorChannel } from './channel';
import { applyLinkChange, emptyLinkSettings, type CreatorLinkSettings, type CreatorSettingKey, type LinkChange, type StudioProjectDirectory } from './links';
import type { CreatorAssetKind, CreatorAssetMeta, CreatorFile } from './types';
import { listStudioModels, readStudioModel, type StudioModelRecord, type StudioModelSummary } from './studioModels';

export interface CreatorBackend {
  all(): Promise<CreatorAssetMeta[]>;
  get(id: string): Promise<CreatorAssetMeta | null>;
  files(id: string, names: string[]): Promise<CreatorFile[]>;
  /** One atomic write: the meta, the files given, and the file names to drop. */
  write(meta: CreatorAssetMeta, put: CreatorFile[], drop: string[]): Promise<void>;
  /**
   * One file added to (or replaced in) a stored asset, its name joined to the public or private list, read
   * and written in ONE transaction so two concurrent adds both keep their names. False: no such asset.
   */
  addFile(id: string, file: CreatorFile, isPrivate: boolean): Promise<boolean>;
  /** A settings record (links.ts), or null when none is stored. */
  setting(key: CreatorSettingKey): Promise<unknown>;
  /** One change to the link settings, read and written in ONE transaction. Returns the settings stored. */
  updateLinks(change: LinkChange): Promise<CreatorLinkSettings>;
  /**
   * The first link settings: `linked` written only when no settings are stored yet, so two Studio tabs
   * migrating at once cannot undo a choice made in between. Returns the settings stored.
   */
  initLinks(linked: string[]): Promise<CreatorLinkSettings>;
  /** Replace a settings record (Studio's project directory). */
  putSetting(key: CreatorSettingKey, value: unknown): Promise<void>;
  /**
   * A Studio project's models (all, or those of `ids`), read from Studio's own storage (studioModels.ts): what the
   * backend can reach where it runs, so through the storage frame when the Creator is on a site of its own.
   */
  studioModels(projectId: string, ids?: string[]): Promise<StudioModelSummary[]>;
  /** One model of a Studio project with its textures, linked materials and clips; null when it is not there. */
  studioModel(projectId: string, modelId: string): Promise<StudioModelRecord | null>;
}

/** The meta with `name` in the public or private list (and out of the other). */
function withFileName(meta: CreatorAssetMeta, name: string, isPrivate: boolean): CreatorAssetMeta {
  const pub = meta.fileNames.filter(n => n !== name), priv = meta.privateFileNames.filter(n => n !== name);
  return { ...meta, fileNames: isPrivate ? pub : [...pub, name], privateFileNames: isPrivate ? [...priv, name] : priv };
}

// --- IndexedDB ------------------------------------------------------------------------------------

const DB_NAME = 'cleo_creator';
const VERSION = 2;
const ASSETS = 'assets';
const FILES = 'files';
const SETTINGS = 'settings';

let dbPromise: Promise<IDBDatabase> | null = null;
function openCreatorDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(ASSETS)) db.createObjectStore(ASSETS);
      if (!db.objectStoreNames.contains(FILES)) db.createObjectStore(FILES);
      if (!db.objectStoreNames.contains(SETTINGS)) db.createObjectStore(SETTINGS);
    };
    req.onblocked = () => reject(new Error('Creator library upgrade blocked: close Cleo in other tabs and reload'));
    req.onsuccess = () => {
      const db = req.result;
      // A later version opening elsewhere: step aside rather than block it.
      db.onversionchange = () => { db.close(); dbPromise = null; };
      resolve(db);
    };
    req.onerror = () => { dbPromise = null; reject(req.error); };
  });
  return dbPromise;
}

const done = (tx: IDBTransaction) => new Promise<void>((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onerror = () => reject(tx.error);
  tx.onabort = () => reject(tx.error);
});
const result = <T>(req: IDBRequest) => new Promise<T>((resolve, reject) => {
  req.onsuccess = () => resolve(req.result as T);
  req.onerror = () => reject(req.error);
});

export const indexedDbBackend: CreatorBackend = {
  async all() {
    const db = await openCreatorDB();
    return result<CreatorAssetMeta[]>(db.transaction(ASSETS, 'readonly').objectStore(ASSETS).getAll());
  },
  async get(id) {
    const db = await openCreatorDB();
    return (await result<CreatorAssetMeta | undefined>(db.transaction(ASSETS, 'readonly').objectStore(ASSETS).get(id))) ?? null;
  },
  async files(id, names) {
    const db = await openCreatorDB();
    const store = db.transaction(FILES, 'readonly').objectStore(FILES);
    const out: CreatorFile[] = [];
    for (const name of names) {
      const row = await result<{ mime: string; blob: Blob } | undefined>(store.get(`${id}/${name}`));
      if (row) out.push({ name, mime: row.mime, blob: row.blob });
    }
    return out;
  },
  async write(meta, put, drop) {
    const db = await openCreatorDB();
    const tx = db.transaction([ASSETS, FILES], 'readwrite');
    const files = tx.objectStore(FILES);
    for (const name of drop) files.delete(`${meta.id}/${name}`);
    for (const f of put) files.put({ mime: f.mime, blob: f.blob }, `${meta.id}/${f.name}`);
    tx.objectStore(ASSETS).put(meta, meta.id);
    return done(tx);
  },
  async addFile(id, file, isPrivate) {
    const db = await openCreatorDB();
    const tx = db.transaction([ASSETS, FILES], 'readwrite');
    const assets = tx.objectStore(ASSETS);
    let found = false;
    const req = assets.get(id);
    req.onsuccess = () => {
      const meta = req.result as CreatorAssetMeta | undefined;
      if (!meta || meta.deleted) return;
      found = true;
      tx.objectStore(FILES).put({ mime: file.mime, blob: file.blob }, `${id}/${file.name}`);
      assets.put(withFileName(meta, file.name, isPrivate), id);
    };
    await done(tx);
    return found;
  },
  async setting(key) {
    const db = await openCreatorDB();
    return (await result<unknown>(db.transaction(SETTINGS, 'readonly').objectStore(SETTINGS).get(key))) ?? null;
  },
  async updateLinks(change) {
    const db = await openCreatorDB();
    const tx = db.transaction(SETTINGS, 'readwrite');
    const store = tx.objectStore(SETTINGS);
    let next = emptyLinkSettings();
    const req = store.get('links');
    req.onsuccess = () => {
      next = applyLinkChange(req.result as CreatorLinkSettings | undefined, change);
      store.put(next, 'links');
    };
    await done(tx);
    return next;
  },
  async initLinks(linked) {
    const db = await openCreatorDB();
    const tx = db.transaction(SETTINGS, 'readwrite');
    const store = tx.objectStore(SETTINGS);
    let stored = emptyLinkSettings();
    const req = store.get('links');
    req.onsuccess = () => {
      if (req.result) { stored = req.result as CreatorLinkSettings; return; }
      stored = applyLinkChange(null, { link: linked.map(project => ({ project, on: true })) });
      store.put(stored, 'links');
    };
    await done(tx);
    return stored;
  },
  studioModels: (projectId, ids) => listStudioModels(projectId, ids),
  studioModel: (projectId, modelId) => readStudioModel(projectId, modelId),
  async putSetting(key, value) {
    const db = await openCreatorDB();
    const tx = db.transaction(SETTINGS, 'readwrite');
    tx.objectStore(SETTINGS).put(value, key);
    return done(tx);
  },
};

/** A backend on a Map: the tests', and anywhere IndexedDB is missing. */
export function memoryBackend(): CreatorBackend {
  const assets = new Map<string, CreatorAssetMeta>();
  const files = new Map<string, CreatorFile>();
  const settings = new Map<CreatorSettingKey, unknown>();
  return {
    async all() { return [...assets.values()].map(m => structuredClone(m)); },
    async get(id) { const m = assets.get(id); return m ? structuredClone(m) : null; },
    async files(id, names) { return names.map(n => files.get(`${id}/${n}`)).filter((f): f is CreatorFile => !!f); },
    async write(meta, put, drop) {
      for (const n of drop) files.delete(`${meta.id}/${n}`);
      for (const f of put) files.set(`${meta.id}/${f.name}`, f);
      assets.set(meta.id, structuredClone(meta));
    },
    async addFile(id, file, isPrivate) {
      const meta = assets.get(id);
      if (!meta || meta.deleted) return false;
      files.set(`${id}/${file.name}`, file);
      assets.set(id, withFileName(meta, file.name, isPrivate));
      return true;
    },
    async setting(key) { const v = settings.get(key); return v === undefined ? null : structuredClone(v); },
    async updateLinks(change) {
      const next = applyLinkChange(settings.get('links') as CreatorLinkSettings | undefined, change);
      settings.set('links', next);
      return structuredClone(next);
    },
    async initLinks(linked) {
      if (!settings.has('links')) settings.set('links', applyLinkChange(null, { link: linked.map(project => ({ project, on: true })) }));
      return structuredClone(settings.get('links') as CreatorLinkSettings);
    },
    async putSetting(key, value) { settings.set(key, structuredClone(value)); },
    // No Studio beside a Map.
    async studioModels() { return []; },
    async studioModel() { return null; },
  };
}

let backend: CreatorBackend | null = null;
const current = () => backend ?? (backend = typeof indexedDB === 'undefined' ? memoryBackend() : indexedDbBackend);
/** Swap the storage (tests). */
export function setCreatorBackend(b: CreatorBackend | null): void { backend = b; }

// --- API ------------------------------------------------------------------------------------------

/** Every asset, tombstones included (a reader needs them to retire its copies), oldest first. */
export async function listCreatorAssets(): Promise<CreatorAssetMeta[]> {
  return (await current().all()).sort((a, b) => a.updatedAt - b.updatedAt);
}

export async function getCreatorAsset(id: string): Promise<CreatorAssetMeta | null> {
  return current().get(id);
}

/** An asset's importable files (or the named ones). */
export async function getCreatorFiles(id: string, names?: string[]): Promise<CreatorFile[]> {
  const meta = await current().get(id);
  if (!meta || meta.deleted) return [];
  return current().files(id, names ?? meta.fileNames);
}

/** A fresh asset id. */
export function newCreatorAssetId(kind: CreatorAssetKind): string {
  const rnd = Math.random().toString(36).slice(2, 8);
  return `${kind}_${Date.now().toString(36)}${rnd}`;
}

export interface CreatorAssetInput {
  id: string;
  kind: CreatorAssetKind;
  name: string;
  doc: unknown;
  sidecar: Record<string, unknown> | null;
  /** Every file Studio imports: replaces the asset's previous set. */
  files: CreatorFile[];
  /** Files only the Creator reads back; replaces the previous private set. */
  privateFiles?: CreatorFile[];
  /**
   * Private files the asset already holds that stay as they are without being sent again (a character's uploaded
   * originals, megabytes that never change after the import). A name the asset does not hold is ignored.
   */
  keepPrivateFiles?: string[];
  /** The same for files Studio imports: ones the asset holds that stay, not sent again (a character's face maps). */
  keepFiles?: string[];
  /** A draft (types.ts `draft`): set when it is made, kept by every later write until `saveCreatorDraft`. */
  draft?: boolean;
  /** Of the files and the document; equal to the stored one -> nothing is written or announced. */
  contentHash: string;
  /** A new thumbnail; absent keeps the stored one. Never part of the hash. */
  thumbnail?: string;
}

/**
 * Create or replace an asset. Returns the stored meta, or null when nothing changed (same hash and name).
 * Announces the new revision on the channel once the write has committed.
 */
export async function putCreatorAsset(input: CreatorAssetInput): Promise<CreatorAssetMeta | null> {
  const b = current();
  const prev = await b.get(input.id);
  if (prev && !prev.deleted && prev.contentHash === input.contentHash && prev.name === input.name) {
    // Only the picture changed: stored quietly, no new revision (nothing Studio imports moved).
    if (input.thumbnail && input.thumbnail !== prev.thumbnail) await b.write({ ...prev, thumbnail: input.thumbnail }, [], []);
    return null;
  }
  const privateFiles = input.privateFiles ?? [];
  const sent = new Set(privateFiles.map(f => f.name));
  const kept = prev && !prev.deleted ? (input.keepPrivateFiles ?? []).filter(n => !sent.has(n) && prev.privateFileNames.includes(n)) : [];
  const sentPublic = new Set(input.files.map(f => f.name));
  const keptPublic = prev && !prev.deleted ? (input.keepFiles ?? []).filter(n => !sentPublic.has(n) && !sent.has(n) && prev.fileNames.includes(n)) : [];
  const meta: CreatorAssetMeta = {
    id: input.id, kind: input.kind, name: input.name, doc: input.doc,
    revision: (prev?.revision ?? 0) + 1, contentHash: input.contentHash, updatedAt: Date.now(),
    sidecar: input.sidecar, fileNames: [...input.files.map(f => f.name), ...keptPublic], privateFileNames: [...privateFiles.map(f => f.name), ...kept],
    ...(prev?.folder ? { folder: prev.folder } : {}),
    ...(input.thumbnail ?? prev?.thumbnail ? { thumbnail: input.thumbnail ?? prev?.thumbnail } : {}),
    ...(input.draft ?? (prev && !prev.deleted && prev.draft) ? { draft: true as const } : {}),
  };
  const keep = new Set([...meta.fileNames, ...meta.privateFileNames]);
  const drop = prev ? [...prev.fileNames, ...prev.privateFileNames].filter(n => !keep.has(n)) : [];
  await b.write(meta, [...input.files, ...privateFiles], drop);
  creatorChannel().post({ type: 'upsert', id: meta.id, revision: meta.revision });
  return meta;
}

/**
 * Keep the document an asset is being edited to, before it is baked again (`working`): with the asset, so a reload,
 * another tab or another window reopens it, but with no new revision and nothing announced, so no Studio project
 * re-imports anything. Null clears it. A bake (`putCreatorAsset`) clears it too. `privateFiles`, when given, become
 * the asset's whole private set in the same write (a world's painted masks, a plant's texture overrides): Studio never
 * reads them. False: the asset is gone.
 */
export async function saveCreatorWorkingDoc(id: string, doc: unknown, privateFiles?: CreatorFile[]): Promise<boolean> {
  const b = current();
  const prev = await b.get(id);
  if (!prev || prev.deleted) return false;
  const { working: _gone, ...rest } = prev;
  let meta: CreatorAssetMeta = doc === null || doc === undefined ? rest : { ...prev, working: doc };
  let drop: string[] = [];
  if (privateFiles) {
    const names = privateFiles.map(f => f.name);
    drop = prev.privateFileNames.filter(n => !names.includes(n));
    meta = { ...meta, privateFileNames: names };
  } else if (meta === rest && prev.working === undefined) return true;
  await b.write(meta, privateFiles ?? [], drop);
  return true;
}

/** Rename an asset (a new revision: Studio renames its copies). */
export async function renameCreatorAsset(id: string, name: string): Promise<CreatorAssetMeta | null> {
  const b = current();
  const prev = await b.get(id);
  if (!prev || prev.deleted || prev.name === name) return null;
  const meta = { ...prev, name, revision: prev.revision + 1, updatedAt: Date.now() };
  await b.write(meta, [], []);
  creatorChannel().post({ type: 'upsert', id, revision: meta.revision });
  return meta;
}

/**
 * A draft saved as an asset: named, listed, and from this revision on received by the linked Studio projects.
 * Null when it is gone or is not a draft.
 */
export async function saveCreatorDraft(id: string, name: string): Promise<CreatorAssetMeta | null> {
  const b = current();
  const prev = await b.get(id);
  if (!prev || prev.deleted || !prev.draft) return null;
  const { draft: _draft, ...rest } = prev;
  const meta: CreatorAssetMeta = { ...rest, name, revision: prev.revision + 1, updatedAt: Date.now() };
  await b.write(meta, [], []);
  creatorChannel().post({ type: 'upsert', id, revision: meta.revision });
  return meta;
}

/**
 * File an asset in a folder of the Creator explorer ('' for the tool's root). Only the explorer cares, so
 * no new revision: a Studio project does not re-import the asset for it. Announced so other windows'
 * explorers follow.
 */
export async function moveCreatorAsset(id: string, folder: string): Promise<void> {
  const b = current();
  const prev = await b.get(id);
  const clean = folder.split('/').filter(Boolean).join('/');
  if (!prev || prev.deleted || (prev.folder ?? '') === clean) return;
  await b.write({ ...prev, folder: clean || undefined }, [], []);
  creatorChannel().post({ type: 'upsert', id, revision: prev.revision });
}

/**
 * Add one file to a stored asset (or replace it), leaving every other file and the document as they are:
 * the way to keep a cache beside a large file that must never be written again (a video reference's
 * thumbnails and analysis). No new revision and no announcement -- nothing Studio imports changed --
 * and not part of the content hash. Private by default. False: the asset is gone.
 */
export async function putCreatorFile(id: string, file: CreatorFile, options: { private?: boolean } = {}): Promise<boolean> {
  return current().addFile(id, file, options.private !== false);
}

/** A copy of an asset under a new name and id, in the same folder: its document, files and thumbnail. */
export async function duplicateCreatorAsset(id: string, name: string, options: { draft?: boolean } = {}): Promise<CreatorAssetMeta | null> {
  const b = current();
  const prev = await b.get(id);
  if (!prev || prev.deleted) return null;
  const files = await b.files(id, prev.fileNames);
  const privateFiles = await b.files(id, prev.privateFileNames);
  const copy = await putCreatorAsset({
    id: newCreatorAssetId(prev.kind), kind: prev.kind, name, doc: prev.doc, sidecar: prev.sidecar,
    files, privateFiles, contentHash: prev.contentHash, thumbnail: prev.thumbnail, ...(options.draft ? { draft: true } : {}),
  });
  if (copy && prev.folder) await moveCreatorAsset(copy.id, prev.folder);
  // Its unbaked edits too: the copy opens as the original was being edited.
  if (copy && prev.working !== undefined) await saveCreatorWorkingDoc(copy.id, prev.working);
  // A copy goes where the original goes.
  const only = copy ? (await getCreatorLinks()).only[id] : undefined;
  if (copy && only) await updateCreatorLinks({ only: { asset: copy.id, projects: only } });
  return copy ? (await b.get(copy.id)) : null;
}

/** Delete an asset: its files go, a tombstone stays so every project learns it is gone. */
export async function deleteCreatorAsset(id: string): Promise<void> {
  const b = current();
  const prev = await b.get(id);
  if (!prev || prev.deleted) return;
  const meta: CreatorAssetMeta = {
    ...prev, revision: prev.revision + 1, updatedAt: Date.now(), deleted: true,
    doc: null, sidecar: null, fileNames: [], privateFileNames: [], contentHash: '',
  };
  await b.write(meta, [], [...prev.fileNames, ...prev.privateFileNames]);
  creatorChannel().post({ type: 'delete', id, revision: meta.revision });
  // Its project list goes with it (where it was received, the tombstone retires it; elsewhere the copy stays).
  if ((await getCreatorLinks()).only[id]) await updateCreatorLinks({ only: { asset: id, projects: null } });
}

// --- Studio projects (links.ts) ---------------------------------------------------------------------

/** The link settings: which projects are linked, and which assets go only to some. Empty when none are stored. */
export async function getCreatorLinks(): Promise<CreatorLinkSettings> {
  return ((await current().setting('links')) as CreatorLinkSettings | null) ?? emptyLinkSettings();
}

/** Whether any link settings are stored yet (a Studio meeting none migrates: links.ts). */
export async function hasCreatorLinks(): Promise<boolean> {
  return (await current().setting('links')) !== null;
}

/** Link or unlink projects, or set an asset's projects; announced so every window's sync and Settings follow. */
export async function updateCreatorLinks(change: LinkChange): Promise<CreatorLinkSettings> {
  const next = await current().updateLinks(change);
  creatorChannel().post({ type: 'links' });
  return next;
}

/** The first link settings (Studio's migration); changes nothing once any are stored. */
export async function initCreatorLinks(linked: string[]): Promise<CreatorLinkSettings> {
  return current().initLinks(linked);
}

/** A linked Studio project's models (all, or those of `ids`), as the picker lists them (studioModels.ts). */
export async function studioProjectModels(projectId: string, ids?: string[]): Promise<StudioModelSummary[]> {
  return current().studioModels(projectId, ids);
}

/** One model of a Studio project, with what it needs to become a Character; null when it is not there. */
export async function studioProjectModel(projectId: string, modelId: string): Promise<StudioModelRecord | null> {
  return current().studioModel(projectId, modelId);
}

/** Studio's projects, as Studio last listed them; null before any Studio has. */
export async function getStudioDirectory(): Promise<StudioProjectDirectory | null> {
  return ((await current().setting('directory')) as StudioProjectDirectory | null) ?? null;
}

/** Studio's: publish its project list for the Creator, and announce it. */
export async function putStudioDirectory(directory: StudioProjectDirectory): Promise<void> {
  await current().putSetting('directory', directory);
  creatorChannel().post({ type: 'directory' });
}

/** FNV-1a over byte chunks: the content hash `putCreatorAsset` compares. */
export function hashChunks(chunks: Iterable<ArrayLike<number>>): string {
  let h = 0x811c9dc5;
  for (const bytes of chunks) {
    for (let i = 0; i < bytes.length; i++) { h ^= bytes[i] & 0xff; h = Math.imul(h, 0x01000193); }
    h ^= 0xff; h = Math.imul(h, 0x01000193);   // chunk boundary, so ["ab","c"] != ["a","bc"]
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
