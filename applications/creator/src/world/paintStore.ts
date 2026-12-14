// Where the Scratch world's painted masks live between sessions: IndexedDB (localStorage, which holds the
// document, is far too small for a 1024² mask). A saved asset carries its masks as private files instead
// (useCreatorAsset).
//
// Also an asset's PENDING masks, under `pending:<mask id>`: each stroke's pixels as it ends, before they are encoded
// and kept with the asset. Crash recovery for painting (core/pendingMirror.ts recovers the document, whose masks name
// their pixels by hash): a mask whose kept file does not match the document is taken from here when these do.

const DB = 'cleo_creator_world_paint';
const STORE = 'masks';

let opening: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  return opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { opening = null; reject(req.error); };
  });
}

function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then(d => new Promise<T>((resolve, reject) => {
    const req = run(d.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
}

/** The stored pixels of the masks `ids` (missing ones are left out). */
export async function loadScratchMasks(ids: readonly string[]): Promise<Record<string, Float32Array>> {
  const out: Record<string, Float32Array> = {};
  try {
    for (const id of ids) {
      const v = await tx<unknown>('readonly', s => s.get(id));
      if (v instanceof Float32Array) out[id] = v;
    }
  } catch { /* no IndexedDB (private mode): masks start blank */ }
  return out;
}

export async function saveScratchMask(id: string, pixels: Float32Array): Promise<void> {
  try { await tx('readwrite', s => s.put(pixels.slice(), id)); } catch { /* quota or no IndexedDB */ }
}

const PENDING = 'pending:';

/** Drop every stored Scratch mask but `keep` (the Scratch document's current ones). Assets' pending masks stay. */
export async function pruneScratchMasks(keep: readonly string[]): Promise<void> {
  try {
    const keys = await tx<IDBValidKey[]>('readonly', s => s.getAllKeys());
    const live = new Set(keep);
    for (const k of keys) if (typeof k === 'string' && !k.startsWith(PENDING) && !live.has(k)) await tx('readwrite', s => s.delete(k));
  } catch { /* nothing to prune */ }
}

/**
 * Which pixels a mask opens with, the document naming them by `hash`: the kept file's when they are those, else the
 * pending copy's when they are, else `none` (the kept file's all the same, and the document follows them).
 */
export function maskSource(hash: string, keptHash: string | null, pendingHash: string | null): 'kept' | 'pending' | 'none' {
  if (keptHash === hash) return 'kept';
  if (pendingHash === hash) return 'pending';
  return 'none';
}

/** Keep an asset's mask as painted, ahead of the files the asset is kept with. */
export async function savePendingMask(id: string, pixels: Float32Array): Promise<void> {
  try { await tx('readwrite', s => s.put(pixels.slice(), PENDING + id)); } catch { /* quota or no IndexedDB */ }
}

/** The pending pixels of mask `id`, if any. */
export async function loadPendingMask(id: string): Promise<Float32Array | null> {
  try {
    const v = await tx<unknown>('readonly', s => s.get(PENDING + id));
    return v instanceof Float32Array ? v : null;
  } catch {
    return null;
  }
}

/** The asset's kept files have mask `id` as painted: its pending pixels are not needed any more. */
export async function dropPendingMask(id: string): Promise<void> {
  try { await tx('readwrite', s => s.delete(PENDING + id)); } catch { /* nothing to drop */ }
}
