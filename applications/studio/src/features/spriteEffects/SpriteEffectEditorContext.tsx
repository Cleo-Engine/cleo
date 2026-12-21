import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { SpriteEffectNode, spriteEffectSystem, type SpriteEffectDef } from 'cleo'
import { useCleoEngine } from '../EngineContext'
import { useDocument } from '../DocumentContext'
import { useHistory } from '../HistoryContext'
import { SPRITE_EFFECT_PREVIEW_NODE_NAME, type SpriteEffectAsset } from '../../utils/spriteEffects'
import { renderParticleSystemThumbnail } from '../../utils/particleThumbnails'
import { adoptDraft, useSessionDraft } from '../recovery/useSessionDraft'

/** A sprite effect tab's unsaved working copy (sessionDrafts.ts). */
export type SpriteEffectDraft = { effect: SpriteEffectDef; name: string }

// The sprite effect authoring session: the working copy of the `.spritefx` open in the active tab. Shaped like the
// particle editor's: an immutable working copy, every edit an undo step pushed into the tab's preview node at once,
// the library touched only on save.

interface SpriteEffectSession {
  asset: SpriteEffectAsset | null
  effect: SpriteEffectDef | null
  name: string
  commit: (next: SpriteEffectDef, label: string, coalesceKey?: string) => void
  rename: (name: string) => void
  save: () => void
  dirty: boolean
  previewNode: () => SpriteEffectNode | null
}

const EMPTY: SpriteEffectSession = {
  asset: null, effect: null, name: '', commit: () => {}, rename: () => {}, save: () => {}, dirty: false, previewNode: () => null,
}

const SpriteEffectContext = createContext<SpriteEffectSession>(EMPTY)

export function useSpriteEffectEditor(): SpriteEffectSession {
  return useContext(SpriteEffectContext)
}

export function SpriteEffectEditorProvider({ children }: { children: React.ReactNode }) {
  const { spriteEffects, editingSpriteEffectId, saveSpriteEffect, registerSpriteEffectApply, activeTab, instance, updateSpriteEffect } = useCleoEngine()
  const { markTabDirty, dirtyTabs } = useDocument()
  const { push } = useHistory()

  const [effect, setEffect] = useState<SpriteEffectDef | null>(null)
  const [name, setName] = useState('')
  const loadedIdRef = useRef<string | null>(null)
  /** The asset the working copy below is of, set in the same commit as it (the draft is filed under it). */
  const [loadedId, setLoadedId] = useState<string | null>(null)
  const effectRef = useRef<SpriteEffectDef | null>(null)
  effectRef.current = effect

  const asset = editingSpriteEffectId ? spriteEffects.find(e => e.id === editingSpriteEffectId) ?? null : null
  const tabId = activeTab.kind === 'spriteEffect' ? activeTab.id : null

  const previewNode = useCallback((): SpriteEffectNode | null => {
    const scene = instance?.scene
    if (!scene) return null
    for (const node of scene.particleSystems)
      if (node.name === SPRITE_EFFECT_PREVIEW_NODE_NAME && node instanceof SpriteEffectNode) return node
    return null
  }, [instance])

  useEffect(() => {
    if (!asset) { loadedIdRef.current = null; effectRef.current = null; setEffect(null); setLoadedId(null); return }
    if (loadedIdRef.current === asset.id) return
    loadedIdRef.current = asset.id
    // Its unsaved working copy when it has one (left by a tab switch, or brought back after a crash).
    const adopted = adoptDraft<SpriteEffectDraft>('spriteEffect', asset.id,
      () => ({ effect: JSON.parse(JSON.stringify(asset.effect)), name: asset.name }))
    const copy = adopted.effect
    effectRef.current = copy
    setEffect(copy)
    setName(adopted.name)
    setLoadedId(asset.id)
  }, [asset])

  useSessionDraft('spriteEffect', loadedId, useMemo<SpriteEffectDraft | null>(() => (effect ? { effect, name } : null), [effect, name]))

  const restore = useCallback((next: SpriteEffectDef, label: string) => {
    effectRef.current = next
    setEffect(next)
    previewNode()?.setEffect(next)
    if (tabId) markTabDirty(tabId, label)
  }, [tabId, markTabDirty, previewNode])

  const commit = useCallback((next: SpriteEffectDef, label: string, coalesceKey?: string) => {
    const before = effectRef.current
    if (!before || next === before) return
    restore(next, label)
    push({ label, coalesceKey, undo: () => restore(before, label), redo: () => restore(next, label) })
  }, [restore, push])

  const rename = useCallback((next: string) => {
    setName(next)
    if (tabId) markTabDirty(tabId, 'Rename')
  }, [tabId, markTabDirty])

  const save = useCallback(() => {
    const current = effectRef.current
    if (!asset || !current) return
    const saved: SpriteEffectAsset = { ...asset, name: name.trim() || asset.name, effect: JSON.parse(JSON.stringify(current)) }
    saveSpriteEffect(saved)
    if (instance) renderParticleSystemThumbnail(instance, { id: saved.id, name: saved.name, system: spriteEffectSystem(saved.effect) })
      .then(thumbnail => { if (thumbnail) updateSpriteEffect(saved.id, { ...saved, thumbnail }) })
      .catch(() => { /* the kind glyph stays */ })
  }, [asset, name, saveSpriteEffect, instance, updateSpriteEffect])

  useEffect(() => {
    if (!tabId || !asset) return
    registerSpriteEffectApply({ tabId, apply: save })
    return () => registerSpriteEffectApply(null)
  }, [tabId, asset, save, registerSpriteEffectApply])

  const value = useMemo<SpriteEffectSession>(() => ({
    asset, effect, name, commit, rename, save, dirty: !!(tabId && dirtyTabs[tabId]), previewNode,
  }), [asset, effect, name, commit, rename, save, tabId, dirtyTabs, previewNode])

  return <SpriteEffectContext.Provider value={value}>{children}</SpriteEffectContext.Provider>
}
