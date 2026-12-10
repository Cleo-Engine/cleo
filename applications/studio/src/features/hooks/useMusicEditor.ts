import { Logger } from 'cleo'
import type { MusicNode, Scene } from 'cleo'
import { buildMusicAsset, linkMusicToNode, reembedMusic, type MusicAsset } from '../../utils/musicAssets'
import { cryptoRandomId } from '../../utils/ids'
import type { EditorTab } from '../engineContextTypes'

/**
 * The music-tab slice, in the shape of `useSurfaceEditor`. A music tab owns no scene: it is a piece of music's arrangement,
 * edited as a working copy (MusicEditorContext) and saved back into the library here, then re-embedded into every Music
 * node of every live scene that links it.
 */
export function useMusicEditor(deps: {
  musicAssetsRef: React.MutableRefObject<MusicAsset[]>
  tabsRef: React.MutableRefObject<EditorTab[]>
  setTabs: React.Dispatch<React.SetStateAction<EditorTab[]>>
  addMusicAsset: (m: MusicAsset) => void
  updateMusicAsset: (id: string, m: MusicAsset) => void
  setActiveTab: (id: string) => void
  commitTab: (tab: EditorTab, adoptTabId?: string) => void
  clearTabDirty: (id: string) => void
  liveScenes: () => Scene[]
  onScenesChanged: () => void
  /** Run `fn` with no change it makes marking a tab unsaved. */
  withoutDirty: (fn: () => void) => void
}) {
  const { musicAssetsRef, tabsRef, setTabs, addMusicAsset, updateMusicAsset, setActiveTab, commitTab, clearTabDirty } = deps

  /** Open a piece of music's tab, minting one when called with no id (the "+ Add > Music" path). */
  const enterMusicEditor = (musicId?: string, adoptTabId?: string, name?: string): MusicAsset | undefined => {
    let asset = musicId ? musicAssetsRef.current.find(m => m.id === musicId) : undefined
    if (!musicId) {
      asset = buildMusicAsset(name ?? 'Music')
      addMusicAsset(asset)
      musicAssetsRef.current = [...musicAssetsRef.current, asset]
    }
    if (!asset) { Logger.error('Music not found', 'Studio'); return undefined }
    if (!adoptTabId && musicId) {
      const existing = tabsRef.current.find(t => t.kind === 'music' && t.musicId === musicId)
      if (existing) { setActiveTab(existing.id); return asset }
    }
    const tabId = adoptTabId ?? cryptoRandomId()
    commitTab({ id: tabId, kind: 'music', title: asset.name, musicId: asset.id }, adoptTabId)
    return asset
  }

  /** Persist edited music, and push it into every Music node that links it. */
  const saveMusicAsset = (asset: MusicAsset) => {
    updateMusicAsset(asset.id, asset)
    musicAssetsRef.current = musicAssetsRef.current.map(m => (m.id === asset.id ? asset : m))
    // Saved: its tab is clean whatever the copying into nodes below does.
    for (const open of tabsRef.current.filter(t => t.kind === 'music' && t.musicId === asset.id)) {
      clearTabDirty(open.id)
      if (open.title !== asset.name) setTabs(prev => prev.map(t => (t.id === open.id ? { ...t, title: asset.name } : t)))
    }
    let n = 0
    // Propagation, not an edit: run so neither this tab nor the scene on screen is marked unsaved by it. A scene refreshes
    // a linked node's copy again as it loads (utils/sceneResync.ts), so a node it fails on here still gets the music.
    try {
      deps.withoutDirty(() => {
        for (const scene of deps.liveScenes()) n += reembedMusic(scene, asset)
        if (n) deps.onScenesChanged()
      })
    } catch (e) {
      Logger.error(`Music "${asset.name}" saved, but copying it into its Music nodes failed: ${e instanceof Error ? e.message : e}`, 'Studio')
    }
    Logger.info(`Music "${asset.name}" saved${n ? `, into ${n} node${n === 1 ? '' : 's'}` : ''}`, 'Studio')
  }

  /** Copy library music onto a node and record the link; null unlinks, keeping the copy. */
  const linkMusicAssetToNode = (node: MusicNode, id: string | null) => {
    linkMusicToNode(node, id ? musicAssetsRef.current.find(m => m.id === id) ?? null : null)
  }

  return { enterMusicEditor, saveMusicAsset, linkMusicAssetToNode }
}
