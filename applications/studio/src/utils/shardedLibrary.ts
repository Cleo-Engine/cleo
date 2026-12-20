// A library stored ONE RECORD PER IndexedDB KEY (`p:<project>:<prefix><id>`), not as a single array.
//
// Why: a library is written on a 400 ms debounce whenever its array reference changes, and every mutator
// replaces that array — so with one key, an edit to one asset rewrote every asset in the library. A big
// import then pushed that write past what IndexedDB stores in one value, and it failed with
// `DataCloneError: … out of memory` or "The serialized keys and/or value are too large". Sharded, a write
// costs the assets that changed. Models went first (modelStore.ts); animation clips of long motion capture
// reached the same limit (animationStore.ts).
//
// The shape follows the precedents already in the codebase: scene blobs are `cleo_scene:<id>` found by
// prefix scan, and textureStore keeps payloads out of the library for exactly this reason (see the intent
// comment at the top of idb.ts).

import { idbGet, idbSet, idbDelete, idbKeysByPrefix } from '@cleo/app-kit/utils/idb'
import { Logger } from 'cleo'

type Progress = (done: number, total: number) => void

export interface ShardedLibrary<T extends { id: string }> {
  /**
   * Read a project's library. On a project still holding the pre-sharding array this migrates it: each asset is
   * written to its own key, ONE AT A TIME, and the array key is dropped only once every shard has landed, so the
   * peak cost is one asset above the array that was read, never a second whole copy.
   */
  read(pid?: string, onProgress?: Progress): Promise<T[]>
  /**
   * Persist the library by writing only what changed since `prev`, and deleting what was removed. Identity
   * comparison, not deep equality: every mutator produces a NEW object for the asset it touched and reuses the
   * others, so `!==` is exactly "this one was edited", and a deep compare would cost more than the write it saves.
   */
  write(next: T[], prev: T[], pid?: string, onProgress?: Progress): Promise<void>
  /** Drop every shard of a project, and the pre-sharding array if it was never migrated. */
  remove(pid?: string): Promise<void>
  /** Write a whole library, replacing whatever is there. Used by bundle import, which has no `prev`. */
  replace(assets: T[], pid?: string, onProgress?: Progress): Promise<void>
  /** Append assets to a project's library without reading the existing ones back. */
  append(assets: T[], pid?: string, onProgress?: Progress): Promise<void>
  /**
   * The ids a project's library holds, from its keys alone: no record is read. A project still on the pre-sharding
   * array is migrated first (once), so the answer is never "none" for a library that has assets.
   */
  ids(pid?: string): Promise<string[]>
}

export interface ShardedLibraryOptions<T> {
  /** What one asset is called in a log line: "model", "animation". */
  noun: string
  /** `p:<project>:<prefix>`: what a scan of this library's shards must use. */
  prefix: (pid?: string) => string
  /** The pre-sharding array's key: still READ, to migrate it; never written again. */
  legacyKey: (pid?: string) => string
  /** Called with the library as read, to report one that is getting too big to handle. */
  report?: (assets: T[]) => void
  /** Called on each asset as it is read back, before the next one is: what it returns is what the library holds. */
  revive?: (asset: T) => T
}

export function shardedLibrary<T extends { id: string }>(opts: ShardedLibraryOptions<T>): ShardedLibrary<T> {
  const keyOf = (id: string, pid?: string) => opts.prefix(pid) + id
  const shardKeys = (pid?: string) => idbKeysByPrefix(opts.prefix(pid))

  const write = async (next: T[], prev: T[], pid?: string, onProgress?: Progress) => {
    const before = new Map(prev.map(a => [a.id, a]))
    // Where each asset sat last time. Position is part of the library's state — `order` is what `read` sorts by,
    // a prefix scan having none of its own — so a reorder is a write even when the asset itself is untouched.
    // Taken from `prev`, never from the in-memory asset: `order` lives on the stored RECORD, not on the asset.
    const wasAt = new Map(prev.map((a, i) => [a.id, i]))
    for (let i = 0; i < next.length; i++) {
      const asset = next[i]
      const was = before.get(asset.id)
      before.delete(asset.id)
      if (was === asset && wasAt.get(asset.id) === i) { onProgress?.(i + 1, next.length); continue }
      await idbSet(keyOf(asset.id, pid), { ...asset, order: i })
      onProgress?.(i + 1, next.length)
    }
    for (const id of before.keys()) await idbDelete(keyOf(id, pid))
  }

  const remove = async (pid?: string) => {
    for (const key of await shardKeys(pid)) await idbDelete(key)
    await idbDelete(opts.legacyKey(pid))
  }

  const lib: ShardedLibrary<T> = {
    async read(pid, onProgress) {
      const keys = await shardKeys(pid)
      if (keys.length) {
        const out: T[] = []
        onProgress?.(0, keys.length)
        for (let i = 0; i < keys.length; i++) {
          const asset = await idbGet<T>(keys[i])
          if (asset) out.push(opts.revive ? opts.revive(asset) : asset)
          onProgress?.(i + 1, keys.length)
        }
        out.sort(byOrder)
        opts.report?.(out)
        // `order` is the store's, not the asset's: left on, it would reach a folder project's files (a library
        // reorder then rewrote every one of them) and every asset's hash (a reorder read as "changed").
        return out.map(withoutOrder)
      }

      let legacy: T[] | null = null
      try {
        legacy = await idbGet<T[]>(opts.legacyKey(pid))
      } catch (e) {
        // The array is too large to even read back. Nothing here can recover that; say so plainly rather than
        // booting with a silently empty library.
        Logger.error(
          `Could not read the ${opts.noun} library (${opts.legacyKey(pid)}): ${e}. ` +
          `It is too large to load — delete it in DevTools → Application → IndexedDB and re-import.`,
          'Studio')
        return []
      }
      if (!legacy?.length) { onProgress?.(0, 0); return legacy ?? [] }

      opts.report?.(legacy)
      Logger.info(`Migrating ${legacy.length} ${opts.noun} asset${legacy.length === 1 ? '' : 's'} to one record each`, 'Studio')
      for (let i = 0; i < legacy.length; i++) {
        await idbSet(keyOf(legacy[i].id, pid), { ...legacy[i], order: i })
        onProgress?.(i + 1, legacy.length)
      }
      await idbDelete(opts.legacyKey(pid))
      return legacy
    },
    write,
    remove,
    async replace(assets, pid, onProgress) {
      await remove(pid)
      await write(assets, [], pid, onProgress)
    },
    async append(assets, pid, onProgress) {
      const base = (await shardKeys(pid)).length
      for (let i = 0; i < assets.length; i++) {
        await idbSet(keyOf(assets[i].id, pid), { ...assets[i], order: base + i })
        onProgress?.(i + 1, assets.length)
      }
    },
    async ids(pid) {
      const prefix = opts.prefix(pid)
      let keys = await shardKeys(pid)
      if (!keys.length) { await lib.read(pid); keys = await shardKeys(pid) }
      return keys.map(k => k.slice(prefix.length))
    },
  }
  return lib
}

/** Library order, for assets read back out of an unordered prefix scan. */
function byOrder(a: any, b: any): number {
  return (a.order ?? 0) - (b.order ?? 0)
}

/** A stored record as the asset it holds: without the store's `order`. */
function withoutOrder<T>(record: T & { order?: number }): T {
  if (!('order' in record)) return record
  const { order: _order, ...asset } = record
  return asset as T
}
