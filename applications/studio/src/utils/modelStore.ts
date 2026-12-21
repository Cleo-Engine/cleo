// Model assets live ONE PER IndexedDB KEY (`p:<project>:cleo_model:<id>`), not as a single array.
//
// Why: the library is written on a 400 ms debounce whenever the `ModelAsset[]` reference changes, and
// every mutator replaces that array — so with one key, renaming a clip on one model rewrote every mesh in
// the project. A big import then pushed that write past what a structured clone can copy and it failed
// with `DataCloneError: … out of memory`, silently. Sharded, a write costs the assets that changed.
//
// The shape follows two precedents already in the codebase: scene blobs are `cleo_scene:<id>` found by
// prefix scan, and textureStore keeps payloads out of the library for exactly this reason (see the intent
// comment at the top of idb.ts).

import { libKey, modelPrefix } from './storageKeys'
import type { ModelAsset } from './models'
import { libraryReport, formatBytes } from './assetSize'
import { shardedLibrary } from './shardedLibrary'
import { Logger } from 'cleo'

// The store itself is shared with the animation library (utils/shardedLibrary.ts); these are its model-library names.
const models = shardedLibrary<ModelAsset>({
  noun: 'model',
  prefix: modelPrefix,
  legacyKey: pid => libKey('models', pid),
  report: reportSize,
})

/**
 * Read a project's model library. On a project still holding the pre-sharding `cleo_models` array this migrates it,
 * one asset at a time, dropping the array only once every shard has landed (see `ShardedLibrary.read`).
 */
export const readModelLibrary = models.read
/** Persist the library by writing only what changed since `prev`, and deleting what was removed. */
export const writeModelLibrary = models.write
/** Drop every shard of a project — the bundle importer's "replace" path. */
export const deleteModelLibrary = models.remove
/** Write a whole library, replacing whatever is there. Used by bundle import, which has no `prev`. */
export const replaceModelLibrary = models.replace
/** Append assets to a project's library without reading the existing ones back. */
export const appendModelLibrary = models.append
/** The model ids a project's library holds, from its keys alone. */
export const modelLibraryIds = models.ids

/** One log line naming the oversized assets, so a library too big to write says WHY. */
function reportSize(assets: ModelAsset[]): void {
  const { total, lines, oversized } = libraryReport(assets)
  if (!oversized) return
  Logger.warn(
    `Model library is ${formatBytes(total)} across ${assets.length} asset${assets.length === 1 ? '' : 's'}` +
    (lines.length ? `:\n${lines.join('\n')}` : ''),
    'Studio')
}
