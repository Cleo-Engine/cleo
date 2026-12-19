import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { CleoEngine, assetGraph, assetKey } from 'cleo'
import type { AssetEdge, AssetRef } from 'cleo'
import { useCleoEngine, SCENE_TAB_ID } from '../EngineContext'
import { useAssetLibrary } from '../AssetLibraryContext'
import { edgesOfAsset, edgesOfScene } from '../../utils/assetEdges'
import { buildSceneRefs } from '../../utils/references'
import { structurallyChanged } from '../../utils/assetHash'
import type { AssetKind } from '../../utils/vfs'

// Keeps the engine's `assetGraph` in step with the asset libraries: what references what, and what dangles. A change
// to an asset is applied everywhere it is used by the save that made it (a template's copies and its open variant
// tabs follow in EngineContext.commitTemplate, a model's copies in syncModelInstances), so nothing here asks.
//
// WHY THE DIFF IS BY OBJECT IDENTITY. Every library update action is immutable — `updateMaterial(id,
// { ...a, name })` — so a new object identity IS the change signal, exactly, for free. That is what makes
// dirty-marking automatic: not one `touch()` hand-placed in each of the thirteen setters (which the next
// setter would forget), but one diff that cannot be bypassed.
//
// LOAD-BEARING: the update actions must keep producing a NEW object. They all do today. An in-place
// mutation would make this diff blind and the graph would silently stop propagating.

export type AssetGraphContextValue = {
  /** Bumped whenever the graph's shape changes, so views can re-derive without diffing it themselves. */
  version: number
  /** References pointing at an asset that does not exist. Recomputed when `version` moves. */
  dangling: AssetEdge[]
}

const AssetGraphContext = createContext<AssetGraphContextValue | null>(null)

export function useAssetGraph(): AssetGraphContextValue {
  const ctx = useContext(AssetGraphContext)
  if (!ctx) throw new Error('useAssetGraph must be used within an AssetGraphProvider')
  return ctx
}

export function AssetGraphProvider({ children }: { children: React.ReactNode }) {
  const { sceneList, openSceneId, editorScene, eventEmitter, instance: engine } = useCleoEngine()
  const {
    assetsLoaded,
    materials, terrainMaterials, templates, models, scriptAssets, animationFields, animations,
    tilesets, aiBrains, images, textures, audioSources, soundSamples, rigs,
    animControllers, boneMasks, poseAssets, particleSystems, spriteEffects, motionDatabases, sequences, surfaces, faces, musicAssets, dialogueAssets, spriteAnimAssets, landscapeGeometries,
    pointClouds, splatAssets, volumeScanAssets, videoAssets,
  } = useAssetLibrary()

  const [version, setVersion] = useState(0)

  // Read through a ref: the SCENE_CHANGED listener registers once per open scene and must not capture
  // the libraries as they were on that render.
  const libsRef = useRef({ soundSamples, models, rigs })
  libsRef.current = { soundSamples, models, rigs }

  /** The asset object last indexed, per key. The other half of the identity diff. */
  const indexed = useRef(new Map<string, any>())


  // --- build and diff ---------------------------------------------------------------------------------
  useEffect(() => {
    // Before the IndexedDB reads settle every library is [], and indexing that would report the whole
    // project as deleted on the next pass.
    if (!assetsLoaded) return

    const seen = new Set<string>()
    const touched: AssetRef[] = []
    let changed = false

    const visit = (kind: AssetKind, asset: { id: string }) => {
      if (!asset?.id) return
      const key = assetKey(kind, asset.id)
      seen.add(key)

      const previous = indexed.current.get(key)
      if (previous === asset) return
      indexed.current.set(key, asset)
      assetGraph.setEdges({ kind, id: asset.id }, edgesOfAsset(kind, asset))
      changed = true

      // First sight is an INDEX, not a change. Everything is new at boot, and an asset just imported has
      // no dependents to notify — cascading either would mark every open tab stale for nothing.
      if (previous === undefined) return
      // The thumbnail write-back that follows every material and model save rewrites the record without
      // changing anything referenced. Without this gate each save cascades twice, and the second pass
      // re-raises the banner moments after it was dismissed.
      if (structurallyChanged(previous, asset)) touched.push({ kind, id: asset.id })
    }

    for (const m of materials) visit('material', m)
    for (const m of terrainMaterials) visit('terrainMaterial', m)
    for (const t of templates) visit('template', t)
    for (const m of models) visit('model', m)
    for (const s of scriptAssets) visit('script', s)
    for (const f of animationFields) visit('animationField', f)
    for (const a of animations) visit('animation', a)
    for (const r of rigs) visit('rig', r)
    for (const t of tilesets) visit('tileset', t)
    for (const b of aiBrains) visit('aiBrain', b)
    for (const p of particleSystems) visit('particleSystem', p)
    for (const e of spriteEffects) visit('spriteEffect', e)
    for (const d of motionDatabases) visit('motionDatabase', d)
    for (const q of sequences) visit('sequence', q)
    for (const s of surfaces) visit('surface', s)
    for (const f of faces) visit('face', f)
    for (const m of musicAssets) visit('music', m)
    for (const d of dialogueAssets) visit('dialogue', d)
    for (const a of spriteAnimAssets) visit('spriteAnim', a)
    for (const g of landscapeGeometries) visit('landscapeGeometry', g)
    for (const p of pointClouds) visit('pointCloud', p)
    for (const s of splatAssets) visit('splats', s)
    for (const v of volumeScanAssets) visit('volumeScan', v)
    for (const v of videoAssets) visit('video', v)
    for (const c of animControllers) visit('animController', c)
    for (const m of boneMasks) visit('boneMask', m)
    for (const p of poseAssets) visit('pose', p)
    for (const i of images) visit('image', i)
    for (const t of textures) visit('texture', t)
    for (const a of audioSources) visit('audioSource', a)
    for (const s of soundSamples) visit('soundSample', s)
    // Closed scenes read their save-time `refs` snapshot — see edgesOfScene. No stored blob is ever walked.
    // The OPEN scene is skipped: its edges are re-derived live below, from the scene itself, so it is
    // correct without a save. Letting this pass run for it too would overwrite that with the stored list.
    for (const s of sceneList) {
      if (s.id === openSceneId) continue
      visit('scene', s)
    }

    for (const key of [...indexed.current.keys()]) {
      if (seen.has(key)) continue
      const ref = assetGraph.refOf(key)
      indexed.current.delete(key)
      if (!ref) continue
      // The node goes; its INCOMING edges stay, so whatever still points at it reports as dangling rather
      // than quietly losing the reference.
      assetGraph.removeNode(ref)
      touched.push(ref)
      changed = true
    }

    for (const ref of touched) assetGraph.touch(ref)
    if (changed) setVersion(v => v + 1)
  }, [
    assetsLoaded, materials, terrainMaterials, templates, models, scriptAssets, animationFields,
    animations, rigs, tilesets, aiBrains, particleSystems, spriteEffects, motionDatabases, sequences, surfaces, faces, musicAssets, dialogueAssets, spriteAnimAssets, landscapeGeometries, animControllers, boneMasks, poseAssets, images, textures,
    audioSources, soundSamples, pointClouds, splatAssets, volumeScanAssets, videoAssets, sceneList, openSceneId,
  ])

  // --- the open scene, live ---------------------------------------------------------------------------
  // A scene enters the graph through the `refs` snapshot written when it was SAVED, which means the scene
  // being edited right now would show a stale — and, for anything saved by an older build, a wrong —
  // reference list until the user saved it. Re-derive it from the live scene instead.
  useEffect(() => {
    if (!assetsLoaded || !openSceneId) return

    const rederive = () => {
      const scene = editorScene
      if (!scene) return
      assetGraph.setEdges(
        { kind: 'scene', id: openSceneId },
        edgesOfScene(buildSceneRefs(scene, engine?.renderer?.getRenderSettings?.(), libsRef.current.soundSamples, libsRef.current.models, libsRef.current.rigs) as any),
      )
      setVersion(v => v + 1)
    }

    rederive()
    // Trailing-edge debounce, and it is mandatory rather than tidiness: SCENE_CHANGED has ~80 emit sites
    // and fires on every frame of a gizmo drag. 300 ms is the cadence VfsContext already uses for the same
    // kind of work on the same event.
    let timer = 0
    const onChange = () => {
      // A running application's scene churn is not an asset reference change: what references what is read
      // from the AUTHORING scene, which play does not touch (it runs a copy).
      if (!CleoEngine.authoringMode) return
      window.clearTimeout(timer)
      timer = window.setTimeout(rederive, 300)
    }
    eventEmitter.on('SCENE_CHANGED', onChange)
    return () => {
      window.clearTimeout(timer)
      eventEmitter.off('SCENE_CHANGED', onChange)
    }
    // Deliberately NOT `touch()`ing the scene: that would cascade staleness to the scene tab on every
    // edit, and the scene is the thing being edited.
  }, [assetsLoaded, openSceneId, editorScene, eventEmitter, engine])

  const dangling = useMemo(() => assetGraph.dangling(), [version])

  const value = useMemo<AssetGraphContextValue>(
    () => ({ version, dangling }),
    [version, dangling],
  )

  return <AssetGraphContext.Provider value={value}>{children}</AssetGraphContext.Provider>
}

export { SCENE_TAB_ID }
