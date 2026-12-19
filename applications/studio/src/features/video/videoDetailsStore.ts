import { useSyncExternalStore } from 'react'

// Which video asset's details are open (VideoDetailsModal): set by opening a video in the Assets panel, cleared when
// the window closes. A store of its own so the explorer's open action (assets/assetKinds.ts openAsset) can show it
// without reaching into React.

let openId: string | null = null
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

/** Show video asset `id`'s details. */
export function openVideoDetails(id: string): void {
  openId = id
  emit()
}

export function closeVideoDetails(): void {
  if (openId === null) return
  openId = null
  emit()
}

/** The video asset whose details are open, or null. */
export function useOpenVideoDetails(): string | null {
  return useSyncExternalStore(
    listener => { listeners.add(listener); return () => { listeners.delete(listener) } },
    () => openId,
    () => openId,
  )
}
