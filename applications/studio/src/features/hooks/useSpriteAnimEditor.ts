import { Logger } from 'cleo'
import type { AnimatedSpriteNode, Scene } from 'cleo'
import {
  buildSpriteAnimAsset, linkSpriteAnimToNode, reembedSpriteAnim, reembedSpriteAnimInJson, type SpriteAnimAsset,
} from '../../utils/spriteAnimAssets'
import { toRuntimeTileset, type TilesetAsset } from '../../utils/tilesets'
import type { Template } from '../../utils/templates'
import { cryptoRandomId } from '../../utils/ids'
import type { EditorTab } from '../engineContextTypes'

/**
 * The sprite animation tab slice, in the shape of `useDialogueEditor`. The tab owns no scene: it edits a working copy
 * (SpriteAnimContext) and saves it back into the library here, then re-embeds it into every Animated Sprite of every
 * live scene that links it, and into the library templates whose sprites link it (a spawned enemy plays what its
 * template carries).
 */
export function useSpriteAnimEditor(deps: {
  spriteAnimAssetsRef: React.MutableRefObject<SpriteAnimAsset[]>
  tilesetsRef: React.MutableRefObject<TilesetAsset[]>
  templatesRef: React.MutableRefObject<Template[]>
  updateTemplate: (id: string, t: Template) => void
  tabsRef: React.MutableRefObject<EditorTab[]>
  setTabs: React.Dispatch<React.SetStateAction<EditorTab[]>>
  addSpriteAnimAsset: (a: SpriteAnimAsset) => void
  updateSpriteAnimAsset: (id: string, a: SpriteAnimAsset) => void
  setActiveTab: (id: string) => void
  commitTab: (tab: EditorTab, adoptTabId?: string) => void
  clearTabDirty: (id: string) => void
  liveScenes: () => Scene[]
  onScenesChanged: () => void
  /** Run `fn` with no change it makes marking a tab unsaved. */
  withoutDirty: (fn: () => void) => void
}) {
  const { spriteAnimAssetsRef, tabsRef, setTabs, addSpriteAnimAsset, updateSpriteAnimAsset, setActiveTab, commitTab, clearTabDirty } = deps

  /**
   * Open a sprite animation's tab, minting one when called with no id (the "+ Add > Sprite animation" path), named
   * `name` and on `tilesetId`, or made from `from` (a set a sprite already carries, saved to the library).
   */
  const enterSpriteAnimEditor = (id?: string, adoptTabId?: string, name?: string,
                                 init?: Partial<Pick<SpriteAnimAsset, 'tilesetId' | 'set'>>): SpriteAnimAsset | undefined => {
    let asset = id ? spriteAnimAssetsRef.current.find(a => a.id === id) : undefined
    if (!id) {
      asset = buildSpriteAnimAsset(name ?? 'Sprite animation', init?.tilesetId ?? null, init?.set)
      addSpriteAnimAsset(asset)
      spriteAnimAssetsRef.current = [...spriteAnimAssetsRef.current, asset]
    }
    if (!asset) { Logger.error('Sprite animation not found', 'Studio'); return undefined }
    if (!adoptTabId && id) {
      const existing = tabsRef.current.find(t => t.kind === 'spriteAnim' && t.spriteAnimId === id)
      if (existing) { setActiveTab(existing.id); return asset }
    }
    const tabId = adoptTabId ?? cryptoRandomId()
    commitTab({ id: tabId, kind: 'spriteAnim', title: asset.name, spriteAnimId: asset.id }, adoptTabId)
    return asset
  }

  /** The runtime copy of the asset's tileset, for a sprite linking it that shows another (or none). */
  const tilesetOf = (asset: SpriteAnimAsset) => {
    const ts = asset.tilesetId ? deps.tilesetsRef.current.find(t => t.id === asset.tilesetId) : undefined
    return ts ? toRuntimeTileset(ts) : null
  }

  /** Persist an edited set, and push it into every sprite and library template that links it. */
  const saveSpriteAnimAsset = (asset: SpriteAnimAsset) => {
    updateSpriteAnimAsset(asset.id, asset)
    spriteAnimAssetsRef.current = spriteAnimAssetsRef.current.map(a => (a.id === asset.id ? asset : a))
    const tileset = tilesetOf(asset)
    let n = 0
    // Propagation, not an edit: run so neither this tab (its mark cleared below) nor the scene on screen is marked unsaved
    // by it. A scene refreshes a linked node's copy again as it loads (utils/sceneResync.ts).
    deps.withoutDirty(() => {
      for (const scene of deps.liveScenes()) n += reembedSpriteAnim(scene, asset, tileset)
      if (n) deps.onScenesChanged()
    })
    let templates = 0
    for (const t of deps.templatesRef.current) {
      const nodeJson = reembedSpriteAnimInJson(t.nodeJson, asset)
      if (nodeJson !== t.nodeJson) { deps.updateTemplate(t.id, { ...t, nodeJson }); templates++ }
    }
    const open = tabsRef.current.find(t => t.kind === 'spriteAnim' && t.spriteAnimId === asset.id)
    if (open) {
      clearTabDirty(open.id)
      if (open.title !== asset.name) setTabs(prev => prev.map(t => (t.id === open.id ? { ...t, title: asset.name } : t)))
    }
    const into = [n ? `${n} sprite${n === 1 ? '' : 's'}` : '', templates ? `${templates} template${templates === 1 ? '' : 's'}` : ''].filter(Boolean)
    Logger.info(`Sprite animation "${asset.name}" saved${into.length ? `, into ${into.join(' and ')}` : ''}`, 'Studio')
  }

  /** Copy a library set onto a sprite and record the link (giving it the set's tileset); null unlinks, keeping the copy. */
  const linkSpriteAnimAssetToNode = (node: AnimatedSpriteNode, id: string | null) => {
    const asset = id ? spriteAnimAssetsRef.current.find(a => a.id === id) ?? null : null
    linkSpriteAnimToNode(node, asset, asset ? tilesetOf(asset) : null)
  }

  return { enterSpriteAnimEditor, saveSpriteAnimAsset, linkSpriteAnimAssetToNode }
}
