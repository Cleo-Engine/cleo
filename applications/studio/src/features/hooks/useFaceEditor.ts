import EventEmitter from '@cleo/app-kit/utils/eventEmitter'
import { Logger, Node, Scene, CleoEngine, markEditorOwned } from 'cleo'
import { buildFaceAsset, type FaceAsset } from '../../utils/faces'
import { cryptoRandomId } from '../../utils/ids'
import { instantiateModelAsset, type ModelAsset } from '../../utils/models'
import type { MaterialAsset } from '../../utils/materials'
import type { AnimationAsset } from '../../utils/animationAssets'
import type { RigAsset } from '../../utils/rigAssets'
import type { EditorTab } from '../engineContextTypes'
import { createAssetEditScene } from '../demoScene/createAssetEditScene'
import { createCharacterPreviewScene } from '../demoScene/createAnimationEditorScene'
import { facePreviewCandidates, frameFace, previewFaceNode } from '../face/facePreview'

type TabRuntime = { scene: Scene; rootId: string; previewModelId?: string }

/**
 * The face-tab slice, in the shape of `useSurfaceEditor` for the asset half and `useParticleSystemEditor` for the
 * preview. The face is edited as a working copy (FaceEditorContext), which the application's face library follows while
 * it is edited, so every placed character using the face shows an edit at once; a save writes it into the library.
 *
 * The tab tries the face on a character: a model that follows the face (else one whose skeleton's default it is,
 * else any with face-like morphs) placed under an editor-owned holder with an editor-owned Face node set to the
 * face, in a staging scene where animation runs, so it blinks and its look follows.
 */
export function useFaceEditor(deps: {
  facesRef: React.MutableRefObject<FaceAsset[]>
  tabsRef: React.MutableRefObject<EditorTab[]>
  setTabs: React.Dispatch<React.SetStateAction<EditorTab[]>>
  addFace: (f: FaceAsset) => void
  updateFace: (id: string, f: FaceAsset) => void
  setActiveTab: (id: string) => void
  commitTab: (tab: EditorTab, adoptTabId?: string) => void
  clearTabDirty: (id: string) => void
  instanceRef: React.MutableRefObject<CleoEngine | null>
  tabRuntimeRef: React.MutableRefObject<Map<string, TabRuntime>>
  dirtyArmedRef: React.MutableRefObject<boolean>
  eventEmitter: React.MutableRefObject<EventEmitter>
  withoutDirty: <T,>(fn: () => T) => T
  modelsRef: React.MutableRefObject<ModelAsset[]>
  materialsRef: React.MutableRefObject<MaterialAsset[]>
  animationsRef: React.MutableRefObject<AnimationAsset[]>
  rigsRef: React.MutableRefObject<RigAsset[]>
}) {
  const {
    facesRef, tabsRef, setTabs, addFace, updateFace, setActiveTab, commitTab, clearTabDirty,
    tabRuntimeRef, dirtyArmedRef, eventEmitter, withoutDirty, modelsRef, materialsRef, animationsRef, rigsRef,
  } = deps

  /** Put `model` (none: an empty stage) under the preview's holder, with the face's Face node. */
  const stage = (scene: Scene, holder: Node, faceId: string, model: ModelAsset | undefined) => {
    withoutDirty(() => {
      for (const c of [...holder.children]) if (c.nodeType !== 'face') holder.removeChild(c)
      if (model) instantiateModelAsset(model, holder, materialsRef.current, modelsRef.current, animationsRef.current)
      previewFaceNode(holder, faceId)
    })
    scene.root.updateTransforms()
  }

  const buildPreview = (face: FaceAsset, modelId?: string): TabRuntime => {
    // Disarm before building: see openMeshTab. The tab's activation re-arms it.
    dirtyArmedRef.current = false
    const scene = new Scene()
    scene.spawnRulesEnabled = false
    void createAssetEditScene(scene, withoutDirty)
    // Editor-OWNED, and so is everything under it: this tab saves the face's working copy, never scene content.
    const holder = markEditorOwned(new Node(face.name))
    scene.addNode(holder)
    const candidates = facePreviewCandidates(face.id, modelsRef.current, rigsRef.current, face)
    const model = (modelId ? candidates.find(m => m.id === modelId) : undefined) ?? candidates[0]
    stage(scene, holder, face.id, model)
    createCharacterPreviewScene(scene, holder, { silently: withoutDirty, environment: false })
    frameFace(scene, holder)
    // Started, as the other character previews are: its nodes update (the Face node among them) only then.
    scene.start()
    if (!model) Logger.info(`No model to try "${face.name}" on yet: import a head with morphs, or link one to it`, 'Studio')
    return { scene, rootId: holder.id, previewModelId: model?.id }
  }

  /** Open a face's tab, minting an empty one when called with no id (the "New ▸ Face" path). */
  const enterFaceEditor = (faceId?: string, adoptTabId?: string, name?: string): FaceAsset | undefined => {
    let asset = faceId ? facesRef.current.find(f => f.id === faceId) : undefined
    if (!faceId) {
      asset = buildFaceAsset(name ?? 'Face')
      // Into the library's ref at once (addFace), so the tab opens against the asset it was given.
      addFace(asset)
    }
    if (!asset) { Logger.error('Face not found', 'Studio'); return undefined }
    if (!adoptTabId && faceId) {
      const existing = tabsRef.current.find(t => t.kind === 'face' && t.faceId === faceId)
      if (existing) { setActiveTab(existing.id); return asset }
    }
    const tabId = adoptTabId ?? cryptoRandomId()
    tabRuntimeRef.current.set(tabId, buildPreview(asset))
    commitTab({ id: tabId, kind: 'face', title: asset.name, faceId: asset.id }, adoptTabId)
    eventEmitter.current.emit('TEXTURES_CHANGED')
    return asset
  }

  /** Try the open face tab's face on another model: swapped in place, under the same holder and Face node. */
  const setFacePreviewModel = (tabId: string, modelId: string) => {
    const tab = tabsRef.current.find(t => t.id === tabId)
    const rt = tabRuntimeRef.current.get(tabId)
    const holder = rt?.scene.getNodeById(rt.rootId)
    const model = modelsRef.current.find(m => m.id === modelId)
    if (!tab?.faceId || !rt || !holder || !model) return
    stage(rt.scene, holder, tab.faceId, model)
    rt.previewModelId = model.id
    frameFace(rt.scene, holder)
    eventEmitter.current.emit('TEXTURES_CHANGED')
    eventEmitter.current.emit('SCENE_CHANGED')
  }

  /** Persist an edited face. */
  const saveFace = (asset: FaceAsset) => {
    updateFace(asset.id, asset)
    facesRef.current = facesRef.current.map(f => (f.id === asset.id ? asset : f))
    const open = tabsRef.current.find(t => t.kind === 'face' && t.faceId === asset.id)
    if (open) {
      clearTabDirty(open.id)
      if (open.title !== asset.name) setTabs(prev => prev.map(t => (t.id === open.id ? { ...t, title: asset.name } : t)))
    }
    Logger.info(`Face "${asset.name}" saved`, 'Studio')
  }

  return { enterFaceEditor, saveFace, setFacePreviewModel }
}
