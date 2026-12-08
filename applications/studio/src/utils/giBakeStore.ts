// The home for GI Volume bakes: the `.cgib` bytes a GI volume's capture saves (render/gi/giBakeFormat.ts),
// stored once per bake id, keyed `p:<project>:<bakeId>` in their own object store — the GI twin of
// audioStore.ts, with the same three rules: a string-prefix key, range reads, writes resolved on the
// transaction's completion.
//
// The scene carries only the volume's `bakeId`. Every bake of the open project is registered with the
// engine's GiBakeRegistry at boot (`preloadGiBakes`), before any scene is parsed, so a volume finds its
// capture the first frame it is seen.

import { GiBakeRegistry } from 'cleo'
import { openDB, GI_BAKE_STORE } from '@cleo/app-kit/utils/idb'
import { projectPrefix } from './projectScope'
import { folderStoreListener } from './folderStoreEvents'

export type StoredGiBake = {
  id: string
  bytes: Uint8Array
  /** Which project owns this bake (redundant with the key, so a record describes itself). */
  projectId?: string
}

function projectRange(projectId?: string): IDBKeyRange {
  const prefix = projectPrefix(projectId)
  return IDBKeyRange.bound(prefix, prefix + '￿')
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function writeTx(run: (store: IDBObjectStore) => void): Promise<void> {
  const db = await openDB()
  return new Promise<void>((resolve, reject) => {
    const t = db.transaction(GI_BAKE_STORE, 'readwrite')
    t.oncomplete = () => resolve()
    t.onerror = () => reject(t.error)
    t.onabort = () => reject(t.error)
    run(t.objectStore(GI_BAKE_STORE))
  })
}

export async function putGiBake(id: string, bytes: Uint8Array, projectId?: string): Promise<void> {
  const prefix = projectPrefix(projectId)
  const owner = projectId ?? prefix.slice(2, -1)
  await writeTx(store => { store.put({ id, bytes, projectId: owner } satisfies StoredGiBake, prefix + id) })
  if (projectId === undefined) folderStoreListener()?.bakePut?.(id, bytes)
}

export async function getAllGiBakes(projectId?: string): Promise<StoredGiBake[]> {
  try {
    const db = await openDB()
    const store = db.transaction(GI_BAKE_STORE, 'readonly').objectStore(GI_BAKE_STORE)
    return (await request(store.getAll(projectRange(projectId)))) as StoredGiBake[]
  } catch (e) {
    console.warn('Failed to read the GI bake store:', e)
    return []
  }
}

export async function deleteGiBakes(ids: string[], projectId?: string): Promise<void> {
  if (!ids.length) return
  const prefix = projectPrefix(projectId)
  await writeTx(store => { for (const id of ids) store.delete(prefix + id) })
  if (projectId === undefined) folderStoreListener()?.bakesDeleted?.(ids)
}

/** Drop every bake a project owns — the GI half of deleting a project. */
export async function deleteProjectGiBakes(projectId: string): Promise<void> {
  try {
    const db = await openDB()
    const store = db.transaction(GI_BAKE_STORE, 'readonly').objectStore(GI_BAKE_STORE)
    const keys = await request(store.getAllKeys(projectRange(projectId))) as string[]
    if (!keys.length) return
    await writeTx(s => { for (const key of keys) s.delete(key) })
  } catch (e) {
    console.warn('Failed to delete project GI bakes:', e)
  }
}

/** Register every stored bake of the open project with the engine. Returns how many. */
export async function preloadGiBakes(): Promise<number> {
  const bakes = await getAllGiBakes()
  for (const b of bakes) {
    if (b?.id && b.bytes) GiBakeRegistry.set(b.id, b.bytes instanceof Uint8Array ? b.bytes : new Uint8Array(b.bytes))
  }
  return bakes.length
}

/**
 * Bakes a new bake replaced, kept until a saved scene no longer names them: the scene on disk names the old bake
 * until it is saved, so deleting it at once left a scene that was never saved -- or Studio closing first -- with a
 * volume whose bake was gone, captured (or baked) again at every open.
 */
const retired = new Set<string>()

/**
 * Save `bytes` as the bake `id` — in the store and the engine. The bake it replaces, if any, is retired: deleted
 * once a scene is saved that no longer names it ({@link dropRetiredGiBakes}).
 */
export async function saveGiBake(id: string, bytes: Uint8Array, replaces?: string | null): Promise<void> {
  await putGiBake(id, bytes)
  GiBakeRegistry.set(id, bytes)
  if (replaces && replaces !== id) retired.add(replaces)
}

/** Retire bake `id` (a volume dropped it): deleted once a saved scene no longer names it. */
export function retireGiBake(id: string): void {
  retired.add(id)
}

/** The bakes waiting for a save to be deleted (see {@link saveGiBake}). */
export function retiredGiBakes(): ReadonlySet<string> {
  return retired
}

/**
 * After a scene is saved (`sceneJson`, the saved data): delete every retired bake it does not name. One a saved
 * scene still names stays retired (a copy of the volume may be using it).
 */
export async function dropRetiredGiBakes(sceneJson: unknown): Promise<string[]> {
  if (!retired.size) return []
  const named = new Set<string>()
  collectBakeIdsDeep(sceneJson, named)
  const drop = [...retired].filter(id => !named.has(id))
  if (!drop.length) return []
  for (const id of drop) {
    retired.delete(id)
    GiBakeRegistry.delete(id)
  }
  await deleteGiBakes(drop)
  return drop
}

/** Every bake id anywhere in a scene's saved data (GI Volume probe and occlusion bakes, Water flow bakes). */
function collectBakeIdsDeep(value: unknown, out: Set<string>, depth = 0): void {
  if (!value || typeof value !== 'object' || depth > 256) return
  if (Array.isArray(value)) { for (const v of value) collectBakeIdsDeep(v, out, depth + 1); return }
  const o = value as any
  for (const id of [o.giVolume?.bakeId, o.giVolume?.occlusion?.bakeId, o.waterVolume?.bakeId])
    if (typeof id === 'string' && id) out.add(id)
  for (const key of Object.keys(o)) {
    const child = o[key]
    if (child && typeof child === 'object' && !ArrayBuffer.isView(child)) collectBakeIdsDeep(child, out, depth + 1)
  }
}
