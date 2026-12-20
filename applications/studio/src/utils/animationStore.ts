// Animation assets live ONE PER IndexedDB KEY (`p:<project>:cleo_animation:<id>`), not as a single array.
//
// Why: the whole library used to be written as one value whenever any clip changed. Long motion capture made
// that value larger than IndexedDB will store (past ~130 MB the write fails with "The serialized keys and/or
// value are too large", or `DataCloneError: … out of memory`), and from then on NOTHING was saved: every clip
// imported after that point was gone on the next reload. In a folder project the clips were still on disk,
// but the cache was missing them, so the folder looked like it held files Studio had deleted. Sharded, each
// write costs the assets that changed, as the model library's does (modelStore.ts, shardedLibrary.ts).

import { animationPrefix, libKey } from './storageKeys'
import type { AnimationAsset } from './animationAssets'
import { shardedLibrary } from './shardedLibrary'
import { typedAnimationKeys } from './animationKeys'

export { unboxedNumbers, narrowestKeys, typedAnimationKeys } from './animationKeys'

const animations = shardedLibrary<AnimationAsset>({
  noun: 'animation',
  prefix: animationPrefix,
  legacyKey: pid => libKey('animations', pid),
  revive: typedAnimationKeys,
})

/** Read a project's animation library, migrating the pre-sharding `cleo_animations` array (`ShardedLibrary.read`). */
export const readAnimationLibrary = animations.read
/** Persist the library by writing only what changed since `prev`, and deleting what was removed. */
export const writeAnimationLibrary = animations.write
/** Drop every shard of a project, and the pre-sharding array if it was never migrated. */
export const deleteAnimationLibrary = animations.remove
/** Write a whole library, replacing whatever is there. Used by bundle import, which has no `prev`. */
export const replaceAnimationLibrary = animations.replace
/** Append assets to a project's library without reading the existing ones back. */
export const appendAnimationLibrary = animations.append
/** The animation ids a project's library holds, from its keys alone. */
export const animationLibraryIds = animations.ids
