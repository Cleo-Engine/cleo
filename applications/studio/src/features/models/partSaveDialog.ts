import { useSyncExternalStore } from 'react'
import type { PartRef } from './partSelection'

// The model tab's "New model from parts" dialog: which parts it saves, and whether it opened as Extract. A module
// store, so the viewport's menu, the Parts panel and the keys all open the same one (NewModelFromPartsDialog, mounted
// with the Parts panel). Its last choices of "One model per part" and "Open it" are remembered on this machine.

export interface PartSaveRequest {
  parts: PartRef[]
  /** Opened as Extract: "Remove from this model" starts on. */
  extract: boolean
}

let request: PartSaveRequest | null = null
const listeners = new Set<() => void>()

export function openPartSave(next: PartSaveRequest): void {
  request = next
  for (const fn of [...listeners]) fn()
}

export function closePartSave(): void {
  if (!request) return
  request = null
  for (const fn of [...listeners]) fn()
}

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }

export function usePartSaveRequest(): PartSaveRequest | null {
  return useSyncExternalStore(subscribe, () => request)
}

/** What the dialog remembers between uses (per person, so per machine). */
export interface PartSavePrefs { perPart: boolean; open: boolean }

const PREFS_KEY = 'cleo.modelPartSave'

export function loadPartSavePrefs(): PartSavePrefs {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null')
    return { perPart: saved?.perPart === true, open: saved?.open === true }
  } catch {
    return { perPart: false, open: false }
  }
}

export function storePartSavePrefs(prefs: PartSavePrefs): void {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)) } catch { /* storage full or blocked: not worth an error */ }
}
