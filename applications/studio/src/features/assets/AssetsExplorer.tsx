import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Logger } from 'cleo'
import { confirmDialog } from '@cleo/app-kit/feedback/dialogStore'
import { getMenuOptions } from '@svar-ui/react-filemanager'
import type { IFileMenuOption, IParsedEntity, TContextMenuType } from '@svar-ui/react-filemanager'
import { AssetExplorer } from '@cleo/app-kit/assets/AssetExplorer'
import { installBadgeStyles } from './badgeStyles'

import { useCleoEngine } from '../EngineContext'
import { useProjectFeatures, featureOfNewAsset } from '../projectFeatures/featureUi'
import { useVfs } from './VfsContext'
import { useFileManagerBridge, FM_MODE_KEY } from './useFileManagerBridge'
import { useDragOutPatch, folderDropTarget, DROP_TARGET_CLASS } from './useDragOutPatch'
import { SOURCE_ASSET_MIME, decodeSourceDrag } from '../assetSources/dragPayload'
import { useSourceIngest } from '../assetSources/useSourceIngest'
import { useMissingSourceTextures, useSourceRepair } from '../assetSources/useSourceRepair'
import { missingFor, type MissingSourceGroup } from '../assetSources/repair'
import { externalRootOf } from '../../utils/assetRoots'
import { serializeAll } from '@cleo/app-kit/assets/fileManagerRoots'
import { runUpload } from './uploadRouter'
import { useImageImport } from '../sprites/useImageImport'
import { useAudioImport } from '../sound/useAudioImport'
import { badgeStyles, folderIconFor, iconFor, iconForPath, thumbnailOf } from './assetKinds'
import MissingAssetsPopover from './MissingAssetsPopover'
import ProbeBakePopover from './ProbeBakePopover'
import { useProbeBakeConsole, useProbeBakeStatus } from '../../utils/probeBake'
import AssetGraphModal from './AssetGraphModal'
import { useAssetGraph } from './AssetGraphContext'
import { ancestorsOf, buildFileManagerData, dirOf, extOf, indexByAsset, kindOfExt, findMissingFromExplorer, findOrphanEntries, type AssetKind } from '../../utils/vfs'
import { readDroppedEntries } from '../../utils/importGrouping'
import { buildTemplateFromNode } from '../../utils/templates'
import { isMaterialInstance } from '../../utils/materialInstances'
import { buildControllerAsset } from '../../utils/animationControllers'
import { hoveredScriptStore } from '../sceneInspector/hoveredScriptStore'
import { Button, cn, hintClass } from '@cleo/app-kit/ui'
import { AddMenu, ImportButton, TOOLBAR_ICON, type AddMenuItem } from '@cleo/app-kit/assets/AssetToolbar'
import CreatorButton from './CreatorButton'
import { useCreatorProjectLink } from '../creator/useCreatorLink'
import { CREATOR_ROOT } from '../creator/creatorPins'
import { PLACE_INSTANCED_MODEL } from '../instancedModels/placeInstanced'
import { exportModelAsGlb } from '../export/exportActions'
import { useIfcImport } from '../elements/useIfcImport'
import { useScanImport } from '../scans/useScanImport'
import { exportScanFile } from '../remoteContent/exportScan'
import { useVolumeImport } from '../volumeScans/useVolumeImport'
import { addLabelsToVolumeScan, pickLabelFiles } from '../volumeScans/addVolumeLabels'
import { useProjectName } from '../projects/useProjectName'
import { useVideoImport } from '../video/videoImport'
import VideoDetailsModal from '../video/VideoDetailsModal'

/** What the toolbar's Import button takes: models, textures, sounds, and videos with their captions. */
const IMPORT_ACCEPT = '.obj,.mtl,.gltf,.glb,.fbx,.bin,.bvh,.ifc,.ifczip,.ply,.las,.laz,.splat,.spz,.nii,.gz,.nrrd,.nhdr,.raw,.dcm,.png,.jpg,.jpeg,.bmp,.tga,.tiff,.webp,.wav,.mp3,.ogg,.m4a,.flac,.aac,.opus,.mp4,.m4v,.mov,.webm,.mkv,.vtt,.srt'

// The bottom bar's single "Assets" tab: one file-manager view over all five asset libraries, with real
// folders. Folder layout lives in VfsContext, SVAR's store owns what is on screen, useFileManagerBridge
// stitches them together. The view itself (SVAR in the Cleo skin, search, details, view modes) is the
// app-kit's AssetExplorer, shared with Cleo Creator; creation, import and the audits are Studio's own
// toolbar items. Creation and import stay in our toolbar: SVAR's performAction is a closed switch.

// The per-kind card badges. Generated from the icon and extension tables rather than written into
// filemanager.css, so they cannot drift from the icons they mirror — see `badgeStyles`.
installBadgeStyles()

/** The count in the corner of a toolbar audit button: what it found that needs a look. */
function CountBadge({ count }: { count: number }) {
  return (
    <span className='absolute -top-[2px] -right-[2px] min-w-[12px] h-[12px] px-[3px] inline-flex items-center justify-center rounded-full bg-warning text-ui-2xs font-bold leading-none text-bg pointer-events-none'>
      {count > 99 ? '99+' : count}
    </span>
  )
}

/**
 * `active` is false while the Logger tab is selected: both bottom panels are `renderer: 'always'`, so this
 * stays mounted either way. It only matters for the reference graph, which draws OUTSIDE the panel.
 */
export default function AssetsExplorer({ active = true }: { active?: boolean }) {
  const { ready } = useVfs()
  if (!ready) {
    return (
      <div className='w-full h-full flex items-center justify-center text-ui text-muted'>
        Loading assets…
      </div>
    )
  }
  // Mounted only once the index and every library have loaded, so its `data` is complete and stays frozen.
  return <AssetsExplorerHost active={active} />
}

function AssetsExplorerHost({ active }: { active: boolean }) {
  const {
    enterMaterialEditor, enterFoliageMaterialEditor, enterTerrainMaterialEditor, enterTemplateEditor, enterScriptEditor, createScriptModule, enterTilesetEditor, importAnimationFiles,
    enterAiBrainEditor, enterParticleSystemEditor, enterSpriteEffectEditor, enterSequenceEditor, enterSurfaceEditor, enterFaceEditor, enterMusicEditor, enterDialogueEditor, enterSpriteAnimEditor, addAnimController,
    importModelFiles, addTemplate, createScene, editorScene, scripts, eventEmitter, scriptAssets,
    createMaterialInstance, viewDimension, assetLibs, createRenderTexture, enterTextureEditor,
  } = useCleoEngine()
  // In the 2D view an image is asked about (texture, sprite or sheet) on its way in, as a model is.
  const importImages = useImageImport()
  const importAudio = useAudioImport()
  const importIfc = useIfcImport()
  const importScans = useScanImport()
  const importVolumes = useVolumeImport()
  const importVideos = useVideoImport()
  const { vfs, libs, pathIndexRef, folderKindsRef, landingFolderRef, explorerPathRef, depsRef, externalRoots, externalRootsRef } = useVfs()
  const features = useProjectFeatures()
  // The tree's root reads "<project> Files" rather than SVAR's "My files".
  const projectName = useProjectName()
  // Whether this project receives Cleo Creator's assets: switched from the Creator root's menu too.
  const creatorLink = useCreatorProjectLink()
  const creatorLinkRef = useRef(creatorLink)
  creatorLinkRef.current = creatorLink

  const wrapperRef = useRef<HTMLDivElement>(null)
  const vfsRef = useRef(vfs)
  vfsRef.current = vfs

  const { init, apiRef, duplicate } = useFileManagerBridge()
  useDragOutPatch(wrapperRef, vfsRef, pathIndexRef, apiRef, externalRootsRef)
  // An asset-source card dropped here is downloaded and imported into the folder it is dropped on.
  const ensureSourceAsset = useSourceIngest()

  // "Reveal in Asset Explorer" (the document tabs' right-click menu, TabBar.tsx): bring this panel to the front,
  // open the asset's folder in the tree and in the view, select its card and scroll it into sight.
  useEffect(() => {
    const onReveal = (ref: { kind: AssetKind; assetId: string } | undefined) => {
      const api = apiRef.current
      const entry = ref ? indexByAsset(vfsRef.current).get(`${ref.kind}:${ref.assetId}`) : undefined
      if (!api || !entry) { Logger.warn('That asset is not in the asset explorer.', 'Studio'); return }
      eventEmitter.emit('FOCUS_BOTTOM_TAB', 'Assets')
      for (const folder of ancestorsOf(entry.path)) api.exec('open-tree-folder', { id: folder, mode: true })
      api.exec('set-path', { id: dirOf(entry.path), selected: [entry.path] })
      // lib-dom prefixes every id with ':' (see useDragOutPatch). Two frames: the panel and the folder render first.
      const id = CSS.escape(':' + entry.path)
      requestAnimationFrame(() => requestAnimationFrame(() =>
        wrapperRef.current?.querySelector(`[data-id="${id}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })))
    }
    eventEmitter.on('REVEAL_ASSET', onReveal)
    return () => { eventEmitter.off('REVEAL_ASSET', onReveal) }
  }, [eventEmitter, apiRef])

  const [importing, setImporting] = useState(false)
  const importingRef = useRef(false)

  // The reference graph. Its badge counts BROKEN references — an edge whose target no longer exists —
  // which is the opposite audit to the missing-assets button beside it: that one finds assets the explorer
  // is not showing, this one finds assets something still points at and that are not there.
  const [graphOpen, setGraphOpen] = useState(false)
  const { dangling } = useAssetGraph()

  // Selecting the Logger tab does not unmount this panel, so a full-screen overlay it owns would go on
  // covering Studio. Closed rather than hidden: the graph is a full-screen investigative view, and
  // having one reappear over everything on the way BACK to this tab is worse than reopening it.
  useEffect(() => { if (!active) setGraphOpen(false) }, [active])

  // Light probes out of date with the lights they baked (utils/probeBake.ts): a badge, and a list to relight.
  const probeBake = useProbeBakeStatus(editorScene)
  useProbeBakeConsole(probeBake)
  const [probeBakeOpen, setProbeBakeOpen] = useState(false)
  const probeBakeRef = useRef<HTMLDivElement>(null)

  // Audit: assets a library holds but the explorer is not showing. Checked against BOTH the index and the
  // file manager's live store — the two can disagree, and which one dropped the asset is the useful part.
  const [missingOpen, setMissingOpen] = useState(false)
  const missingMenuRef = useRef<HTMLDivElement>(null)
  // Counted a frame after the index changes: the store sync pushes a change into the tree in an effect, and counting
  // before it (in render) reported every asset an import had just moved (its textures, sorted into their materials'
  // folders) as missing until something else changed.
  const [missing, setMissing] = useState<ReturnType<typeof findMissingFromExplorer>>([])
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const treeIds = new Set(apiRef.current ? serializeAll(apiRef.current).map(e => e.id) : [])
      setMissing(findMissingFromExplorer(vfs, libs, treeIds.size ? treeIds : undefined))
    })
    return () => cancelAnimationFrame(frame)
  }, [vfs, libs, apiRef, missingOpen])

  // The opposite direction: entries pointing at an asset that does not exist. They keep their path
  // reserved, so re-importing the same file comes back as "Rock (2)".
  const orphans = useMemo(() => findOrphanEntries(vfs, libs), [vfs, libs])
  const audited = missing.length + orphans.length

  useEffect(() => {
    if (!missingOpen) return
    const onDown = (e: PointerEvent) => {
      if (!missingMenuRef.current?.contains(e.target as Node)) setMissingOpen(false)
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMissingOpen(false) }
    document.addEventListener('pointerdown', onDown, true)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('pointerdown', onDown, true); document.removeEventListener('keydown', onKey) }
  }, [missingOpen])

  // --- import ---------------------------------------------------------------------------------------
  const runImport = useCallback(async (files: File[]) => {
    if (!files.length || importingRef.current) return
    importingRef.current = true
    setImporting(true)
    try {
      await runUpload(files, {
        importModelFiles,
        emit: (event: string) => eventEmitter.emit(event as any),
        importImages: viewDimension === '2D' ? importImages : undefined,
        importAudio,
        importAnimations: importAnimationFiles,
        importIfc,
        importScans,
        importVolumes,
        importVideos,
      })
    } catch (err) {
      Logger.error('Import failed: ' + err, 'Studio')
    } finally {
      importingRef.current = false
      setImporting(false)
    }
  }, [importModelFiles, eventEmitter, viewDimension, importImages, importAudio, importAnimationFiles, importIfc, importScans, importVolumes, importVideos])

  const onPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : []
    e.target.value = '' // let the same selection be re-imported
    runImport(files)
  }

  // --- drops onto the explorer ------------------------------------------------------------------------
  // Capture phase: SVAR's <Uploader> has its own capture-phase drop listener on the inner .wx-upload-area,
  // so an ancestor listener runs first and stopPropagation() keeps the file away from it. SVAR's directory
  // walker drops the folder structure, which breaks multi-file model bundles.
  useEffect(() => {
    const el = wrapperRef.current
    if (!el) return

    const hint = (kind: 'file' | 'node' | 'source' | null) => {
      el.classList.toggle('is-file-drag', kind === 'file' || kind === 'source')
      el.classList.toggle('is-node-drag', kind === 'node')
      if (kind === 'file') el.setAttribute('data-drop-hint', 'Drop models, folders, images or sounds to import')
      else if (kind === 'source') el.setAttribute('data-drop-hint', 'Drop to download and import, here or into a folder')
      else if (kind === 'node') el.setAttribute('data-drop-hint', 'Drop to save this node as a template')
      else el.removeAttribute('data-drop-hint')
      if (kind !== 'source') highlight(null)
    }

    // The folder card, row or tree node an asset-source drag is over, lit the way a folder is when a card moves.
    let lit: HTMLElement | null = null
    const highlight = (next: HTMLElement | null) => {
      if (lit === next) return
      lit?.classList.remove(DROP_TARGET_CLASS)
      lit = next
      lit?.classList.add(DROP_TARGET_CLASS)
    }
    const isFolder = (path: string) => path === '/' || vfsRef.current.folders.includes(path)
    const browsedPath = (): string | null => {
      const state = apiRef.current?.getState()
      return state?.panels?.[state.activePanel ?? 0]?.path ?? null
    }
    /** Where a source asset dropped at `target` lands: the folder under it, else the folder being browsed. */
    const sourceFolderAt = (target: EventTarget | null): { el: HTMLElement | null; path: string } => {
      const hit = folderDropTarget(target as HTMLElement | null, isFolder, browsedPath)
      if (hit) return hit
      return { el: null, path: browsedPath() ?? landingFolderRef.current ?? '/' }
    }

    const kindOfDrag = (e: DragEvent): 'file' | 'node' | 'source' | null => {
      const types = e.dataTransfer?.types ?? []
      if (types.includes('text/cleo-fm-path')) return null // an internal move; useDragOutPatch owns it
      if (types.includes(SOURCE_ASSET_MIME)) return 'source'
      if (types.includes('Files')) return 'file'
      // Only the scene tree's dedicated MIME counts as a node: dock-panel and doc-tab drags also carry
      // text/plain-ish payloads and must not light up "save as template".
      if (types.includes('text/cleo-node')) return 'node'
      return null
    }

    const onDragOver = (e: DragEvent) => {
      const kind = kindOfDrag(e)
      if (!kind) return
      e.preventDefault()
      e.stopPropagation()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
      hint(kind)
      if (kind === 'source') highlight(sourceFolderAt(e.target).el)
    }

    const onDragLeave = (e: DragEvent) => {
      if (e.relatedTarget && el.contains(e.relatedTarget as Node)) return
      hint(null)
    }

    const onDrop = async (e: DragEvent) => {
      const kind = kindOfDrag(e)
      if (!kind || !e.dataTransfer) return
      e.preventDefault()
      e.stopPropagation()
      const sourceFolder = kind === 'source' ? sourceFolderAt(e.target).path : null
      hint(null)

      if (kind === 'source') {
        const payload = decodeSourceDrag(e.dataTransfer)
        if (!payload || !sourceFolder) return
        // Nothing goes into Poly Haven or Creator by hand (utils/assetRoots.ts): a drop there lands in the source's
        // own folder, where a download always goes when no folder is asked for.
        const into = externalRootOf(sourceFolder, externalRootsRef.current) ? {} : { folder: sourceFolder }
        void ensureSourceAsset(payload, into).then(result => {
          if (result?.reused) Logger.info(`"${payload.name}" is already in the project`, 'Asset sources')
        })
        return
      }

      if (kind === 'file') {
        const files = await readDroppedEntries(e.dataTransfer) // preserves each file's folder path
        await runImport(files)
        return
      }

      // A node from the scene tree becomes a template; the whole explorer is the drop zone.
      const nodeId = e.dataTransfer.getData('text/cleo-node')
      if (!nodeId || !editorScene) return
      const node = editorScene.getNodeById(nodeId)
      if (!node) return
      if (node.name === 'root') { Logger.warn('Cannot template the root node', 'Studio'); return }
      const proceed = await confirmDialog({
        title: `Create a template from "${node.name}"?`,
        message: 'Its children, assets and scripts are captured with it, and it becomes reusable across scenes.',
        confirmLabel: 'Create template',
      })
      if (!proceed) return
      try {
        const template = await buildTemplateFromNode(node, { scripts }, scriptAssets)
        addTemplate(template)
        Logger.info(`Template "${template.name}" created`, 'Studio')
      } catch (err) {
        Logger.error('Failed to create template: ' + err, 'Studio')
      }
    }

    el.addEventListener('dragover', onDragOver, true)
    el.addEventListener('dragleave', onDragLeave, true)
    el.addEventListener('drop', onDrop, true)
    return () => {
      el.removeEventListener('dragover', onDragOver, true)
      el.removeEventListener('dragleave', onDragLeave, true)
      el.removeEventListener('drop', onDrop, true)
    }
  }, [runImport, editorScene, scripts, addTemplate, scriptAssets, ensureSourceAsset, apiRef, landingFolderRef, externalRootsRef])

  // Hovering a script card highlights every node icon in the scene tree that references it. Delegated over
  // the SVAR DOM: cards are `.wx-item[data-id]` / `.wx-row[data-id]` and data-id is the VFS path
  // (setID prefixes ':').
  useEffect(() => {
    const el = wrapperRef.current
    if (!el) return
    const resolveScriptId = (target: EventTarget | null): string | null => {
      const card = (target as HTMLElement | null)?.closest?.('.wx-item[data-id], .wx-row[data-id]')
      const raw = card?.getAttribute('data-id')
      const path = raw ? (raw.startsWith(':') ? raw.slice(1) : raw) : null
      const entry = path ? pathIndexRef.current.get(path) : undefined
      return entry?.kind === 'script' ? entry.assetId : null
    }
    const onOver = (e: Event) => { const id = resolveScriptId(e.target); if (id) hoveredScriptStore.set(id) }
    const onOut = (e: Event) => { if (resolveScriptId(e.target)) hoveredScriptStore.set(null) }
    el.addEventListener('mouseover', onOver)
    el.addEventListener('mouseout', onOut)
    return () => { el.removeEventListener('mouseover', onOver); el.removeEventListener('mouseout', onOut); hoveredScriptStore.set(null) }
  }, [pathIndexRef])

  // --- file-manager rendering hooks -------------------------------------------------------------------
  // Stable identities: SVAR memoizes its `templates` object and a changing `data`/config prop re-inits
  // the store, so everything these need is read through refs.
  const previews = useCallback((file: Partial<IParsedEntity>): string | null => {
    if (!file?.id || file.type === 'folder') return null
    const entry = pathIndexRef.current.get(file.id)
    return entry ? thumbnailOf(entry.kind, entry.assetId, depsRef.current) : null
  }, [pathIndexRef, depsRef])

  const icons = useCallback((file: Partial<IParsedEntity>): string => {
    if (!file?.id) return iconFor('folder')
    // A folder holding exactly one kind wears that kind's glyph BADGED into its corner — which is what
    // makes the `Source` subfolder full of images read as images at a glance, and its parent read as
    // textures, without either of them ceasing to look like a folder.
    if (file.type === 'folder') {
      const only = folderKindsRef.current.get(file.id)
      return only ? folderIconFor(only) : iconFor('folder')
    }
    const entry = pathIndexRef.current.get(file.id)
    return iconForPath(entry ? entry.kind : kindOfExt(extOf(file.id)), file.id)
  }, [pathIndexRef, folderKindsRef])

  /** The folder the active panel shows, read live from the store. */
  const browsedFolder = useCallback((): string | null => {
    const state = apiRef.current?.getState()
    return state?.panels?.[state.activePanel ?? 0]?.path ?? null
  }, [apiRef])

  const newFolder = useCallback(() => apiRef.current?.exec('create-file', {
    file: { name: 'New folder', type: 'folder' },
    parent: landingFolderRef.current,
  }), [apiRef, landingFolderRef])

  // Downloaded textures whose images the project lost (assetSources/repair.ts), for the menu's repair row.
  const missingSource = useMissingSourceTextures()
  const missingSourceRef = useRef(missingSource)
  missingSourceRef.current = missingSource
  const repairSource = useSourceRepair()
  /** The missing downloads the item the menu was opened on needs (a folder: everything under it). */
  const menuRepairRef = useRef<MissingSourceGroup[]>([])
  const missingUnder = useCallback((path: string, folder: boolean): MissingSourceGroup[] => {
    if (!missingSourceRef.current.length) return []
    const d = depsRef.current
    const idsOf = (kind: string, assetId: string): readonly string[] =>
      kind === 'texture' ? [assetId]
        : kind === 'model' ? d.models.find(m => m.id === assetId)?.textureIds ?? []
        : kind === 'material' ? d.materials.find(m => m.id === assetId)?.textureIds ?? []
        : []
    const ids: string[] = []
    if (folder) {
      const prefix = path.endsWith('/') ? path : `${path}/`
      for (const [p, e] of pathIndexRef.current) if (p.startsWith(prefix)) ids.push(...idsOf(e.kind, e.assetId))
    } else {
      const e = pathIndexRef.current.get(path)
      if (e) ids.push(...idsOf(e.kind, e.assetId))
    }
    return missingFor(missingSourceRef.current, ids)
  }, [pathIndexRef, depsRef])

  // The template a "Create Variant" click applies to: the item the menu was opened on.
  const menuTemplateRef = useRef<string | null>(null)
  // The model a "Place as Instanced Model" click places (features/instancedModels/placeInstanced.ts).
  const menuModelRef = useRef<string | null>(null)
  const menuScanRef = useRef<{ id: string; kind: 'pointCloud' | 'splats'; name: string } | null>(null)
  // The volume scan an "Add labels…" click labels (features/volumeScans/addVolumeLabels.ts).
  const menuVolumeRef = useRef<string | null>(null)
  // The material a "Create Instance" or "Open Parent Material" click applies to (materialInstances.ts).
  const menuMaterialRef = useRef<{ id: string; parentId: string | null } | null>(null)
  // What a "Duplicate" click copies: the item the menu was opened on, or the whole selection.
  const menuDuplicateRef = useRef<string[]>([])
  const menuOptions = useCallback((mode: TContextMenuType, item?: { id: string }): IFileMenuOption[] => {
    // Paste lands in the folder right-clicked, else the one browsed: never into Poly Haven or Creator.
    const pasteTarget = mode === 'folder' && item ? item.id : browsedFolder()
    const closed = !!pasteTarget && !!externalRootOf(pasteTarget, externalRootsRef.current)
    const options = getMenuOptions(mode).filter(o => o.id !== 'download' && !(closed && o.id === 'paste')) as IFileMenuOption[]
    // Right-clicking empty space offers folder creation. The id is custom, so SVAR's performAction ignores
    // it — the capture-phase click listener below runs it.
    if (mode === 'body') return closed ? options : [{ id: 'cleo-new-folder', icon: 'wxi-folder', text: 'New folder' }, ...options]
    // The Creator root links the project to Cleo Creator, or unlinks it (its assets then stay as they are).
    if (mode === 'folder' && item?.id === CREATOR_ROOT && creatorLinkRef.current.linked !== null) {
      const linked = creatorLinkRef.current.linked
      return [linked
        ? { id: 'cleo-creator-unlink', icon: 'wxi-cleo-unlink', text: 'Stop Receiving Creator Assets…' }
        : { id: 'cleo-creator-link', icon: 'wxi-cleo-link', text: 'Receive Creator Assets' }, ...options]
    }
    // A template offers a variant of itself: a new template that inherits it and records only its changes.
    // Only an item's own menu sets the target: SVAR also asks for the 'add' menu while this one is open,
    // and clearing the ref then made the click a no-op.
    if (mode !== 'file' && mode !== 'folder' && mode !== 'multiselect') return options
    const entry = mode === 'file' && item ? pathIndexRef.current.get(item.id) : undefined
    menuTemplateRef.current = entry?.kind === 'template' ? entry.assetId : null
    menuModelRef.current = entry?.kind === 'model' ? entry.assetId : null
    menuScanRef.current = entry && (entry.kind === 'pointCloud' || entry.kind === 'splats') && item
      ? { id: entry.assetId, kind: entry.kind, name: item.id.split('/').pop() ?? entry.assetId } : null
    menuVolumeRef.current = entry?.kind === 'volumeScan' ? entry.assetId : null
    const material = entry?.kind === 'material' ? depsRef.current.materials.find(m => m.id === entry.assetId) : undefined
    menuMaterialRef.current = material ? { id: material.id, parentId: isMaterialInstance(material) ? material.instance.parentMaterialId : null } : null
    // Something downloaded whose images are gone offers to download them again.
    menuRepairRef.current = item && mode !== 'multiselect' ? missingUnder(item.id, mode === 'folder') : []
    // Duplicate copies what was right-clicked, or the selection; never a root (Poly Haven, Creator, the application's),
    // nor a scan, whose copy would be hundreds of megabytes of the same points (two nodes can show one).
    const state = apiRef.current?.getState()
    menuDuplicateRef.current = mode === 'multiselect'
      ? [...(state?.panels?.[state.activePanel ?? 0]?.selected ?? [])]
      : item ? [item.id] : []
    const isScan = (p: string) => { const k = pathIndexRef.current.get(p)?.kind; return k === 'pointCloud' || k === 'splats' || k === 'video' }
    const duplicable = menuDuplicateRef.current.some(p => p !== '/' && !externalRootsRef.current.includes(p) && !isScan(p))
    const extra: IFileMenuOption[] = []
    if (menuTemplateRef.current) extra.push({ id: 'cleo-create-variant', icon: 'wxi-plus', text: 'Create Variant' })
    // A model can go down as an instance: into the selected Instanced Model of it, or a new one (Alt-drop does the same).
    if (menuModelRef.current) extra.push({ id: 'cleo-place-instanced', icon: 'wxi-plus', text: 'Place as Instanced Model' })
    if (menuModelRef.current) extra.push({ id: 'cleo-export-glb', icon: 'wxi-download', text: 'Export as glTF' })
    // A scan's own file, for a server a Point Cloud or Gaussian Splats node reads it from by URL.
    if (menuScanRef.current) extra.push({ id: 'cleo-export-scan', icon: 'wxi-download', text: 'Export scan file' })
    // A volume scan takes labels imported apart from it (a label file, a segmentation, masks), in place of any it has.
    if (menuVolumeRef.current) {
      const labelled = (depsRef.current.volumeScanAssets.find(v => v.id === menuVolumeRef.current)?.summary.volume?.labels ?? 0) > 0
      extra.push({ id: 'cleo-add-labels', icon: 'wxi-plus', text: labelled ? 'Replace Labels…' : 'Add Labels…' })
    }
    // A material offers an instance of itself (in the MaterialInstances folder beside it); an instance, the material
    // it comes from.
    if (menuMaterialRef.current && !menuMaterialRef.current.parentId) extra.push({ id: 'cleo-create-instance', icon: 'wxi-plus', text: 'Create Instance' })
    if (menuMaterialRef.current?.parentId) extra.push({ id: 'cleo-open-parent', icon: 'wxi-folder', text: 'Open Parent Material' })
    if (menuRepairRef.current.length) {
      const n = menuRepairRef.current.reduce((sum, g) => sum + g.textures.length, 0)
      extra.push({ id: 'cleo-download-missing', icon: 'wxi-download', text: `Download ${n} missing file${n === 1 ? '' : 's'} again` })
    }
    // Beside SVAR's Copy. Its Ctrl+D is what makes SVAR's hotkey fire at all (as a download, which
    // useFileManagerBridge turns into Duplicate).
    if (duplicable) {
      const at = options.findIndex(o => o.id === 'copy')
      const item: IFileMenuOption = { id: 'cleo-duplicate', icon: 'wxi-cleo-duplicate', text: 'Duplicate', hotkey: 'Ctrl+D' }
      if (at >= 0) options.splice(at, 0, item)
      else options.unshift(item)
    }
    return extra.length ? [...extra, ...options] : options
  }, [pathIndexRef, missingUnder, browsedFolder, externalRootsRef, depsRef, apiRef])

  // SVAR's performAction is a closed switch over built-in action ids, so a custom option's click runs
  // through the shared view's document-level catch (AssetExplorer `menuActions`).
  const menuActions = useMemo(() => ({
    'cleo-new-folder': () => { newFolder() },
    'cleo-creator-link': () => { void creatorLinkRef.current.setLinked(true) },
    'cleo-creator-unlink': () => { void creatorLinkRef.current.setLinked(false) },
    'cleo-create-variant': () => { if (menuTemplateRef.current) depsRef.current.createTemplateVariant(menuTemplateRef.current) },
    'cleo-place-instanced': () => { if (menuModelRef.current) eventEmitter.emit(PLACE_INSTANCED_MODEL, menuModelRef.current) },
    'cleo-export-glb': () => { if (menuModelRef.current) void exportModelAsGlb(menuModelRef.current, assetLibs()) },
    'cleo-export-scan': () => { const scan = menuScanRef.current; if (scan) void exportScanFile(scan.id, scan.kind, scan.name) },
    'cleo-add-labels': () => {
      const id = menuVolumeRef.current
      if (id) void pickLabelFiles().then(files => addLabelsToVolumeScan(id, files, () => depsRef.current))
    },
    'cleo-create-instance': () => {
      const target = menuMaterialRef.current
      const made = target && !target.parentId ? createMaterialInstance(target.id) : null
      if (made) enterMaterialEditor(made.id)
    },
    'cleo-open-parent': () => { const parentId = menuMaterialRef.current?.parentId; if (parentId) enterMaterialEditor(parentId) },
    'cleo-download-missing': () => { const groups = menuRepairRef.current; if (groups.length) void repairSource(groups) },
    'cleo-duplicate': () => { if (menuDuplicateRef.current.length) duplicate(menuDuplicateRef.current) },
  }), [newFolder, depsRef, repairSource, createMaterialInstance, enterMaterialEditor, duplicate, eventEmitter, assetLibs])

  // The explorer's entire chrome is ONE 28px row; every saved pixel goes to the card area below, which at
  // a 30vh bottom bar has only ~130px for a full card row.
  // A feature the project leaves out (Project ▸ Features) offers none of its assets.
  const addItems: AddMenuItem[] = ([
    { label: 'Material', icon: <img src={iconFor('material')} className='w-3.5 h-3.5' alt='' draggable={false} />, run: () => enterMaterialEditor(), title: 'Create a new material asset' },
    { label: 'Foliage Material', icon: <img src={iconFor('material')} className='w-3.5 h-3.5' alt='' draggable={false} />, run: () => enterFoliageMaterialEditor(), title: 'Create a new foliage material: PBR that sways in the wind, parts for what walks through, and answers the weather (on landscape foliage)' },
    { label: 'Landscape Material', icon: <img src={iconFor('terrainMaterial')} className='w-3.5 h-3.5' alt='' draggable={false} />, run: () => enterTerrainMaterialEditor(), title: 'Create a new landscape material asset: a surface for a landscape’s base or paint layers' },
    { label: 'Template', icon: <img src={iconFor('template')} className='w-3.5 h-3.5' alt='' draggable={false} />, run: () => enterTemplateEditor(), title: 'Author a new template in a dedicated empty scene' },
    { label: 'Script', icon: <img src={iconFor('script')} className='w-3.5 h-3.5' alt='' draggable={false} />, run: () => enterScriptEditor(), title: 'Create a new class-based script asset' },
    // Shared code — functions, constants, enums, a base class — that other scripts import by its path
    // ('@/Folder/Name'). It lands in the current folder like any new asset; the path IS its import name.
    { label: 'Script Module', icon: <img src={iconFor('script')} className='w-3.5 h-3.5' alt='' draggable={false} />, run: () => createScriptModule(), title: 'Create shared code other scripts import, e.g. import { clamp01 } from \'@/Shared/Math\'' },
    // Made empty and opened at once: its atlas is any image, picked or uploaded in its Atlas slot, which slices it.
    { label: 'Tileset', icon: <img src={iconFor('tileset')} className='w-3.5 h-3.5' alt='' draggable={false} />, run: () => enterTilesetEditor(), title: 'Create a tileset for tilemap layers and sprites, then give it any image as its atlas' },
    // No image: a camera draws it (its Output section), and anything that takes a texture shows the picture.
    { label: 'Render Texture', icon: <img src={iconFor('texture')} className='w-3.5 h-3.5' alt='' draggable={false} />, run: () => enterTextureEditor(createRenderTexture().id), title: 'Create a texture a camera draws into: a security monitor, a portal, a minimap' },
    // Two entries for ONE kind: a brain is either a machine or a goal graph, and the choice is made at
    // creation because it decides which canvas the asset opens on. Asking afterwards would mean a modal.
    { label: 'AI Brain (Machine)', icon: <img src={iconFor('aiBrain')} className='w-3.5 h-3.5' alt='' draggable={false} />, run: () => enterAiBrainEditor(undefined, 'behavior'), title: 'Create a behaviour state machine an AI controller can run' },
    { label: 'AI Brain (Goals)', icon: <img src={iconFor('aiBrain')} className='w-3.5 h-3.5' alt='' draggable={false} />, run: () => enterAiBrainEditor(undefined, 'goals'), title: 'Create a goal graph an AI controller can arbitrate over' },
    // Minted from `buildParticleSystemAsset`'s default effect (one soft rising emitter) and opened at once,
    // so there is something on screen to start shaping rather than an empty stack.
    { label: 'Particle System', icon: <img src={iconFor('particleSystem')} className='w-3.5 h-3.5' alt='' draggable={false} />, run: () => enterParticleSystemEditor(), title: 'Create a GPU particle effect: emitters, their module stacks and renderers' },
    // Usually made by Cleo Creator's FX bakes; an empty one takes an atlas picked by hand.
    { label: 'Sprite Effect', icon: <img src={iconFor('spriteEffect')} className='w-3.5 h-3.5' alt='' draggable={false} />, run: () => enterSpriteEffectEditor(), title: 'Create a sprite effect: one flipbook played in place (a fire, a plume, a splash)' },
    // Opened at once in its Sequencer tab, over the open scene: the first change to a node there keys it.
    { label: 'Sequence', icon: <img src={iconFor('sequence')} className='w-3.5 h-3.5' alt='' draggable={false} />, run: () => enterSequenceEditor(), title: 'Create a cinematic timeline, opened in Sequencer mode over the open scene' },
    // What a footstep on it and a hit against it sound like: colliders, a landscape's surfaces and water name one.
    { label: 'Surface', icon: <img src={iconFor('surface')} className='w-3.5 h-3.5' alt='' draggable={false} />, run: () => { enterSurfaceEditor() }, title: 'Create a sound surface: the footsteps and impacts of a material (wood, stone, grass, water)' },
    // Music: stems on one clock: sections, moves on the beat or the bar, stingers and markers. Opened at once.
    { label: 'Music', icon: <img src={iconFor('music')} className='w-3.5 h-3.5' alt='' draggable={false} />, run: () => { enterMusicEditor() }, title: 'Create adaptive music: stems, sections that move on the beat or the bar, stingers and markers' },
    // A conversation or a set of barks: lines with their speakers, captions and voices. Opened at once.
    { label: 'Dialogue', icon: <img src={iconFor('dialogue')} className='w-3.5 h-3.5' alt='' draggable={false} />, run: () => { enterDialogueEditor() }, title: 'Create dialogue: lines with speakers, captions timed over their voices, and events' },
    // A 2D character's frame clips and the state machine that picks between them. Opened at once, on its tileset.
    { label: 'Sprite Animation', icon: <img src={iconFor('spriteAnim')} className='w-3.5 h-3.5' alt='' draggable={false} />, run: () => { enterSpriteAnimEditor() }, title: 'Create a sprite animation: frame clips from a tileset and the state machine an Animated Sprite plays them by' },
    // The three animation-authoring kinds are created empty and rig-less, straight into the library; the
    // reconcile files them under the landing folder like any asset created outside the explorer.
    { label: 'Animator', icon: <img src={iconFor('animController')} className='w-3.5 h-3.5' alt='' draggable={false} />, run: () => addAnimController(buildControllerAsset('New Animator')), title: 'Create a shareable animator: the graph that decides which clip a character plays' },
    // A face: how one kind of head makes the face controls (its morphs, bone poses and other controls), named by id by
    // the Face nodes, models and skeletons that use it. Opened at once, empty.
    { label: 'Face', icon: <img src={iconFor('face')} className='w-3.5 h-3.5' alt='' draggable={false} />, run: () => { enterFaceEditor() }, title: 'Create a face: the face controls a kind of head has, made from its morphs and bone poses' },
    // No Bone Mask / Pose Asset entries: both are subsets of ONE skeleton, so they are created in that
    // rig's editor (Bone Masks / Poses sections), where they get their rig and a bone tree to edit against.
    { label: 'Sound', icon: <img src={iconFor('soundSample')} className='w-3.5 h-3.5' alt='' draggable={false} />, run: () => document.getElementById('sound-import')?.click(), title: 'Import an audio file: a sound effect, a UI sound, music or a voice line, asked as it comes in' },
    { label: 'Animation', icon: <img src={iconFor('animation')} className='w-3.5 h-3.5' alt='' draggable={false} />, run: () => document.getElementById('animation-clip-import')?.click(), title: 'Import animation clips from a .fbx/.glb/.gltf and pick the character they belong to' },
    { label: '3D Scene', icon: <img src={iconFor('scene')} className='w-3.5 h-3.5' alt='' draggable={false} />, run: () => { void createScene(undefined, '3D') }, title: 'Create a new 3D scene asset: a sun to light it, the free-fly view' },
    { label: '2D Scene', icon: <img src={iconFor('scene')} className='w-3.5 h-3.5' alt='' draggable={false} />, run: () => { void createScene(undefined, '2D') }, title: "Create a new 2D scene asset: a Camera 2D at the project's pixels per unit, the 2D view" },
    { label: 'Folder', icon: <img src={iconFor('folder')} className='w-3.5 h-3.5' alt='' draggable={false} />, run: newFolder, title: 'Create a folder in the current directory' },
  ] as AddMenuItem[]).filter(item => features.isOn(featureOfNewAsset(item.label)))
  return (<>
    <AssetExplorer
      rootLabel={`${projectName || 'Project'} Files`}
      roots={externalRoots}
      pathRef={explorerPathRef}
      data={buildFileManagerData(vfs, libs)}
      apiRef={apiRef}
      init={init}
      modeKey={FM_MODE_KEY}
      previews={previews}
      icons={icons}
      menuOptions={menuOptions}
      menuActions={menuActions}
      wrapperRef={wrapperRef}
      toolbarStart={<>
        <AddMenu items={addItems} />
        <ImportButton accept={IMPORT_ACCEPT} onFiles={runImport} busy={importing}
          title='Import models, textures, sounds and videos' />
        <CreatorButton />

        {/* Audio. Routed through the same `runUpload` as everything else — the importer branches on the
            extension — so a sound picked here lands exactly as one dropped on the explorer does. */}
        <input id='sound-import' className='hidden' type='file' multiple
          accept='.wav,.mp3,.ogg,.m4a,.flac,.aac,.opus,.webm,audio/*'
          onChange={onPick} />

        {/* Animation clips. Its own input: the result is a shared animation
            asset, not a model, and the flow asks which rig to retarget onto rather than placing anything. */}
        <input id='animation-clip-import' className='hidden' type='file' multiple
          accept='.fbx,.glb,.gltf,.bin,.bvh'
          onChange={(e) => {
            const files = Array.from(e.target.files ?? [])
            e.target.value = ''   // picking the same file twice fires no change event otherwise
            if (files.length) void importAnimationFiles(files)
          }} />

      </>}
      toolbarEnd={<>
        <span className={cn(hintClass, 'ml-auto min-w-0 truncate hidden xl:inline')}>
          Drag assets into the viewport or onto a slot · drop files here to import
        </span>

        {/* Assets in a library that the explorer isn't showing. The badge advertises the problem rather
            than waiting to be found — that is the whole reason this exists. */}
        <div className='relative shrink-0' ref={missingMenuRef}>
          <Button
            id='asset-missing-audit'
            variant='ghost'
            size='icon'
            active={missingOpen}
            className={cn(TOOLBAR_ICON, !missingOpen && audited > 0 && 'text-warning')}
            onClick={() => setMissingOpen(v => !v)}
            title={audited
              ? `${audited} asset${audited === 1 ? '' : 's'} are out of step between your libraries and the explorer`
              : 'Check for assets missing from the explorer'}>
            <svg className='w-3.5 h-3.5' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round'>
              <circle cx='11' cy='11' r='7' /><path d='M20 20l-3.5-3.5' /><path d='M11 8v3.5M11 14.5h.01' />
            </svg>
          </Button>
          {audited > 0 && !missingOpen && <CountBadge count={audited} />}
          {missingOpen && (
            <MissingAssetsPopover missing={missing} orphans={orphans} onClose={() => setMissingOpen(false)} />
          )}
        </div>

        {/* Light probes whose bake no longer matches their lights: a light set to bake moved or changed after
            the bake. Shown only while there is something to say. */}
        {probeBake.stale.length > 0 && (
          <div className='relative shrink-0' ref={probeBakeRef}>
            <Button
              id='asset-probe-bake'
              variant='ghost'
              size='icon'
              active={probeBakeOpen}
              className={cn(TOOLBAR_ICON, !probeBakeOpen && 'text-warning')}
              onClick={() => setProbeBakeOpen(v => !v)}
              title={`${probeBake.stale.length} light probe${probeBake.stale.length === 1 ? ' is' : 's are'} out of date with the lights they baked`}>
              <svg className='w-3.5 h-3.5' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round'>
                <circle cx='12' cy='12' r='4' /><path d='M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4' />
              </svg>
            </Button>
            {!probeBakeOpen && <CountBadge count={probeBake.stale.length} />}
            {probeBakeOpen && (
              <ProbeBakePopover stale={probeBake.stale}
                onSelect={(id) => eventEmitter.emit('SELECT_NODE', id)}
                onClose={() => setProbeBakeOpen(false)} />
            )}
          </div>
        )}

        {/* The reference graph: what uses this asset, and what it uses. Sits beside the explorer audit
            because the two answer neighbouring questions about the same libraries. */}
        <Button
          id='asset-reference-graph'
          variant='ghost'
          size='icon'
          active={graphOpen}
          className={cn(TOOLBAR_ICON, 'relative', !graphOpen && dangling.length > 0 && 'text-warning')}
          onClick={() => setGraphOpen(true)}
          title={dangling.length
            ? `${dangling.length} reference${dangling.length === 1 ? '' : 's'} point at an asset that no longer exists`
            : 'Open the asset reference graph'}>
          <svg className='w-3.5 h-3.5' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round'>
            <circle cx='5' cy='6' r='2.5' /><circle cx='5' cy='18' r='2.5' /><circle cx='19' cy='12' r='2.5' />
            <path d='M7.3 7.3 16.7 11M7.3 16.7 16.7 13' />
          </svg>
          {dangling.length > 0 && !graphOpen && <CountBadge count={dangling.length} />}
        </Button>

      </>}
    />
    {graphOpen && <AssetGraphModal onClose={() => setGraphOpen(false)} />}
    <VideoDetailsModal />
  </>)
}
