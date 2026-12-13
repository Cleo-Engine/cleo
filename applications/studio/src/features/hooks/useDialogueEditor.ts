import { Logger } from 'cleo'
import type { DialogueNode, Scene } from 'cleo'
import { buildDialogueAsset, linkDialogueToNode, reembedDialogue, type DialogueAsset } from '../../utils/dialogueAssets'
import { cryptoRandomId } from '../../utils/ids'
import type { EditorTab } from '../engineContextTypes'

/**
 * The dialogue-tab slice, in the shape of `useSurfaceEditor`. A dialogue tab owns no scene: it is a conversation's lines,
 * edited as a working copy (DialogueEditorContext) and saved back into the library here, then re-embedded into every Dialogue
 * node of every live scene that links it.
 */
export function useDialogueEditor(deps: {
  dialogueAssetsRef: React.MutableRefObject<DialogueAsset[]>
  tabsRef: React.MutableRefObject<EditorTab[]>
  setTabs: React.Dispatch<React.SetStateAction<EditorTab[]>>
  addDialogueAsset: (m: DialogueAsset) => void
  updateDialogueAsset: (id: string, m: DialogueAsset) => void
  setActiveTab: (id: string) => void
  commitTab: (tab: EditorTab, adoptTabId?: string) => void
  clearTabDirty: (id: string) => void
  liveScenes: () => Scene[]
  onScenesChanged: () => void
  /** Run `fn` with no change it makes marking a tab unsaved. */
  withoutDirty: (fn: () => void) => void
}) {
  const { dialogueAssetsRef, tabsRef, setTabs, addDialogueAsset, updateDialogueAsset, setActiveTab, commitTab, clearTabDirty } = deps

  /** Open a dialogue's tab, minting one when called with no id (the "+ Add > Dialogue" path). */
  const enterDialogueEditor = (dialogueId?: string, adoptTabId?: string, name?: string): DialogueAsset | undefined => {
    let asset = dialogueId ? dialogueAssetsRef.current.find(m => m.id === dialogueId) : undefined
    if (!dialogueId) {
      asset = buildDialogueAsset(name ?? 'Dialogue')
      addDialogueAsset(asset)
      dialogueAssetsRef.current = [...dialogueAssetsRef.current, asset]
    }
    if (!asset) { Logger.error('Dialogue not found', 'Studio'); return undefined }
    if (!adoptTabId && dialogueId) {
      const existing = tabsRef.current.find(t => t.kind === 'dialogue' && t.dialogueId === dialogueId)
      if (existing) { setActiveTab(existing.id); return asset }
    }
    const tabId = adoptTabId ?? cryptoRandomId()
    commitTab({ id: tabId, kind: 'dialogue', title: asset.name, dialogueId: asset.id }, adoptTabId)
    return asset
  }

  /** Persist an edited dialogue, and push it into every Dialogue node that links it. */
  const saveDialogueAsset = (asset: DialogueAsset) => {
    updateDialogueAsset(asset.id, asset)
    dialogueAssetsRef.current = dialogueAssetsRef.current.map(m => (m.id === asset.id ? asset : m))
    let n = 0
    // Propagation, not an edit: run so neither this tab (its mark cleared below) nor the scene on screen is marked unsaved
    // by it. A scene refreshes a linked node's copy again as it loads (utils/sceneResync.ts).
    deps.withoutDirty(() => {
      for (const scene of deps.liveScenes()) n += reembedDialogue(scene, asset)
      if (n) deps.onScenesChanged()
    })
    const open = tabsRef.current.find(t => t.kind === 'dialogue' && t.dialogueId === asset.id)
    if (open) {
      clearTabDirty(open.id)
      if (open.title !== asset.name) setTabs(prev => prev.map(t => (t.id === open.id ? { ...t, title: asset.name } : t)))
    }
    Logger.info(`Dialogue "${asset.name}" saved${n ? `, into ${n} node${n === 1 ? '' : 's'}` : ''}`, 'Studio')
  }

  /** Copy a library dialogue onto a node and record the link; null unlinks, keeping the copy. */
  const linkDialogueAssetToNode = (node: DialogueNode, id: string | null) => {
    linkDialogueToNode(node, id ? dialogueAssetsRef.current.find(m => m.id === id) ?? null : null)
  }

  return { enterDialogueEditor, saveDialogueAsset, linkDialogueAssetToNode }
}
