import { useSyncExternalStore } from 'react'
import type { AnimControllerAsset } from '../../utils/animationControllers'
import type { AnimationFieldAsset } from '../../utils/animationFields'

// Who asked for the New Animator dialog, and for what: a skeleton's workspace ("+ New animator…" on the bar, the
// Overview's next step) or a character in a scene ("Set up animation…" in its inspector, which also puts the new
// animator on that character). One dialog at a time; Editor mounts it while a request is open.

export interface NewAnimatorRequest {
  /** The skeleton the animator is made for: its clips fill the template's slots. */
  rigId: string
  /**
   * Called with the new animator (and the blend spaces made with it) once it exists: a character's Set up puts it on
   * the character. Absent, the animator opens in its skeleton's workspace.
   */
  onCreated?: (asset: AnimControllerAsset, fields: AnimationFieldAsset[]) => void
  /** Who it is for, for the title: the character's name. */
  forName?: string
}

let current: NewAnimatorRequest | null = null
const listeners = new Set<() => void>()
const emit = () => { for (const l of listeners) l() }

export function openNewAnimatorDialog(request: NewAnimatorRequest): void {
  current = request
  emit()
}

export function closeNewAnimatorDialog(): void {
  current = null
  emit()
}

export function useNewAnimatorRequest(): NewAnimatorRequest | null {
  return useSyncExternalStore(
    l => { listeners.add(l); return () => { listeners.delete(l) } },
    () => current,
    () => current,
  )
}
