import { useCallback, useEffect, useMemo, useRef } from 'react'
import { safeExec, useSyncTreeToStore } from '@cleo/app-kit/assets/fileManagerSync'
import type { IApi } from '@svar-ui/react-filemanager'
import { Logger } from 'cleo'
import { startTask, StepStatus } from '@cleo/app-kit/feedback/progressStore'
import { useCleoEngine } from '../EngineContext'
import { useVfs } from './VfsContext'
import {
  applyCreateFolder, applyDelete, applyMoveOne, applyMoves, buildFileManagerData,
  ancestorsOf, baseOf, dirOf, ensureExt, isUnder, remapSubtree, stemOf, subtreeOf, topMostIds,
  withAncestors, VfsEntry, VfsIndex,
} from '../../utils/vfs'
import {
  deleteAsset, deleteConsequence, duplicateAsset, findAsset, openAsset, regenerateThumbnail, renameAsset,
  thumbnailOf,
} from './assetKinds'
import { inUseDialogOptions, planDelete } from './deleteFlow'
import { assetGraph, assetKey } from 'cleo'
import { confirmDialog } from '@cleo/app-kit/feedback/dialogStore'
import { toast } from '@cleo/app-kit/feedback/toastStore'
import { isCreatorLinked } from '../creator/creatorPins'
import { copyRefusal, createRefusal, deleteRefusal, moveRefusal, renameRefusal } from '../../utils/assetRoots'
import { applyImportRewrites, importRewritesFor } from './assetOps'
import { planDuplicate, withoutSharedSources, type PlannedCopy } from './duplicatePlan'

/**
 * What Poly Haven and Creator allow (utils/assetRoots.ts): their assets move into the application's folders, nothing
 * goes into them, and Creator's stay Creator's. Says why, and returns true, when `reason` refuses the operation.
 */
function refused(reason: string | null): boolean {
  if (!reason) return false
  toast.info(reason, { title: reason.includes('Cleo Creator') ? 'Managed by Cleo Creator' : undefined })
  return true
}
import { modelLodLevelCount } from '../../utils/models'
import {
  collectReferencedMaterialIds, collectReferencedModelIds, collectReferencedTemplateIds, collectStartPointTemplateIds,
  collectReferencedTerrainMaterialIds, collectReferencedTextureIds,
  collectReferencedSoundIds,
  collectReferencedAudioIds, collectReferencedScriptIds,
  collectReferencedAnimationFieldIds,
  collectReferencedTilesetIds,
  collectReferencedAiBrainIds, collectReferencedParticleSystemIds, collectReferencedSpriteEffectIds, collectReferencedSequenceIds, collectReferencedSurfaceIds, collectReferencedFaceIds, collectReferencedMusicIds, collectReferencedDialogueIds, collectReferencedSpriteAnimIds, collectReferencedLandscapeGeometryIds,
  collectReferencedPointCloudIds, collectReferencedSplatIds, collectReferencedVolumeScanIds, collectReferencedVideoIds,
  collectReferencedAnimControllerIds, collectReferencedBoneMaskIds, collectReferencedPoseAssetIds,
} from '../../utils/references'

export const FM_MODE_KEY = 'cleo_assets_view_mode'

// Bridges the SVAR file manager's actions onto the asset libraries.
// The tree is uncontrolled: re-passing `data` calls store.init() and collapses every open folder.
// intercept() runs before the store mutates; on() runs after and is the only place `newId`/`newIds` exist
// (SVAR dedupes colliding names by appending '.new').

export function useFileManagerBridge() {
  const { mainScene, instance, projectSettings } = useCleoEngine()
  const { vfs, setVfs, libs, pathIndexRef, landingFolderRef, browsedFolderRef, explorerPathRef, depsRef, externalRoots, externalRootsRef } = useVfs()

  const apiRef = useRef<IApi | null>(null)
  const vfsRef = useRef<VfsIndex>(vfs)
  vfsRef.current = vfs
  const libsRef = useRef(libs)
  libsRef.current = libs
  const sceneRef = useRef(mainScene)
  sceneRef.current = mainScene
  const engineRef = useRef(instance)
  engineRef.current = instance
  // The application's icon and cover (Options ▸ Project ▸ Published application) name textures that no scene or asset
  // does.
  const identityRef = useRef(projectSettings.identity)
  identityRef.current = projectSettings.identity
  const heldBySettings = (entry: VfsEntry) =>
    entry.kind === 'texture' && !!entry.assetId && (identityRef.current.icon === entry.assetId || identityRef.current.cover === entry.assetId)
  const refreshingRef = useRef(false)
  // A delete confirmation is on screen. The interceptor is synchronous, so it cancels every pass while
  // this is set: without it a second Delete press opens a second dialog over the same ids, and once both
  // are answered the same assets are deleted twice.
  const deleteConfirmRef = useRef(false)

  /**
   * Re-render the thumbnail of every asset shown in `folder` (the breadcrumb refresh button).
   * Sequential: each capture drives the shared renderer, and `depsRef.current` must carry the previous
   * iteration's write before the next one reads it.
   */
  const refreshFolderThumbnails = useCallback(async (folder: string) => {
    const engine = engineRef.current
    if (!engine || !folder || refreshingRef.current) return

    const targets = vfsRef.current.entries.filter(e =>
      dirOf(e.path) === folder && (e.kind === 'material' || e.kind === 'terrainMaterial' || e.kind === 'model'))
    if (!targets.length) return

    refreshingRef.current = true

    const task = startTask({
      title: 'Refreshing thumbnails',
      steps: targets.map(e => ({ name: baseOf(e.path), status: 'pending' as StepStatus })),
      cancellable: true,
    })

    let done = 0
    try {
      for (let i = 0; i < targets.length; i++) {
        const entry = targets[i]
        if (task.cancelled) { task.setStep(i, { status: 'skipped', detail: 'Cancelled' }); continue }

        task.setStep(i, { status: 'running', detail: 'Rendering preview' })
        try {
          if (await regenerateThumbnail(entry.kind, entry.assetId, engine, depsRef.current)) {
            done++
            task.setStep(i, { status: 'done' })
          } else {
            task.setStep(i, { status: 'skipped', detail: 'Nothing to render' })
          }
        } catch (err) {
          Logger.error(`Could not refresh the thumbnail for ${baseOf(entry.path)}: ${err}`, 'Studio')
          task.setStep(i, { status: 'failed', error: String(err) })
        }
      }
      if (done) Logger.info(`Refreshed ${done} thumbnail${done === 1 ? '' : 's'}`, 'Studio')
    } finally {
      task.finish()
      refreshingRef.current = false
    }
  }, [depsRef])

  /**
   * Is this asset still used by anything? Drives the extra delete confirmation.
   *
   * TWO SOURCES, unioned, because neither alone is complete:
   *  - the reference graph knows the whole project, including CLOSED scenes and asset-to-asset links a
   *    scene walk cannot see (a model listing a material, a texture packed from two others);
   *  - the live-scene walk below knows what has been placed but NOT YET SAVED, which the graph cannot —
   *    a scene enters the graph through its save-time `refs` snapshot, so a model dragged in a moment ago
   *    is invisible to it until the scene is saved.
   * Dropping either half would make a delete stop warning about a real use.
   */
  const isReferenced = useCallback((entry: VfsEntry, batch?: ReadonlySet<string>): boolean => {
    for (const edge of assetGraph.incoming(assetKey(entry.kind, entry.assetId))) {
      // A referrer being deleted in the same batch is not a use. See planDelete.
      if (!batch?.has(edge.from)) return true
    }
    const scene = sceneRef.current
    const l = libsRef.current
    switch (entry.kind) {
      case 'material': return collectReferencedMaterialIds(scene, l.models).has(entry.assetId)
      case 'terrainMaterial': return collectReferencedTerrainMaterialIds(scene).has(entry.assetId)
      case 'template': return collectReferencedTemplateIds(scene).has(entry.assetId) || collectStartPointTemplateIds(scene).has(entry.assetId)
      case 'model': return collectReferencedModelIds(scene).has(entry.assetId)
      case 'script': return collectReferencedScriptIds(scene).has(entry.assetId)
      case 'animationField': return collectReferencedAnimationFieldIds(scene).has(entry.assetId)
      case 'tileset': return collectReferencedTilesetIds(scene).has(entry.assetId)
      case 'aiBrain': return collectReferencedAiBrainIds(scene).has(entry.assetId)
      case 'particleSystem': return collectReferencedParticleSystemIds(scene).has(entry.assetId)
      case 'spriteEffect': return collectReferencedSpriteEffectIds(scene).has(entry.assetId)
      case 'sequence': return collectReferencedSequenceIds(scene).has(entry.assetId)
      case 'surface': return collectReferencedSurfaceIds(scene).has(entry.assetId)
      case 'face': return collectReferencedFaceIds(scene).has(entry.assetId)
      case 'music': return collectReferencedMusicIds(scene).has(entry.assetId)
      case 'dialogue': return collectReferencedDialogueIds(scene).has(entry.assetId)
      case 'spriteAnim': return collectReferencedSpriteAnimIds(scene).has(entry.assetId)
      case 'landscapeGeometry': return collectReferencedLandscapeGeometryIds(scene).has(entry.assetId)
      case 'pointCloud': return collectReferencedPointCloudIds(scene).has(entry.assetId)
      case 'splats': return collectReferencedSplatIds(scene).has(entry.assetId)
      case 'volumeScan': return collectReferencedVolumeScanIds(scene).has(entry.assetId)
      // Video and UI Video nodes, and material slots showing it (`video:<id>`).
      case 'video': return collectReferencedVideoIds(scene).has(entry.assetId)
      case 'animController': return collectReferencedAnimControllerIds(scene).has(entry.assetId)
      case 'boneMask': return collectReferencedBoneMaskIds(scene).has(entry.assetId)
      case 'pose': return collectReferencedPoseAssetIds(scene).has(entry.assetId)
      case 'texture':
        return heldBySettings(entry) ||
          collectReferencedTextureIds(scene, l.materials, l.models, l.templates, l.terrainMaterials,
                                           l.tilesets, [engineRef.current?.renderer?.colorGradingLut,
                                            engineRef.current?.renderer?.lensDirtTexture])
          .has(entry.assetId)
      case 'soundSample': return collectReferencedSoundIds(scene).has(entry.assetId)
      // A file is "used" when any sample reads it — the node references the sample, not the file.
      case 'audioSource':
        return collectReferencedAudioIds(l.soundSamples).has(entry.assetId)
      default: return false
    }
  }, [])

  /**
   * " (used by Rock.model, Level1.scene)" — who actually points at this asset, for the delete dialog.
   *
   * The reference graph is what makes this sayable at all: the flat `collectReferenced*Ids` sets could
   * only ever answer "something does", which tells the user nothing about what they are about to break.
   * Capped, because a widely-shared texture has dozens of referrers and the dialog lists every deleted
   * asset already.
   */
  const referrerSuffix = useCallback((entry: VfsEntry, batch?: ReadonlySet<string>): string => {
    const names: string[] = []
    if (heldBySettings(entry)) names.push(identityRef.current.icon === entry.assetId ? 'the application icon' : 'the project cover')
    for (const edge of assetGraph.incoming(assetKey(entry.kind, entry.assetId))) {
      if (batch?.has(edge.from)) continue // going away with it; not something the user is breaking
      const from = assetGraph.refOf(edge.from)
      if (!from) continue
      const asset = findAsset(from.kind as any, from.id, depsRef.current) as { name?: string } | undefined
      const name = asset?.name
      if (name && !names.includes(name)) names.push(name)
    }
    if (!names.length) return ''
    const shown = names.slice(0, 3).join(', ')
    const rest = names.length - 3
    return rest > 0 ? ` (used by ${shown} and ${rest} more)` : ` (used by ${shown})`
  }, [depsRef])

  /**
   * Phase two of a delete the user had to confirm: do what the interceptor would have done, then
   * re-issue the store action.
   *
   * `ids` is already top-most (topMostIds is idempotent, so pass one's output is a fixed point), but the
   * getFile re-check is NOT optional — the re-issued exec carries `skipProvider`, which returns on the
   * interceptor's first line, so none of its filtering runs again and DataTree.remove would dereference
   * a since-vanished id blind.
   */
  const commitDelete = useCallback((api: IApi, ids: string[]) => {
    const live = ids.filter(id => !!api.getFile(id))
    if (!live.length) return

    // Recomputed rather than carried across the await: anything that landed under these paths while the
    // dialog was up must go with them, or applyDelete drops the index entry and orphans its asset.
    const { entries } = subtreeOf(vfsRef.current, live)

    // Same order as the interceptor's clean path. If safeExec swallows a throw the vfs is already
    // authoritative and useSyncVfsToStore's stale sweep prunes the tree on its next run; the reverse
    // order would prune the tree and leave the libraries intact.
    for (const e of entries) deleteAsset(e.kind, e.assetId, depsRef.current)
    setVfs(v => applyDelete(v, live))
    safeExec(api, 'delete-files', { ids: live, skipProvider: true })
  }, [setVfs, depsRef])

  /**
   * An independent asset behind each planned copy (duplicateAsset: a new id, the same references), indexed at the
   * copy's path. A scene copies asynchronously (duplicateScene), so its entry is placed rather than written: the
   * reconcile that indexes it puts it in that folder under the scene's own unique name.
   */
  const mintCopies = useCallback((copies: readonly PlannedCopy[]): VfsEntry[] => {
    const made: VfsEntry[] = []
    for (const { source, path } of copies) {
      if (source.kind === 'scene') {
        void depsRef.current.duplicateScene(source.assetId, { folder: dirOf(path) })
          .catch(e => Logger.error(`Could not duplicate the scene: ${e}`, 'Studio'))
        continue
      }
      const id = duplicateAsset(source.kind, source.assetId, stemOf(path), depsRef.current)
      if (id) made.push({ ...source, assetId: id, path, created: Date.now() })
    }
    return made
  }, [depsRef])

  /**
   * Duplicate (the menu item, Ctrl+D): a copy of each of `paths` beside it, "Rock (2)", folders whole
   * (duplicatePlan.ts). Returns the copies' paths, for the caller to select.
   */
  const duplicatePaths = useCallback((paths: readonly string[]): string[] => {
    const landing = browsedFolderRef.current?.() ?? landingFolderRef.current ?? '/'
    const plan = planDuplicate(vfsRef.current, paths, { roots: externalRootsRef.current, landing })
    if (!plan.copies.length && !plan.folders.length) return []
    const made = mintCopies(plan.copies)
    setVfs(v => ({
      ...v,
      // Closed under its ancestors, or the next store sync makes a file under a folder that is not there.
      folders: withAncestors([...v.folders, ...plan.folders, ...made.flatMap(e => ancestorsOf(e.path))]),
      entries: [...v.entries, ...made],
    }))
    const top = plan.folders.filter(f => !plan.folders.some(o => o !== f && isUnder(f, o)))
    return [...top, ...made.filter(e => !top.some(f => isUnder(e.path, f))).map(e => e.path)]
  }, [mintCopies, setVfs, externalRootsRef, browsedFolderRef, landingFolderRef])
  const duplicateRef = useRef(duplicatePaths)
  duplicateRef.current = duplicatePaths

  // While mounted, new assets land in the folder of the panel the user is looking at, read live (see
  // VfsContext.browsedFolderRef). Unmounted, they land where the explorer will reopen (explorerPathRef).
  useEffect(() => () => {
    const browsed = browsedFolderRef.current?.() ?? null
    browsedFolderRef.current = null
    if (browsed) explorerPathRef.current = browsed
    landingFolderRef.current = explorerPathRef.current
  }, [browsedFolderRef, landingFolderRef, explorerPathRef])

  const init = useCallback((api: IApi) => {
    apiRef.current = api
    /** An asset at or under `path` that the Creator sync keeps in step (it can sit outside /Creator once moved). */
    const holdsCreatorLinked = (path: string) =>
      vfsRef.current.entries.some(e => isUnder(e.path, path) && isCreatorLinked(e.kind, e.assetId))
    browsedFolderRef.current = () => {
      try {
        const state: any = (api as any).getState?.()
        const path = state?.panels?.[state?.activePanel ?? 0]?.path
        return typeof path === 'string' && path ? path : null
      } catch { return null }
    }

    // --- create ------------------------------------------------------------------------------------
    // SVAR reports each dropped OS file as a create-file carrying a File; those are rejected because
    // AssetsExplorer's own capture-phase drop handler ingests files (SVAR's directory walker flattens
    // folders and breaks multi-file model bundles). Folders are all that is left.
    api.intercept('create-file', (cfg: any) => {
      if (cfg.skipProvider) return true
      if (cfg.file?.file instanceof File) return false
      if (refused(createRefusal(cfg.parent ?? '/', externalRootsRef.current))) return false
      if (cfg.file?.type !== 'folder') return false
      return true
    })

    api.on('create-file', (cfg: any) => {
      if (!cfg.newId) return
      if (cfg.file?.type === 'folder') {
        // The sidebar does not re-read a parent's children when a folder is added inside it; re-opening
        // the parent forces the redraw.
        api.exec('open-tree-folder', { id: dirOf(cfg.newId), mode: true })
      }
      if (cfg.skipProvider) return
      setVfs(v => applyCreateFolder(v, cfg.newId))
    })

    // --- rename ------------------------------------------------------------------------------------
    // Pin the extension before the store sees it: it encodes the asset's kind.
    api.intercept('rename-file', (cfg: any) => {
      if (cfg.skipProvider) return true
      const entry = pathIndexRef.current.get(cfg.id)
      if (refused(renameRefusal(cfg.id, externalRootsRef.current, !!entry && isCreatorLinked(entry.kind, entry.assetId)))) return false
      const name = (cfg.name ?? '').trim().replace(/\//g, '-')
      if (!name) return false
      cfg.name = entry ? ensureExt(name, entry.kind, entry.path) : name
      return true
    })

    api.on('rename-file', (cfg: any) => {
      if (cfg.skipProvider) return
      const oldPath: string = cfg.id
      const newPath: string | undefined = cfg.newId
      if (!newPath || newPath === oldPath) return

      const entry = pathIndexRef.current.get(oldPath)
      // Scripts importing a renamed script (or anything in a renamed folder) follow it to its new path.
      const rewrites = importRewritesFor(vfsRef.current, [[oldPath, newPath]], depsRef.current)
      if (entry) {
        setVfs(v => applyMoveOne(v, oldPath, newPath))
        const ownRewrite = entry.kind === 'script' && rewrites.has(entry.assetId)
        if (!ownRewrite) renameAsset(entry.kind, entry.assetId, stemOf(newPath), depsRef.current)
        applyImportRewrites(rewrites, depsRef.current, ownRewrite ? new Map([[entry.assetId, stemOf(newPath)]]) : undefined)
      } else {
        setVfs(v => remapSubtree(v, oldPath, newPath)) // a folder: its whole subtree moves with it
        applyImportRewrites(rewrites, depsRef.current)
      }
    })

    // --- delete ------------------------------------------------------------------------------------
    // SVAR shows its own confirmation; returning false here cancels before the tree mutates.
    api.intercept('delete-files', (cfg: any) => {
      if (cfg.skipProvider) return true
      if (deleteConfirmRef.current) return false
      if (refused(deleteRefusal(cfg.ids ?? [], externalRootsRef.current, holdsCreatorLinked))) return false

      // DataTree.remove purges a folder's subtree from the id pool then dereferences `_pool.get(nextId)`
      // blind: pass top-most, still-resolvable ids only or the batch throws and half-applies.
      const { ids, entries, inUse } = planDelete(
        vfsRef.current, cfg.ids, id => !!api.getFile(id), isReferenced)
      if (!ids.length) return false
      cfg.ids = ids

      // A model with LOD levels is ALWAYS confirmed, referenced or not: its levels are deleted with it.
      const lodsOf = (e: VfsEntry) => e.kind === 'model' ? modelLodLevelCount(e.assetId, libsRef.current.models) : 0
      const cascades = entries.filter(e => lodsOf(e) > 0 && !inUse.includes(e))
      const flagged = [...inUse, ...cascades]
      if (flagged.length) {
        // This interceptor is synchronous and the dialog is not, so THIS pass is cancelled outright and
        // the delete is re-issued from commitDelete once the user answers — with skipProvider, so we do
        // not come back through here and ask a second time.
        deleteConfirmRef.current = true
        const batch = new Set(entries.map(e => `${e.kind}:${e.assetId}`))
        const levels = (e: VfsEntry) => {
          const n = lodsOf(e)
          return n ? `; its ${n} LOD level${n === 1 ? ' is' : 's are'} deleted with it` : ''
        }
        void confirmDialog(inUseDialogOptions(flagged,
          e => `${baseOf(e.path)} — ${deleteConsequence(e.kind)}${levels(e)}${referrerSuffix(e, batch)}`,
          inUse.length === 0))
          .then(ok => { if (ok) commitDelete(api, ids) })
          .finally(() => { deleteConfirmRef.current = false })
        return false
      }

      for (const e of entries) deleteAsset(e.kind, e.assetId, depsRef.current)
      setVfs(v => applyDelete(v, ids))
      return true
    })

    // --- move (cut/paste, and our own drag-to-folder) ------------------------------------------------
    // Out of Poly Haven or Creator into the application's folders is fine (a Creator asset stays linked and stays where
    // it is put, utils/vfs.ts reconcileVfs); into either, never.
    api.intercept('move-files', (cfg: any) => {
      if (cfg.skipProvider) return true
      const roots = externalRootsRef.current
      return !refused((cfg.ids ?? []).map((id: string) => moveRefusal(id, cfg.target ?? '/', roots)).find(Boolean) ?? null)
    })
    api.on('move-files', (cfg: any) => {
      if (cfg.skipProvider || !cfg.newIds) return
      const pairs: [string, string][] = cfg.ids.map((id: string, i: number) => [id, cfg.newIds[i]])

      // A name collision makes SVAR rename the file ('Rock.mat' -> 'Rock.new.mat'), so the record's name
      // must follow the path it actually landed on.
      const renames: [VfsEntry, string][] = []
      for (const [from, to] of pairs) {
        const entry = pathIndexRef.current.get(from)
        if (entry && stemOf(from) !== stemOf(to)) renames.push([entry, stemOf(to)])
      }

      // Scripts importing a moved script follow it; a script that is both moved and renamed takes both at once.
      const rewrites = importRewritesFor(vfsRef.current, pairs, depsRef.current)
      const scriptRenames = new Map<string, string>()
      setVfs(v => applyMoves(v, pairs))
      for (const [entry, stem] of renames) {
        if (entry.kind === 'script' && rewrites.has(entry.assetId)) scriptRenames.set(entry.assetId, stem)
        else renameAsset(entry.kind, entry.assetId, stem, depsRef.current)
      }
      applyImportRewrites(rewrites, depsRef.current, scriptRenames)
    })

    // --- copy (duplicate) ---------------------------------------------------------------------------
    // Copying out of Poly Haven or Creator makes the application an independent copy; nothing is copied into them.
    api.intercept('copy-files', (cfg: any) => {
      if (cfg.skipProvider) return true
      return !refused(copyRefusal(cfg.target ?? '/', externalRootsRef.current))
    })
    // The store has already cloned the tree nodes; we mint a real, independent asset behind each new file.
    api.on('copy-files', (cfg: any) => {
      if (cfg.skipProvider || !cfg.newIds) return
      const current = vfsRef.current
      const folderSet = new Set(current.folders)

      const newFolders: string[] = []
      const newEntries: VfsEntry[] = []

      cfg.ids.forEach((from: string, i: number) => {
        const to: string = cfg.newIds[i]
        if (!to) return

        if (folderSet.has(from)) {
          const { entries, folders } = subtreeOf(current, [from])
          newFolders.push(...folders.map(f => to + f.slice(from.length)))
          for (const e of entries) newEntries.push({ ...e, path: to + e.path.slice(from.length) })
        } else {
          const e = pathIndexRef.current.get(from)
          if (e) newEntries.push({ ...e, path: to })
        }
      })

      // `newEntries` already carry the paths SVAR gave the copies; a scene's copy is indexed by the reconcile, and an
      // image copied with its texture is left out (withoutSharedSources). Their stray tree nodes go at the next store sync.
      const cloned = mintCopies(withoutSharedSources(newEntries.map(e => ({ source: e, path: e.path }))))

      setVfs(v => ({
        ...v,
        // The folder set must stay closed under its ancestors, or the next store sync creates a file
        // under a folder that is not there.
        folders: withAncestors([...v.folders, ...newFolders, ...cloned.flatMap(e => ancestorsOf(e.path))]),
        entries: [...v.entries, ...cloned],
      }))
    })

    // --- duplicate (Ctrl+D) -------------------------------------------------------------------------
    // SVAR fires its Ctrl+D hotkey as a download of the selection, and only while a menu option carries that
    // hotkey: Studio's Duplicate does (AssetsExplorer menuOptions) and SVAR's Download is left out, so the
    // download is Duplicate on whatever is selected.
    api.intercept('download-file', () => {
      const state: any = (api as any).getState?.()
      const selected: string[] = state?.panels?.[state?.activePanel ?? 0]?.selected ?? []
      if (selected.length) selectSoon(api, duplicateRef.current(selected))
      return false
    })

    // --- open (double click) ------------------------------------------------------------------------
    api.on('open-file', (cfg: any) => {
      const entry = pathIndexRef.current.get(cfg.id)
      if (!entry) return
      // Models and textures have no editor of their own — show the preview pane instead.
      if (!openAsset(entry.kind, entry.assetId, depsRef.current)) api.exec('show-preview', { mode: true })
    })

    // --- refresh ------------------------------------------------------------------------------------
    // The breadcrumb refresh icon is the only thing that execs 'request-data' (lazy loading is unused
    // here), so it is repurposed to re-capture the viewed folder's thumbnails.
    api.on('request-data', (cfg: any) => { void refreshFolderThumbnails(cfg?.id) })

    // --- ambient state ------------------------------------------------------------------------------
    // Assets created outside the explorer (a mesh import, "New Material") land in the folder being browsed.
    api.on('set-path', (cfg: any) => { if (cfg.id) landingFolderRef.current = cfg.id })
    api.on('set-mode', (cfg: any) => {
      try { if (cfg.mode) localStorage.setItem(FM_MODE_KEY, cfg.mode) } catch { /* ignore */ }
    })
  }, [isReferenced, setVfs, pathIndexRef, depsRef, landingFolderRef, browsedFolderRef, refreshFolderThumbnails, commitDelete, externalRootsRef])

  useSyncVfsToStore(apiRef, vfs, libs, pathIndexRef, depsRef, externalRoots)

  /** Duplicate `paths` (the explorer's menu item) and select the copies once they are in the view. */
  const duplicate = useCallback((paths: readonly string[]) => {
    const api = apiRef.current
    const made = duplicatePaths(paths)
    if (api) selectSoon(api, made)
  }, [duplicatePaths])

  return { init, apiRef, duplicate }
}

/**
 * Select `paths` in the view once the store sync has added them (it runs in an effect after the index changes, so
 * a frame or two later). A copy that is not there yet, a scene still being copied, is left alone.
 */
function selectSoon(api: IApi, paths: readonly string[]) {
  if (!paths.length) return
  requestAnimationFrame(() => requestAnimationFrame(() => {
    // Only what the panel shows: a copy that landed elsewhere (out of Poly Haven, into the application) stays
    // unselected.
    const state: any = (api as any).getState?.()
    const shown = state?.panels?.[state?.activePanel ?? 0]?.path
    const present = paths.filter(p => dirOf(p) === shown && !!api.getFile(p))
    present.forEach((id, i) => safeExec(api, 'select-file', { id, toggle: i > 0 }))
  }))
}

/** Cheap fingerprint of an asset's thumbnail — enough to notice it was re-rendered without holding a
 *  second copy of every base64 image. */
function thumbFingerprint(entry: VfsEntry, deps: ReturnType<typeof useVfs>['depsRef']['current']): string {
  const thumb = thumbnailOf(entry.kind, entry.assetId, deps)
  if (!thumb) return ''
  return `${thumb.length}:${thumb.slice(-24)}`
}

/**
 * Push changes the explorer didn't make into SVAR's tree (the shared diff: app-kit fileManagerSync), with
 * each asset's thumbnail fingerprinted so a re-rendered one is picked up.
 */
function useSyncVfsToStore(
  apiRef: React.MutableRefObject<IApi | null>,
  vfs: VfsIndex,
  libs: ReturnType<typeof useVfs>['libs'],
  pathIndexRef: ReturnType<typeof useVfs>['pathIndexRef'],
  depsRef: ReturnType<typeof useVfs>['depsRef'],
  roots: readonly string[],
) {
  const want = useMemo(() => buildFileManagerData(vfs, libs), [vfs, libs])
  useSyncTreeToStore(apiRef, want, id => {
    const entry = pathIndexRef.current.get(id)
    return entry ? thumbFingerprint(entry, depsRef.current) : undefined
  }, roots)
}
