// The home for scan payloads: each point cloud's octree, each splat capture's parts and each video asset's file, ONE
// Blob per asset (a video's keeps its MIME type), keyed
// `p:<project>:<assetId>` in their own object store. IndexedDB keeps a Blob on disk, and slicing one reads only
// that range, so a node that asks for one octree node reads its few hundred kilobytes and nothing else: a scan of a
// gigabyte is never in memory whole.
//
// Studio's payload resolver (installScanResolvers) hands the engine a source over the stored Blob for an asset id
// (engine core/assets/payloadSources.ts); Play in Studio reads through the same one. A video is played from an object
// URL over its Blob instead (installVideoResolver, videoSources.ts).

import { setPayloadResolver, resetPayloadSource, containerPayloadSource, blobRangeReader, setVideoSourceResolver } from 'cleo'
import { openDB, SCAN_STORE } from '@cleo/app-kit/utils/idb'
import { projectPrefix } from './projectScope'
import { folderStoreListener } from './folderStoreEvents'
import { SCAN_MAGIC, type ScanKind } from './scanAssets'
import { forgetVideoFile, resolveStudioVideo } from './videoSources'

export type StoredScan = {
  id: string
  kind: ScanKind
  blob: Blob
  /** Which project owns it (redundant with the key, so a record describes itself). */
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
    const t = db.transaction(SCAN_STORE, 'readwrite')
    t.oncomplete = () => resolve()
    t.onerror = () => reject(t.error)
    t.onabort = () => reject(t.error)
    run(t.objectStore(SCAN_STORE))
  })
}

/** Store `blob` as the payload of scan asset `id` (replacing any it had). */
export async function putScan(id: string, kind: ScanKind, blob: Blob, projectId?: string): Promise<void> {
  const prefix = projectPrefix(projectId)
  const owner = projectId ?? prefix.slice(2, -1)
  await writeTx(store => { store.put({ id, kind, blob, projectId: owner } satisfies StoredScan, prefix + id) })
  // A video's URL is over the Blob it replaces: let it go whichever project wrote it (the ids are the asset's own, so
  // another project's write forgets nothing the open one plays).
  if (kind === 'video') forgetVideoFile(id)
  if (projectId === undefined) {
    if (kind !== 'video') resetPayloadSource(kind, id)
    folderStoreListener()?.scanPut?.(id, kind, blob)
  }
}

/** The stored payload of scan asset `id`, or null. The Blob reads lazily: nothing is loaded until it is sliced. */
export async function getScan(id: string, projectId?: string): Promise<StoredScan | null> {
  try {
    const db = await openDB()
    const store = db.transaction(SCAN_STORE, 'readonly').objectStore(SCAN_STORE)
    const row = await request(store.get(projectPrefix(projectId) + id)) as StoredScan | undefined
    return row && row.blob ? row : null
  } catch (e) {
    console.warn('Failed to read the scan store:', e)
    return null
  }
}

/** Every stored scan of a project: ids and kinds only (the Blobs come along unread). */
export async function listScans(projectId?: string): Promise<StoredScan[]> {
  try {
    const db = await openDB()
    const store = db.transaction(SCAN_STORE, 'readonly').objectStore(SCAN_STORE)
    return (await request(store.getAll(projectRange(projectId)))) as StoredScan[]
  } catch (e) {
    console.warn('Failed to read the scan store:', e)
    return []
  }
}

export async function deleteScans(ids: string[], projectId?: string): Promise<void> {
  if (!ids.length) return
  const prefix = projectPrefix(projectId)
  await writeTx(store => { for (const id of ids) store.delete(prefix + id) })
  for (const id of ids) forgetVideoFile(id)
  if (projectId === undefined) {
    for (const id of ids) { resetPayloadSource('pointCloud', id); resetPayloadSource('splats', id); resetPayloadSource('volumeScan', id) }
    folderStoreListener()?.scansDeleted?.(ids)
  }
}

/** Drop every scan a project owns: the scan half of deleting a project. */
export async function deleteProjectScans(projectId: string): Promise<void> {
  try {
    const db = await openDB()
    const store = db.transaction(SCAN_STORE, 'readonly').objectStore(SCAN_STORE)
    const keys = await request(store.getAllKeys(projectRange(projectId))) as string[]
    if (!keys.length) return
    await writeTx(s => { for (const key of keys) s.delete(key) })
  } catch (e) {
    console.warn('Failed to delete project scans:', e)
  }
}

/**
 * Let the engine read the open project's scans: a Point Cloud or Gaussian Splats node asks for its asset by id and
 * reads its header, then its parts, out of the stored Blob a range at a time. Call once at startup; it follows the
 * open project by itself (every read asks the store of the project open at that moment).
 */
export function installScanResolvers(): void {
  for (const kind of ['pointCloud', 'splats', 'volumeScan'] as const) {
    setPayloadResolver(kind, async id => {
      const row = await getScan(id)
      if (!row || row.kind !== kind) return null
      return containerPayloadSource(SCAN_MAGIC[kind], blobRangeReader(row.blob))
    })
  }
}

/**
 * Let the engine play the open project's videos: a Video node asks for its asset by id and is given an object URL
 * over the stored file, with the captions of its record (videoSources.ts). Call once at startup; like the scan
 * resolvers it follows the open project by itself.
 */
export function installVideoResolver(): void {
  setVideoSourceResolver(id => resolveStudioVideo(id, async videoId => {
    const row = await getScan(videoId)
    return row && row.kind === 'video' ? row.blob : null
  }))
}
