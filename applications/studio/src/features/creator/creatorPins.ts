// Where the explorer files the assets the Creator sync made, and what it calls their textures.
//
// The sync (creatorSync.ts) owns these; the asset index (VfsContext) reads them. A pinned asset sits in
// its folder under /Creator -- the reconciler moves it back if it is moved elsewhere in /Creator -- and
// that folder is read-only in the explorer (utils/assetRoots.ts), because the next sync would undo any
// edit made there. The one way out is a move into the application's folders: the asset stays linked (the sync
// keeps updating it, so it still cannot be renamed or deleted) and stays where it was put. A module
// store rather than React state: the sync runs outside any component.
//
// An asset the project no longer RECEIVES (the project unlinked from the Creator, or left out of the asset's list:
// app-kit creatorLibrary/links.ts) is FROZEN: kept as it was, still pinned and read-only, so linking the project
// again can bring it up to date without overwriting anything.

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
  /** `${kind}:${assetId}` of the assets kept as they were: the project no longer receives them. */
  frozen: ReadonlySet<string>
  /** Whether the open project receives Cleo Creator's assets; null until its sync has read the settings. */
  linked: boolean | null
}

const emptyPins = (): CreatorPins => ({ folders: new Map(), names: new Map(), frozen: new Set(), linked: null })
let pins: CreatorPins = emptyPins()
const listeners = new Set<() => void>()
// The next project's Creator sync publishes its own.
onProjectClose(() => setCreatorPins(emptyPins()))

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

/** True for a Creator asset kept as it was: the project no longer receives it. */
export function isCreatorFrozen(kind: AssetKind, assetId: string): boolean {
  return pins.frozen.has(pinKey(kind, assetId))
}

/** Why a save of a Creator-linked material or landscape material is refused (after the asset's name). */
export const CREATOR_READ_ONLY_SAVE = 'is Cleo Creator’s: edit it in the Creator, or duplicate it to edit it here'

/** True for /Creator and anything inside it. */
export function isCreatorPath(path: string): boolean {
  return path === CREATOR_ROOT || path.startsWith(`${CREATOR_ROOT}/`)
}
