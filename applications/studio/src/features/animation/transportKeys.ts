import { useEffect, useRef } from 'react'
import { isTextEntryEvent } from 'cleo'
import { matchesKey } from '../keymap/studioKeymap'

// The Character Animation workspace's transport keys, the same in every part: Space plays or pauses, T switches the
// Animator's Test on and off, and the Frame key (F) frames the character. Not while typing, not with a modifier, and
// not while the focus is in the graph's canvas (it takes Space to pan) or a dialog.

export interface TransportKeyActions {
  toggle?: () => void
  test?: () => void
  frame?: () => void
}

/** Whether a key press belongs to a field, a dropdown, the graph's canvas or a dialog, not to the transport. */
export function keyIsForSomethingElse(e: KeyboardEvent): boolean {
  if (isTextEntryEvent(e) || e.ctrlKey || e.metaKey || e.altKey) return true
  const el = document.activeElement as HTMLElement | null
  return !!el?.closest?.('.react-flow, [role="dialog"], [contenteditable="true"]')
}

/** Bind the transport keys while `enabled`. The actions are read at the press, so they may change every render. */
export function useTransportKeys(actions: TransportKeyActions, enabled = true): void {
  const ref = useRef(actions)
  ref.current = actions
  useEffect(() => {
    if (!enabled) return
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || keyIsForSomethingElse(e)) return
      const a = ref.current
      if (e.code === 'Space' && a.toggle) { e.preventDefault(); a.toggle() }
      else if (e.code === 'KeyT' && a.test) { e.preventDefault(); a.test() }
      else if (a.frame && matchesKey(e, 'frame')) { e.preventDefault(); a.frame() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [enabled])
}
