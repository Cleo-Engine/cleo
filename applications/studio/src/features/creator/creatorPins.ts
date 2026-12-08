// Where the explorer files the assets the Creator sync made, and what it calls their textures.
//
// The sync (creatorSync.ts) owns these; the asset index (VfsContext) reads them. A pinned asset sits in
// its folder under /Creator -- the reconciler moves it back if it is moved elsewhere in /Creator -- and
// that folder is read-only in the explorer (utils/assetRoots.ts), because the next sync would undo any
// edit made there. The one way out is a move into the game's folders: the asset stays linked (the sync
// keeps updating it, so it still cannot be renamed or deleted) and stays where it was put. A module
// store rather than React state: the sync runs outside any component.

import { useSyncExternalStore } from 'react'
import type { AssetKind } from '../../utils/vfs'
import { onProjectClose } from '../../utils/projectLifecycle'

/** The explorer's root for Creator assets. */
export const CREATOR_ROOT = '/Creator'

export interface CreatorPins {
  /** `${kind}:${assetId}` -> the folder the asset is kept in. */
  folders: ReadonlyMap<string, string>
  /** Texture (and image) id -> a readable name, for textures a .glb registered under a hash id. */
  names: ReadonlyMap<string, string>
}

let pins: CreatorPins = { folders: new Map(), names: new Map() }
const listeners = new Set<() => void>()
// The next project's Creator sync publishes its own.
onProjectClose(() => setCreatorPins({ folders: new Map(), names: new Map() }))

export const pinKey = (kind: AssetKind, assetId: string) => `${kind}:${assetId}`

export function getCreatorPins(): CreatorPins { return pins }

export function setCreatorPins(next: CreatorPins): void {
  pins = next
  for (const fn of listeners) fn()
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

export function useCreatorPins(): CreatorPins {
  return useSyncExternalStore(subscribe, getCreatorPins, getCreatorPins)
}

/** True for an asset the Creator sync keeps in step, wherever the explorer shows it. */
export function isCreatorLinked(kind: AssetKind, assetId: string): boolean {
  return pins.folders.has(pinKey(kind, assetId))
}

/** Why a save of a Creator-linked material or landscape material is refused (after the asset's name). */
export const CREATOR_READ_ONLY_SAVE = 'is Cleo Creator’s: edit it in the Creator, or duplicate it to edit it here'

/** True for /Creator and anything inside it. */
export function isCreatorPath(path: string): boolean {
  return path === CREATOR_ROOT || path.startsWith(`${CREATOR_ROOT}/`)
}
