import { PUBLISH_CACHE_STORE, openDB } from '@cleo/app-kit/utils/idb'

// The prefabs this computer has downloaded, by the SHA-256 of their file: a second project installing the same version
// reads it from here, offline too. Kept in Studio's content-keyed cache store (never project data: clearing it only
// means the next install downloads again), one row per pack.

const key = (sha256: string) => `prefab:${sha256}`

/** The pack whose SHA-256 is `sha256`, when this computer has it. */
export async function cachedPack(sha256: string): Promise<ArrayBuffer | null> {
  try {
    const db = await openDB()
    return await new Promise<ArrayBuffer | null>((resolve, reject) => {
      const req = db.transaction(PUBLISH_CACHE_STORE, 'readonly').objectStore(PUBLISH_CACHE_STORE).get(key(sha256))
      req.onsuccess = () => resolve(req.result instanceof ArrayBuffer ? req.result : null)
      req.onerror = () => reject(req.error)
    })
  } catch {
    return null
  }
}

/** Keep a downloaded pack. Failing to is harmless: the next install downloads it again. */
export async function cachePack(sha256: string, bytes: ArrayBuffer): Promise<void> {
  try {
    const db = await openDB()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(PUBLISH_CACHE_STORE, 'readwrite')
      tx.objectStore(PUBLISH_CACHE_STORE).put(bytes, key(sha256))
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
  } catch { /* a cache */ }
}
