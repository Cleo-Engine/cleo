import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { AudioManager, impactLevel, stepLevel } from 'cleo'
import type { SoundChoice } from 'cleo'
import { useCleoEngine } from '../EngineContext'
import { useDocument } from '../DocumentContext'
import { useHistory } from '../HistoryContext'
import type { SurfaceAsset } from '../../utils/surfaces'
import { adoptDraft, useSessionDraft } from '../recovery/useSessionDraft'

// The surface tab's working copy: edited here (every change an undo step), saved back into the library by Ctrl+S.
// The application's surface library follows the SAVED library; an audition plays the working copy directly.

/** A footstep at standstill against one at full pace, as a Footsteps node is set up by default. */
export const AUDITION_QUIET = 0.35
export const AUDITION_FULL_PACE = 5

export interface SurfaceSession {
  asset: SurfaceAsset | null
  /** Change the working copy (an undo step; drags pass `coalesce`). */
  patch: (p: Partial<SurfaceAsset>, opts?: { label?: string; coalesce?: boolean }) => void
  /** Change one of its sound choices; `null` removes it. */
  patchChoice: (which: 'footsteps' | 'impacts', p: Partial<SoundChoice> | null, opts?: { label?: string; coalesce?: boolean }) => void
  /** The audition speed, m/s: how hard the step or the hit is. */
  speed: number
  setSpeed: (v: number) => void
  /** Play a step or a hit at the audition speed, unplaced. Returns the level it played at (0: silent). */
  audition: (which: 'footsteps' | 'impacts') => number
}

const SurfaceContext = createContext<SurfaceSession | null>(null)

export function useSurface(): SurfaceSession {
  const ctx = useContext(SurfaceContext)
  if (!ctx) throw new Error('useSurface outside SurfaceEditorProvider')
  return ctx
}

export function SurfaceEditorProvider({ children }: { children: React.ReactNode }) {
  const { editingSurfaceId, surfaces, saveSurface, activeTab, registerSurfaceApply } = useCleoEngine()
  const { markTabDirty } = useDocument()
  const { push } = useHistory()

  const [asset, setAsset] = useState<SurfaceAsset | null>(null)
  const assetRef = useRef<SurfaceAsset | null>(null)
  assetRef.current = asset
  const loadedIdRef = useRef<string | null>(null)
  const [speed, setSpeed] = useState(4)

  // Adopt the tab's asset when the tab changes, never on a library change: a save rewrites the library, and the
  // working copy being edited must survive it.
  useEffect(() => {
    if (!editingSurfaceId) { loadedIdRef.current = null; setAsset(null); return }
    if (loadedIdRef.current === editingSurfaceId) return
    const found = surfaces.find(s => s.id === editingSurfaceId)
    if (!found) return
    loadedIdRef.current = editingSurfaceId
    setAsset(adoptDraft('surface', editingSurfaceId, () => structuredClone(found)))
  }, [editingSurfaceId, surfaces])
  useSessionDraft('surface', asset?.id, asset)

  const tabId = activeTab.kind === 'surface' ? activeTab.id : null
  const dirty = useCallback(() => { if (tabId) markTabDirty(tabId, 'surface-edit') }, [tabId, markTabDirty])

  const apply = useCallback((next: SurfaceAsset) => { setAsset(next); dirty() }, [dirty])

  const patch = useCallback((p: Partial<SurfaceAsset>, opts: { label?: string; coalesce?: boolean } = {}) => {
    const before = assetRef.current
    if (!before) return
    const after = { ...before, ...p }
    for (const k of Object.keys(p) as (keyof SurfaceAsset)[]) if (p[k] === undefined) delete (after as any)[k]
    apply(after)
    const keys = Object.keys(p).sort().join(',')
    push({
      label: opts.label ?? `Surface ${keys}`,
      undo: () => apply(before),
      redo: () => apply(after),
      ...(opts.coalesce ? { coalesceKey: `surface:${before.id}:${keys}` } : {}),
    })
  }, [apply, push])

  const patchChoice = useCallback((which: 'footsteps' | 'impacts', p: Partial<SoundChoice> | null, opts: { label?: string; coalesce?: boolean } = {}) => {
    const current = assetRef.current
    if (!current) return
    if (p === null) { patch({ [which]: undefined } as Partial<SurfaceAsset>, opts); return }
    const base: SoundChoice = current[which] ?? { sampleId: '', slice: '', volume: 0, pitchVariation: 0, volumeVariation: 0 }
    patch({ [which]: { ...base, ...p } } as Partial<SurfaceAsset>, { ...opts, label: opts.label ?? (which === 'footsteps' ? 'Footsteps' : 'Impacts') })
  }, [patch])

  const audition = useCallback((which: 'footsteps' | 'impacts') => {
    const s = assetRef.current
    const choice = s?.[which]
    if (!s || !choice?.sampleId) return 0
    const level = which === 'footsteps'
      ? stepLevel(speed, AUDITION_QUIET, AUDITION_FULL_PACE)
      : impactLevel(speed, s.impactMinSpeed, s.impactFullSpeed)
    if (level <= 0) return 0
    AudioManager.Instance.playAt(choice.sampleId, null, {
      slice: choice.slice, volume: Math.min(1, level * Math.pow(10, choice.volume / 20)),
      pitchVariation: choice.pitchVariation, volumeVariation: choice.volumeVariation,
    })
    return level
  }, [speed])

  const save = useCallback(() => { if (assetRef.current) saveSurface(assetRef.current) }, [saveSurface])

  // Hand the save to EngineContext, so Ctrl+S, Save All and the close-tab prompt reach the working copy.
  useEffect(() => {
    if (!tabId) return
    registerSurfaceApply({ tabId, apply: save })
    return () => registerSurfaceApply(null)
  }, [tabId, save, registerSurfaceApply])

  const value = useMemo<SurfaceSession>(() => ({ asset, patch, patchChoice, speed, setSpeed, audition }),
    [asset, patch, patchChoice, speed, audition])
  return <SurfaceContext.Provider value={value}>{children}</SurfaceContext.Provider>
}
