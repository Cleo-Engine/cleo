import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { CleoEngine, Logger, TextureManager, AudioManager, isDerivedTextureId, isVideoTextureId } from 'cleo'
import { useCleoEngine } from '../EngineContext'
import { useAssetLibrary } from '../AssetLibraryContext'
import { idbGet, idbSet } from '@cleo/app-kit/utils/idb'
import { scheduleProjectWrite } from '../../utils/projectLifecycle'
import {
  EMPTY_VFS, LibSnapshot, VfsEntry, VfsIndex, vfsKey,
  AssetKind, indexByPath, reconcileVfs, repairVfs, baseOf, stemOf, materialInstanceHome, dirOf,
} from '../../utils/vfs'
import { pinKey, useCreatorPins } from '../creator/creatorPins'
import { AssetDeps, sizeOfAsset } from './assetKinds'
import { reconcileTextureAssets } from '../../utils/textureAssets'
import { isLodTextureId } from '../../utils/lodTextures'
import type { LiveTexture } from '../../utils/textureAssets'
import { reconcileSoundAssets } from '../../utils/soundSamples'
import type { LiveSound } from '../../utils/soundSamples'
import { placementFor, registerVfsView, relocationFor, settleRelocations } from '../../utils/vfsPlacements'
import { isMaterialInstance } from '../../utils/materialInstances'
import { withTextureHint } from '../assetSources/textureHints'
import { useAssetSources } from '../assetSources/registry'
import { externalRootsOf, landingFolderFor } from '../../utils/assetRoots'

// Owns the asset explorer's virtual filesystem: the folder layout, persisted to IndexedDB under
// `cleo_vfs`, and the reconciliation that keeps it in step with the five flat asset libraries.
// Mounted above <Editor> so it keeps reconciling while the Assets tab is hidden.

// Built-in textures the explorer must never show. `__packed__` ids are engine-derived channel packs,
// rebuilt from the source maps on demand, so they are not assets and have no bytes to store. `__uiComposite:` ids are
// a running application's pictures of its world panels (the engine's uiComposite.ts), made and dropped as it plays:
// filed as assets, every Play wrote a texture file per panel into the project. `video:` ids are a playing Video node's
// picture (engine core/assets/videoSources.ts): the video asset is the asset, and its texture has no bytes of its own.
export function isUserTexture(id: string): boolean {
  return !(id.includes('__editor__') || id.includes('__debug__') || id.startsWith('__uiComposite:') || isVideoTextureId(id)
    || isDerivedTextureId(id) || isLodTextureId(id) || id === 'Null')
}

type VfsContextValue = {
  vfs: VfsIndex
  setVfs: React.Dispatch<React.SetStateAction<VfsIndex>>
  libs: LibSnapshot
  /** path -> entry, rebuilt whenever the index changes. */
  pathIndex: Map<string, VfsEntry>
  /** Same map behind a ref, for the DOM-level drag-out handlers (which register once). */
  pathIndexRef: React.MutableRefObject<Map<string, VfsEntry>>
  /**
   * Folder path -> the single AssetKind it holds, for folders that hold exactly one. Absent means mixed
   * or empty. Read through a ref because the file manager captures its icon callback on FIRST render and
   * never rebuilds it.
   */
  folderKindsRef: React.MutableRefObject<Map<string, AssetKind>>
  /** The folder the user is browsing — where assets created outside the explorer land. */
  landingFolderRef: React.MutableRefObject<string>
  /**
   * Reads the folder the explorer is SHOWING, straight from the file manager, while it is mounted. The
   * landing ref is only a mirror fed by `set-path`, which SVAR does not fire when it remounts at `/`,
   * renames/moves/deletes the open folder, or switches split-view panels — so it can name a folder the
   * user is no longer in.
   */
  browsedFolderRef: React.MutableRefObject<(() => string | null) | null>
  /**
   * The folder the explorer reopens at. Studio's dock tears the Assets panel down and builds it again on a mode
   * change (a mode with no saved layout, Options, Play), and a fresh file manager opens at `/`; this keeps the
   * folder for the next mount. Per project: the provider lives inside the project boundary.
   */
  explorerPathRef: React.MutableRefObject<string>
  /** Everything the per-kind adapters need, behind a ref so event handlers can register once. */
  depsRef: React.MutableRefObject<AssetDeps>
  /**
   * The folders shown as roots beside the application's own (utils/assetRoots.ts): one per asset source the project has
   * downloaded from (`/Poly Haven`), then `/Creator`. Same value behind a ref for handlers registered once.
   */
  externalRoots: readonly string[]
  externalRootsRef: React.MutableRefObject<readonly string[]>
  /** True once the index and every IndexedDB library have loaded: the file manager may now mount. */
  ready: boolean
}

const VfsContext = createContext<VfsContextValue | null>(null)

export function useVfs(): VfsContextValue {
  const ctx = useContext(VfsContext)
  if (!ctx) throw new Error('useVfs must be used within a VfsProvider')
  return ctx
}

// The latest committed context, for code that runs outside React and cannot call a hook: the agent bridge's
// asset_files and asset_list, which act on the explorer as its own handlers do.
let committed: VfsContextValue | null = null

/** The explorer's index, its setter and its libraries as last rendered; null before the provider mounts. */
export function committedVfs(): VfsContextValue | null { return committed }

export function VfsProvider({ children }: { children: React.ReactNode }) {
  const engine = useCleoEngine()
  const creatorPins = useCreatorPins()
  const { eventEmitter, isSceneReady, texturesPreloaded, audioPreloaded, sceneList } = engine
  // The five libraries come from the split-out slice, so reconciliation re-runs on library changes only.
  const {
    assetsLoaded,
    materials, terrainMaterials, templates, models, scriptAssets, animationFields, animations, rigs, tilesets, aiBrains,
    particleSystems, spriteEffects, motionDatabases, sequences, surfaces, faces, musicAssets, dialogueAssets, spriteAnimAssets, landscapeGeometries, animControllers, boneMasks, poseAssets,
    pointClouds, splatAssets, volumeScanAssets, videoAssets,
    images, textures, addImage, addTextureAsset, updateTextureAsset,
    audioSources, soundSamples, addAudioSource, addSoundSample,
  } = useAssetLibrary()

  const [vfs, setVfs] = useState<VfsIndex>(EMPTY_VFS)
  const vfsLoadedRef = useRef(false)
  const [vfsLoaded, setVfsLoaded] = useState(false)
  const vfsRef = useRef(vfs)
  vfsRef.current = vfs

  // Textures live in the TextureManager singleton, not React state; mirror their ids here and refresh on
  // the events that add/remove them.
  const [textureIds, setTextureIds] = useState<string[]>([])
  useEffect(() => {
    const refresh = () => {
      const ids = Array.from(TextureManager.Instance.textures.keys()).filter(isUserTexture)
      setTextureIds(prev => (prev.length === ids.length && prev.every((id, i) => id === ids[i]) ? prev : ids))
    }
    refresh()
    // A running application changes its scene constantly and never registers a texture: skip the walk then.
    const onScene = () => { if (CleoEngine.authoringMode) refresh() }
    eventEmitter.on('TEXTURES_CHANGED', refresh)
    eventEmitter.on('SCENE_CHANGED', onScene)
    return () => { eventEmitter.off('TEXTURES_CHANGED', refresh); eventEmitter.off('SCENE_CHANGED', onScene) }
  }, [eventEmitter])

  /**
   * Derive the Image and Texture records from what is actually registered in the TextureManager.
   *
   * THIS IS THE IMAGE/TEXTURE MIGRATION, and it is a continuous reconciler rather than a one-shot
   * versioned pass on purpose: the same code covers the first boot after the upgrade, a model import, an
   * atlas import, a scene parse and a bundle import, instead of six call-site edits plus a marker key
   * that a bundle written by an older build would slip straight past. It mints only for an id that has no
   * record, so running it on every library change is idempotent.
   *
   * Gated on the same conditions as `pruneTextures` below, and for the same reason: before the libraries
   * have finished their IndexedDB reads every live texture LOOKS new, and minting against two empty
   * arrays would produce a duplicate record set that then loses to the real read. `assetsLoaded` now
   * waits on the image and texture libraries too (see EngineContext's predicate).
   */
  // Bumped when textures that were still reading their bytes have them: the id list did not change, so
  // nothing else would run the reconciler again for them.
  const [bytesArrived, setBytesArrived] = useState(0)
  useEffect(() => {
    // And the stored index read, so a minted record can take its name from the entry already there.
    if (!assetsLoaded || !texturesPreloaded || !isSceneReady || !vfsLoaded) return
    const tm = TextureManager.Instance
    const live: LiveTexture[] = textureIds.map(id => {
      const texture = tm.getTexture(id)
      const source = tm.getSource(id)
      return {
        id,
        config: texture?.config,
        width: texture?.width ?? 0,
        height: texture?.height ?? 0,
        source: source ? { mime: source.mime, byteLength: source.bytes.byteLength } : null,
        pending: tm.isAwaitingBytes(id),
      }
    })
    // Names from the explorer's own entries where it has them: a bundle's index names every texture, and
    // the records minted here would otherwise carry the hash ids and drag the entries' names along.
    const named = new Map<string, string>()
    // A texture the Creator sync registered from a .glb has a hash id; it gives the readable name.
    for (const [id, name] of creatorPins.names) { named.set(`texture:${id}`, name); named.set(`image:${id}`, `${name}.png`) }
    for (const e of vfsRef.current.entries) {
      if (e.kind === 'texture') named.set(`texture:${e.assetId}`, stemOf(baseOf(e.path)))
      else if (e.kind === 'image') named.set(`image:${e.assetId}`, baseOf(e.path))
    }
    const next = reconcileTextureAssets(live, images, textures, (kind, id) => named.get(`${kind}:${id}`))
    let cancelled = false
    // Some are still reading their bytes: decide those once every load has landed.
    if (next.pending) void tm.whenLoaded().then(() => { if (!cancelled) setBytesArrived(n => n + 1) })
    if (next.changed) {
      // Added one at a time through the library actions rather than by replacing the arrays: those actions
      // are what the persistence hook and the live-GPU retune are wired to.
      for (const image of next.images) if (!images.some(i => i.id === image.id)) addImage(image)
      const current = new Map(textures.map(t => [t.id, t]))
      for (const texture of next.textures) {
        const was = current.get(texture.id)
        // A texture an asset source downloaded carries where it came from (assetSources/textureHints.ts).
        if (!was) addTextureAsset(withTextureHint(texture))
        // A `runtime` record whose bytes are here now: it becomes image-sourced, so a save keeps them.
        else if (was !== texture) updateTextureAsset(texture.id, texture)
      }
    }
    return () => { cancelled = true }
  }, [assetsLoaded, texturesPreloaded, isSceneReady, vfsLoaded, textureIds, images, textures, addImage, addTextureAsset, updateTextureAsset, bytesArrived])

  // Sounds live in the AudioManager singleton, not React state; mirror their ids here and refresh on the
  // events that add or remove them. The exact shape of the texture mirror above.
  const [soundIds, setSoundIds] = useState<string[]>([])
  useEffect(() => {
    const refresh = () => {
      const ids = Array.from(AudioManager.Instance.sounds.keys())
      setSoundIds(prev => (prev.length === ids.length && prev.every((id, i) => id === ids[i]) ? prev : ids))
    }
    refresh()
    eventEmitter.on('SOUNDS_CHANGED', refresh)
    return () => { eventEmitter.off('SOUNDS_CHANGED', refresh) }
  }, [eventEmitter])

  /**
   * Derive the AudioSource and SoundSample records from what is registered in the AudioManager.
   *
   * The audio twin of the texture reconciler above, gated the same way and for the same reason: before
   * the libraries have finished their IndexedDB reads every live sample LOOKS new, and minting against
   * two empty arrays would produce a duplicate record set that then loses to the real read.
   */
  useEffect(() => {
    if (!assetsLoaded || !audioPreloaded || !isSceneReady) return
    const am = AudioManager.Instance
    const live: LiveSound[] = soundIds.map(id => {
      const sound = am.getSound(id)
      const source = am.getSource(id)
      return {
        id,
        settings: sound?.settings,
        duration: sound?.duration ?? 0,
        source: source ? { mime: source.mime, byteLength: source.bytes.byteLength } : null,
      }
    })
    const next = reconcileSoundAssets(live, audioSources, soundSamples)
    if (!next.changed) return
    for (const source of next.sources) if (!audioSources.some(a => a.id === source.id)) addAudioSource(source)
    for (const sample of next.samples) if (!soundSamples.some(s => s.id === sample.id)) addSoundSample(sample)
  }, [assetsLoaded, audioPreloaded, isSceneReady, soundIds, audioSources, soundSamples, addAudioSource, addSoundSample])

  const libs: LibSnapshot = useMemo(
    // LOD twins are left out of what the explorer indexes — including the records minted for them before
    // they were hidden, which the reconcile then prunes from the tree (the records themselves stay).
    () => ({ materials, terrainMaterials, templates, models, scripts: scriptAssets, animationFields, animations, rigs, tilesets, aiBrains, particleSystems, spriteEffects, motionDatabases, sequences, surfaces, faces, musicAssets, dialogueAssets, spriteAnimAssets, landscapeGeometries, animControllers, boneMasks, poseAssets, pointClouds, splatAssets, volumeScanAssets, videoAssets, scenes: sceneList,
      images: images.filter(i => !isLodTextureId(i.id)), textures: textures.filter(t => !isLodTextureId(t.id)),
      audioSources, soundSamples, textureIds }),
    [materials, terrainMaterials, templates, models, scriptAssets, animationFields, animations, rigs, tilesets, aiBrains, particleSystems, spriteEffects, motionDatabases, sequences, surfaces, faces, musicAssets, dialogueAssets, spriteAnimAssets, landscapeGeometries, animControllers, boneMasks, poseAssets, pointClouds, splatAssets, volumeScanAssets, videoAssets, sceneList, images, textures, audioSources, soundSamples, textureIds],
  )

  const depsRef = useRef<AssetDeps>(null as any)
  depsRef.current = {
    materials, terrainMaterials, templates, models, scripts: scriptAssets, animationFields, animations, rigs, tilesets, aiBrains,
    particleSystems, spriteEffects, motionDatabases, sequences, surfaces, faces, musicAssets, dialogueAssets, spriteAnimAssets, landscapeGeometries, animControllers, boneMasks, poseAssets,
    pointClouds, splatAssets, volumeScanAssets, videoAssets,
    images, textures, audioSources, soundSamples,
    scenes: sceneList,
    addImage: engine.addImage,
    updateImage: engine.updateImage,
    removeImage: engine.removeImage,
    addTextureAsset: engine.addTextureAsset,
    updateTextureAsset: engine.updateTextureAsset,
    removeTextureAsset: engine.removeTextureAsset,
    addAudioSource: engine.addAudioSource,
    updateAudioSource: engine.updateAudioSource,
    removeAudioSource: engine.removeAudioSource,
    addSoundSample: engine.addSoundSample,
    updateSoundSample: engine.updateSoundSample,
    removeSoundSample: engine.removeSoundSample,
    enterSoundEditor: engine.enterSoundEditor,
    addMaterial: engine.addMaterial,
    updateMaterial: engine.updateMaterial,
    removeMaterial: engine.removeMaterial,
    addTerrainMaterial: engine.addTerrainMaterial,
    updateTerrainMaterial: engine.updateTerrainMaterial,
    removeTerrainMaterial: engine.removeTerrainMaterial,
    addTemplate: engine.addTemplate,
    updateTemplate: engine.updateTemplate,
    removeTemplate: engine.removeTemplate,
    addModel: engine.addModel,
    updateModel: engine.updateModel,
    removeModel: engine.removeModel,
    addScriptAsset: engine.addScriptAsset,
    updateScriptAsset: engine.updateScriptAsset,
    removeScriptAsset: engine.removeScriptAsset,
    addAnimationField: engine.addAnimationField,
    updateAnimationField: engine.updateAnimationField,
    removeAnimationField: engine.removeAnimationField,
    enterRigEditor: engine.enterRigEditor,
    enterClipEditor: engine.enterClipEditor,
    addRig: engine.addRig,
    updateRig: engine.updateRig,
    removeRig: engine.removeRig,
    addAnimation: engine.addAnimation,
    updateAnimation: engine.updateAnimation,
    removeAnimation: engine.removeAnimation,
    addAiBrain: engine.addAiBrain,
    updateAiBrain: engine.updateAiBrain,
    removeAiBrain: engine.removeAiBrain,
    addParticleSystem: engine.addParticleSystem,
    updateParticleSystem: engine.updateParticleSystem,
    removeParticleSystem: engine.removeParticleSystem,
    addSpriteEffect: engine.addSpriteEffect,
    updateSpriteEffect: engine.updateSpriteEffect,
    removeSpriteEffect: engine.removeSpriteEffect,
    addMotionDatabase: engine.addMotionDatabase,
    updateMotionDatabase: engine.updateMotionDatabase,
    removeMotionDatabase: engine.removeMotionDatabase,
    addSequence: engine.addSequence,
    updateSequence: engine.updateSequence,
    removeSequence: engine.removeSequence,
    addSurface: engine.addSurface,
    updateSurface: engine.updateSurface,
    removeSurface: engine.removeSurface,
    addFace: engine.addFace,
    updateFace: engine.updateFace,
    removeFace: engine.removeFace,
    addMusicAsset: engine.addMusicAsset,
    updateMusicAsset: engine.updateMusicAsset,
    removeMusicAsset: engine.removeMusicAsset,
    addDialogueAsset: engine.addDialogueAsset,
    updateDialogueAsset: engine.updateDialogueAsset,
    removeDialogueAsset: engine.removeDialogueAsset,
    addSpriteAnimAsset: engine.addSpriteAnimAsset,
    updateSpriteAnimAsset: engine.updateSpriteAnimAsset,
    removeSpriteAnimAsset: engine.removeSpriteAnimAsset,
    addLandscapeGeometry: engine.addLandscapeGeometry,
    updateLandscapeGeometry: engine.updateLandscapeGeometry,
    removeLandscapeGeometry: engine.removeLandscapeGeometry,
    addPointCloud: engine.addPointCloud,
    updatePointCloud: engine.updatePointCloud,
    removePointCloud: engine.removePointCloud,
    addSplatAsset: engine.addSplatAsset,
    updateSplatAsset: engine.updateSplatAsset,
    removeSplatAsset: engine.removeSplatAsset,
    addVolumeScanAsset: engine.addVolumeScanAsset,
    updateVolumeScanAsset: engine.updateVolumeScanAsset,
    removeVolumeScanAsset: engine.removeVolumeScanAsset,
    addVideoAsset: engine.addVideoAsset,
    updateVideoAsset: engine.updateVideoAsset,
    removeVideoAsset: engine.removeVideoAsset,
    addAnimController: engine.addAnimController,
    updateAnimController: engine.updateAnimController,
    removeAnimController: engine.removeAnimController,
    addBoneMask: engine.addBoneMask,
    updateBoneMask: engine.updateBoneMask,
    removeBoneMask: engine.removeBoneMask,
    addPoseAsset: engine.addPoseAsset,
    updatePoseAsset: engine.updatePoseAsset,
    removePoseAsset: engine.removePoseAsset,
    openAnimController: engine.openAnimController,
    addTileset: engine.addTileset,
    updateTileset: engine.updateTileset,
    removeTileset: engine.removeTileset,
    createScene: engine.createScene,
    renameScene: engine.renameScene,
    deleteScene: engine.deleteScene,
    duplicateScene: engine.duplicateScene,
    openScene: engine.openScene,
    setMainScene: engine.setMainScene,
    enterMaterialEditor: engine.enterMaterialEditor,
    enterTerrainMaterialEditor: engine.enterTerrainMaterialEditor,
    enterTemplateEditor: engine.enterTemplateEditor,
    createTemplateVariant: engine.createTemplateVariant,
    enterScriptEditor: engine.enterScriptEditor,
    enterModelEditor: engine.enterModelEditor,
    enterAnimationFieldEditor: engine.enterAnimationFieldEditor,
    enterTilesetEditor: engine.enterTilesetEditor,
    enterAiBrainEditor: engine.enterAiBrainEditor,
    enterParticleSystemEditor: engine.enterParticleSystemEditor,
    enterSpriteEffectEditor: id => engine.enterSpriteEffectEditor(id),
    enterMotionDatabaseEditor: id => engine.enterMotionDatabaseEditor(id),
    enterSequenceEditor: id => engine.enterSequenceEditor(id),
    enterSurfaceEditor: id => { engine.enterSurfaceEditor(id) },
    enterFaceEditor: id => { engine.enterFaceEditor(id) },
    enterMusicEditor: id => { engine.enterMusicEditor(id) },
    enterDialogueEditor: id => { engine.enterDialogueEditor(id) },
    enterSpriteAnimEditor: id => { engine.enterSpriteAnimEditor(id) },
    enterTextureEditor: engine.enterTextureEditor,
    emit: (event, payload) => eventEmitter.emit(event as any, payload),
  }

  const landingFolderRef = useRef<string>('/')
  const browsedFolderRef = useRef<(() => string | null) | null>(null)
  const explorerPathRef = useRef<string>('/')

  // The names of the asset sources the project's assets came from: the running addons' and those the downloads
  // recorded (provenance), so the roots stay apart while a source's addon is off.
  const registeredSources = useAssetSources()
  // Not a prefab source's: a prefab installs as the application's own files, under /Prefabs (features/prefabs), which
  // stay editable and movable like any of the application's folders.
  const sourceNames = useMemo(() => {
    const names = new Set(registeredSources.filter(s => s.kinds.some(k => k !== 'prefab')).map(s => s.name))
    for (const list of [models, materials, textures] as const)
      for (const asset of list as readonly { provenance?: { sourceName: string; kind: string } }[])
        if (asset.provenance?.sourceName && asset.provenance.kind !== 'prefab') names.add(asset.provenance.sourceName)
    return [...names].sort()
  }, [registeredSources, models, materials, textures])
  const sourceNamesRef = useRef(sourceNames)
  sourceNamesRef.current = sourceNames

  // Initial read; on a first run this stays EMPTY_VFS and the reconcile below lands every existing asset
  // at the root. Everything off disk goes through repairVfs first: a stored index with a missing ancestor
  // folder or a twice-claimed path makes FileTree.add dereference an absent parent on every load.
  useEffect(() => {
    (async () => {
      try {
        const stored = await idbGet<VfsIndex>(vfsKey())
        if (stored?.entries) {
          const { next, notes } = repairVfs(stored)
          if (notes.length) {
            Logger.warn(`Repaired the asset index on load: ${notes.join('; ')}`, 'Studio')
            idbSet(vfsKey(), next).catch(e => console.warn('Failed to persist the repaired asset index:', e))
          }
          setVfs(next)
        }
      } catch (e) { console.warn('Failed to load the asset index:', e) }
      finally { vfsLoadedRef.current = true; setVfsLoaded(true) }
    })()
  }, [])

  // Index assets created outside the explorer, follow renames, and (once the libraries have loaded) drop
  // entries whose asset is gone. Pruning is irreversible once the debounced write lands, and `assetsLoaded`
  // can flip a commit BEFORE the library values reach this component; pruning against libraries that
  // merely look empty deletes the whole folder layout, so require at least one asset to be present.
  const librariesPopulated = !!(materials.length || terrainMaterials.length || templates.length
    || models.length || scriptAssets.length || animationFields.length || animations.length || tilesets.length
    || aiBrains.length || particleSystems.length || spriteEffects.length || motionDatabases.length || sequences.length || surfaces.length || faces.length || musicAssets.length || dialogueAssets.length || spriteAnimAssets.length || landscapeGeometries.length || animControllers.length || boneMasks.length || poseAssets.length
    || pointClouds.length || splatAssets.length || volumeScanAssets.length || videoAssets.length)

  useEffect(() => {
    if (!vfsLoaded) return
    setVfs(prev => {
      // The live folder when the explorer can say; else the mirror — and never a folder that is gone, nor one in
      // Poly Haven or Creator (what they hold comes from elsewhere: something made here belongs to the application).
      const wanted = browsedFolderRef.current?.() ?? landingFolderRef.current
      const roots = externalRootsOf(prev.folders, sourceNamesRef.current)
      const landingFolder = landingFolderFor(wanted === '/' || prev.folders.includes(wanted) ? wanted : '/', roots)
      // A new material instance lands in the MaterialInstances folder beside its parent (or in /Material Instances
      // when the parent is in Poly Haven or Creator). Resolved here, in the pass that indexes it, so a parent made in
      // the same batch is found too.
      const materialById = new Map(libs.materials.map(m => [m.id, m]))
      const instanceHome = (kind: AssetKind, id: string, folderOf: (kind: AssetKind, id: string) => string | undefined) => {
        if (kind !== 'material') return undefined
        const record = materialById.get(id)
        if (!isMaterialInstance(record)) return undefined
        const parentId = record.instance.parentMaterialId
        return materialInstanceHome(folderOf('material', parentId) ?? placementFor('material', parentId), roots)
      }
      const { next, changed } = reconcileVfs(prev, libs, {
        landingFolder,
        prune: assetsLoaded && librariesPopulated,
        // Textures have no library to look "populated"; preload settling is the equivalent signal.
        // `isSceneReady` on top of it: restoring the initial scene registers more textures.
        pruneTextures: assetsLoaded && texturesPreloaded && isSceneReady,
        sizeOf: (kind: AssetKind, assetId: string) => sizeOfAsset(kind, assetId, depsRef.current),
        // The Creator sync's assets live in /Creator/<Kind>/<Name> (creator/creatorPins.ts).
        pinnedFolder: (kind: AssetKind, assetId: string) => creatorPins.folders.get(pinKey(kind, assetId)),
        // A new asset whose maker asked for a folder (an asset-source download, utils/vfsPlacements.ts).
        placeFolder: (kind, id, folderOf) => placementFor(kind, id) ?? instanceHome(kind, id, folderOf),
        // An asset its maker sorted after it was indexed (a model import's textures).
        relocate: relocationFor,
      })
      return changed ? next : prev
    })
  }, [vfsLoaded, libs, assetsLoaded, librariesPopulated, texturesPreloaded, isSceneReady, creatorPins])

  // Persist, debounced: texture registration is chatty while a project or a mesh import loads.
  useEffect(() => {
    if (!vfsLoaded) return
    // Through the project's writes: a project switch lands it rather than losing it (utils/projectLifecycle.ts).
    return scheduleProjectWrite(300, () =>
      idbSet(vfsKey(), vfs).catch(e => console.warn('Failed to persist the asset index:', e)))
  }, [vfs, vfsLoaded])

  const pathIndex = useMemo(() => indexByPath(vfs), [vfs])
  const pathIndexRef = useRef(pathIndex)
  pathIndexRef.current = pathIndex

  /**
   * Which folders hold exactly one kind of asset.
   *
   * Judged on DIRECT children only, ignoring subfolders — which is what makes `/Textures/Source` (all
   * images) read as images while `/Textures` (all .tex, with the images nested one level down) reads as
   * textures. Counting descendants would make both of them mixed.
   */
  const folderKinds = useMemo(() => {
    const kinds = new Map<string, AssetKind | null>()
    for (const e of vfs.entries) {
      const dir = e.path.slice(0, Math.max(1, e.path.lastIndexOf('/')))
      const seen = kinds.get(dir)
      // null marks "already mixed", so a third entry cannot un-mix it.
      if (seen === undefined) kinds.set(dir, e.kind)
      else if (seen !== e.kind) kinds.set(dir, null)
    }
    const only = new Map<string, AssetKind>()
    for (const [dir, kind] of kinds) if (kind) only.set(dir, kind)
    return only
  }, [vfs.entries])

  const folderKindsRef = useRef(folderKinds)
  folderKindsRef.current = folderKinds

  // Latched: the file manager keeps its tree, open folders and current path in its own store, so a flicker
  // back to false would remount it and lose all of that.
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (!ready && vfsLoaded && assetsLoaded && isSceneReady) setReady(true)
  }, [ready, vfsLoaded, assetsLoaded, isSceneReady])

  // Scripts import each other by their path in this tree ('@/Shared/Math'), and the engine context — which
  // builds Play and re-derives inherited script fields — sits ABOVE this provider. Push it the index.
  const { syncScriptPaths } = engine
  useEffect(() => {
    syncScriptPaths(new Map(vfs.entries.filter(e => e.kind === 'script').map(e => [e.assetId, e.path] as const)))
  }, [vfs.entries, syncScriptPaths])

  // Kept as one array identity while the roots are the same: the explorer re-promotes its tree whenever it changes.
  const rootsKey = externalRootsOf(vfs.folders, sourceNames).join('\n')
  const externalRoots = useMemo<readonly string[]>(() => rootsKey ? rootsKey.split('\n') : [], [rootsKey])
  const externalRootsRef = useRef(externalRoots)
  externalRootsRef.current = externalRoots

  // A relocation (a model import sorting its textures into their materials' folders) is forgotten once its asset is
  // there, in a committed index: from then on the asset stays wherever the user moves it.
  useEffect(() => { settleRelocations(vfs.entries) }, [vfs.entries])

  // The model importer (in EngineContext, above this provider) names its folders apart from the ones here, and puts a
  // model from the computer in a folder of its own inside the one being browsed.
  useEffect(() => {
    registerVfsView({
      folders: () => vfsRef.current.folders,
      landing: () => {
        const wanted = browsedFolderRef.current?.() ?? landingFolderRef.current
        const folders = vfsRef.current.folders
        return landingFolderFor(wanted === '/' || folders.includes(wanted) ? wanted : '/', externalRootsRef.current)
      },
      folderOf: (kind, id) => {
        const entry = vfsRef.current.entries.find(e => e.kind === kind && e.assetId === id)
        return entry ? dirOf(entry.path) : undefined
      },
    })
    return () => registerVfsView(null)
  }, [])

  const value: VfsContextValue = {
    vfs, setVfs, libs, pathIndex, pathIndexRef, folderKindsRef, landingFolderRef, browsedFolderRef, explorerPathRef,
    depsRef, externalRoots, externalRootsRef, ready,
  }
  useLayoutEffect(() => { committed = value })
  useLayoutEffect(() => () => { if (committed?.setVfs === setVfs) committed = null }, [setVfs])

  return <VfsContext.Provider value={value}>{children}</VfsContext.Provider>
}
