import { Logger } from 'cleo'
import { buildSurfaceAsset, type SurfaceAsset } from '../../utils/surfaces'
import { cryptoRandomId } from '../../utils/ids'
import type { EditorTab } from '../engineContextTypes'

/**
 * The surface-tab slice, in the shape of `useAiBrainEditor`. A surface tab owns no scene: it is two sound choices and
 * a speed curve, edited as a working copy (SurfaceEditorContext) and saved back into the library here.
 */
export function useSurfaceEditor(deps: {
  surfacesRef: React.MutableRefObject<SurfaceAsset[]>
  tabsRef: React.MutableRefObject<EditorTab[]>
  setTabs: React.Dispatch<React.SetStateAction<EditorTab[]>>
  addSurface: (s: SurfaceAsset) => void
  updateSurface: (id: string, s: SurfaceAsset) => void
  setActiveTab: (id: string) => void
  commitTab: (tab: EditorTab, adoptTabId?: string) => void
  clearTabDirty: (id: string) => void
}) {
  const { surfacesRef, tabsRef, setTabs, addSurface, updateSurface, setActiveTab, commitTab, clearTabDirty } = deps

  /** Open a surface's tab, minting one when called with no id (the "+ Add > Surface" path). */
  const enterSurfaceEditor = (surfaceId?: string, adoptTabId?: string, name?: string): SurfaceAsset | undefined => {
    let asset = surfaceId ? surfacesRef.current.find(s => s.id === surfaceId) : undefined
    if (!surfaceId) {
      asset = buildSurfaceAsset(name ?? 'Surface')
      addSurface(asset)
      // The library update lands a commit later: seed the ref so the tab opens against the asset it was given.
      surfacesRef.current = [...surfacesRef.current, asset]
    }
    if (!asset) { Logger.error('Surface not found', 'Studio'); return undefined }
    if (!adoptTabId && surfaceId) {
      const existing = tabsRef.current.find(t => t.kind === 'surface' && t.surfaceId === surfaceId)
      if (existing) { setActiveTab(existing.id); return asset }
    }
    const tabId = adoptTabId ?? cryptoRandomId()
    commitTab({ id: tabId, kind: 'surface', title: asset.name, surfaceId: asset.id }, adoptTabId)
    return asset
  }

  /** Persist an edited surface (the application's library follows the Studio one). */
  const saveSurface = (asset: SurfaceAsset) => {
    updateSurface(asset.id, asset)
    surfacesRef.current = surfacesRef.current.map(s => (s.id === asset.id ? asset : s))
    const open = tabsRef.current.find(t => t.kind === 'surface' && t.surfaceId === asset.id)
    if (open) {
      clearTabDirty(open.id)
      if (open.title !== asset.name) setTabs(prev => prev.map(t => (t.id === open.id ? { ...t, title: asset.name } : t)))
    }
    Logger.info(`Surface "${asset.name}" saved`, 'Studio')
  }

  return { enterSurfaceEditor, saveSurface }
}
