import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { faceLibrary } from 'cleo'
import { useCleoEngine } from '../EngineContext'
import { useDocument } from '../DocumentContext'
import { useHistory } from '../HistoryContext'
import { runtimeFaces, type FaceAsset } from '../../utils/faces'
import { useAssetLibrary } from '../AssetLibraryContext'
import { adoptDraft, useSessionDraft } from '../recovery/useSessionDraft'

// The face tab's working copy: edited here (every change an undo step), saved back into the library by Ctrl+S, Save
// All or the close-tab prompt. While it is edited the application's face library holds the working copy, so every Face
// node using the face (the preview's, and every placed character's in the open scenes) shows an edit at once; leaving
// the tab unsaved puts the saved face back.

export interface FaceSession {
  /** The face being edited (a working copy), or null when the active tab is not a face tab. */
  asset: FaceAsset | null
  /**
   * Replace the working copy with `next` (or what `next` makes of the current one): an undo step, and the tab is
   * marked unsaved. Drags pass `coalesce`, so one gesture is one step.
   */
  patch: (next: FaceAsset | ((current: FaceAsset) => FaceAsset), opts?: { label?: string; coalesce?: boolean }) => void
  /** Save the working copy into the library now (what Ctrl+S does on this tab). */
  save: () => void
}

const FaceContext = createContext<FaceSession | null>(null)

/** The face tab's session. Only inside FaceEditorProvider (Editor.tsx wraps the whole dock in it). */
export function useFace(): FaceSession {
  const ctx = useContext(FaceContext)
  if (!ctx) throw new Error('useFace outside FaceEditorProvider')
  return ctx
}

export function FaceEditorProvider({ children }: { children: React.ReactNode }) {
  const { editingFaceId, faces, saveFace, activeTab, registerFaceApply } = useCleoEngine()
  const { markTabDirty } = useDocument()
  const { push } = useHistory()

  const [asset, setAsset] = useState<FaceAsset | null>(null)
  const assetRef = useRef<FaceAsset | null>(null)
  assetRef.current = asset
  const loadedIdRef = useRef<string | null>(null)

  // Adopt the tab's asset when the tab changes, never on a library change: a save rewrites the library, and the
  // working copy being edited must survive it.
  useEffect(() => {
    if (!editingFaceId) { loadedIdRef.current = null; setAsset(null); return }
    if (loadedIdRef.current === editingFaceId) return
    const found = faces.find(f => f.id === editingFaceId)
    if (!found) return
    loadedIdRef.current = editingFaceId
    setAsset(adoptDraft('face', editingFaceId, () => structuredClone(found)))
  }, [editingFaceId, faces])
  useSessionDraft('face', asset?.id, asset)

  const tabId = activeTab.kind === 'face' ? activeTab.id : null
  const dirty = useCallback(() => { if (tabId) markTabDirty(tabId, 'face-edit') }, [tabId, markTabDirty])

  const apply = useCallback((next: FaceAsset) => { setAsset(next); dirty() }, [dirty])

  const patch = useCallback((next: FaceAsset | ((current: FaceAsset) => FaceAsset), opts: { label?: string; coalesce?: boolean } = {}) => {
    const before = assetRef.current
    if (!before) return
    const made = typeof next === 'function' ? next(before) : next
    // The asset's id is the one every Face node, model and skeleton names it by: an edit never changes it.
    const after = made.id === before.id ? made : { ...made, id: before.id }
    if (after === before) return
    apply(after)
    push({
      label: opts.label ?? 'Face',
      undo: () => apply(before),
      redo: () => apply(after),
      ...(opts.coalesce ? { coalesceKey: `face:${before.id}:${opts.label ?? ''}` } : {}),
    })
  }, [apply, push])

  const save = useCallback(() => { if (assetRef.current) saveFace(assetRef.current) }, [saveFace])

  // Hand the save to EngineContext, so Ctrl+S, Save All and the close-tab prompt reach the working copy.
  useEffect(() => {
    if (!tabId) return
    registerFaceApply({ tabId, apply: save })
    return () => registerFaceApply(null)
  }, [tabId, save, registerFaceApply])

  // The working copy, live in every Face node using it; the saved face back when the tab closes or changes.
  const { poseAssets } = useAssetLibrary()
  const savedRef = useRef({ faces, poseAssets })
  savedRef.current = { faces, poseAssets }
  useEffect(() => {
    if (!asset) return
    faceLibrary.upsert(runtimeFaces([asset], poseAssets)[0])
  }, [asset, poseAssets])
  useEffect(() => () => {
    const { faces: saved, poseAssets: poses } = savedRef.current
    faceLibrary.set(runtimeFaces(saved, poses))
  }, [editingFaceId])

  const value = useMemo<FaceSession>(() => ({ asset, patch, save }), [asset, patch, save])
  return <FaceContext.Provider value={value}>{children}</FaceContext.Provider>
}
