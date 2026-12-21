import { useCallback, useRef } from 'react'
import { Logger, TextureManager, uniqueTextureId } from 'cleo'
import type { CubemapFaces } from 'cleo/graphics/texture'
import { CUBE_FACES } from 'cleo/core/math'
import { startTask, type StepStatus } from '@cleo/app-kit/feedback/progressStore'
import { toast } from '@cleo/app-kit/feedback/toastStore'
import { useCleoEngine } from '../EngineContext'
import { buildMaterialAsset, type MaterialAsset } from '../../utils/materials'
import type { ModelAsset } from '../../utils/models'
import { renderMaterialAssetThumbnail, renderModelAssetThumbnail } from '../../utils/modelThumbnails'
import { awaitTextureImage, awaitTexturesReady } from '../../utils/textureReady'
import { normalizeFolder, placeAssetsIn, uniqueChildFolder } from '../../utils/vfsPlacements'
import { defaultIngestFolder, folderSegment } from './ingestFolders'
import { convertHdriToCube, convertHdriToPanorama } from '../../workers/importClient'
import { assetSourceById } from './registry'
import { findSourceAssets, type SourceLibraries } from './provenance'
import { hintTexture } from './textureHints'
import { facePng, rgbaPng } from './skyFaces'
import { missingFor, missingSourceTextures } from './repair'
import { restoreSourceTextures, textureHasBytes } from './useSourceRepair'
import { materialFromMaps, type MaterialMapIds } from './materialFromMaps'
import { withSourceCredentials } from './sourceAccounts'
import type { SourceDragPayload } from './dragPayload'
import type { AssetProvenance, MaterialMapSlot, SourceAssetKind } from './types'
import type { ModelImportOptions } from '../engineContextTypes'
import { usePrefabIngest, type PrefabIngestResult } from '../prefabs/usePrefabIngest'

// Getting a source asset into the project: what a drop on the viewport or the Assets explorer, and the browser's
// Add button, all run. It reuses what the project already holds of it (matched by provenance), and otherwise
// downloads it with a progress card that can cancel (first asking the user to sign in, for a source whose downloads
// need an account: sourceAccounts.ts), then imports it:
//  - a model through the model import wizard (importModelFiles: the review modal opens, normalize off where the
//    source's models are in metres, on where they come at any scale: SourceDownload.normalizeSize);
//  - a material as a PBR material asset over its maps (materialFromMaps);
//  - an HDRI cut into six sky faces, and made a 2:1 panorama, kept as textures (utils/hdri, in the import worker): the
//    faces are what a drop on the viewport makes the scene's sky, the panorama what a Skybox's Panorama or a Data
//    Binding under one names.
// Everything it makes carries the download's provenance and lands in one folder: the one asked for, or
// `/<Source>/<Models|Materials|HDRIs>/<Name>`. Placing the result is the caller's.

export type IngestResult =
  | { kind: 'model'; models: ModelAsset[]; materials: MaterialAsset[]; reused: boolean }
  | { kind: 'material'; material: MaterialAsset; reused: boolean }
  | { kind: 'hdri'; name: string; faces: CubemapFaces; faceTextureIds: string[]; panoramaTextureId?: string; reused: boolean }
  | PrefabIngestResult

export interface IngestOptions {
  /** The explorer folder it lands in. Default `/<Source>/<Kind>/<Name>`. */
  folder?: string
  /**
   * A model's import review, answered by the caller (the AI agent), so no review window opens. A `normalize` left
   * out is the source's own default (SourceDownload.normalizeSize), as the window would start on.
   */
  decision?: ModelImportOptions['decision']
  /** Cancels the download with the caller, as the progress card's Cancel does. */
  signal?: AbortSignal
  /** False: never ask the user to sign in; a source that needs it fails with a SignInRequiredError instead. */
  prompt?: boolean
  /** Reject with the failure (after the card and the log have it) instead of resolving to null. */
  throwErrors?: boolean
  /**
   * What the progress card says, as it changes (the download's bytes, each step): a caller that waits on the ingest
   * from elsewhere (the agent's server) learns it is still moving.
   */
  onProgress?: (update: IngestProgress) => void
}

/** One change of an ingest's progress: its stage, and the bytes so far (and in all, when the source says). */
export interface IngestProgress { stage: string; loaded?: number; total?: number }

const KIND_NOUN: Record<SourceAssetKind, string> = { model: 'model', material: 'material', hdri: 'sky', prefab: 'prefab' }

const isAbort = (e: unknown) => (e as Error)?.name === 'AbortError'

const FACE_KEYS: (keyof CubemapFaces)[] = ['posX', 'negX', 'posY', 'negY', 'posZ', 'negZ']

/** The six decoded faces of an HDRI sky the project holds, or null when one is missing. */
async function facesOf(ids: readonly string[]): Promise<CubemapFaces | null> {
  const images = await Promise.all(ids.map(id => awaitTextureImage(id)))
  if (images.some(i => !i)) return null
  return Object.fromEntries(FACE_KEYS.map((k, i) => [k, images[i]!])) as unknown as CubemapFaces
}

/**
 * The hook. Returns `ensure(payload, options)`, which resolves to what the project now holds for the payload, or
 * null when nothing came of it (cancelled, failed: the user has been told).
 */
export function useSourceIngest(): (payload: SourceDragPayload, options?: IngestOptions) => Promise<IngestResult | null> {
  const engine = useCleoEngine()
  const { instance, eventEmitter, importModelFiles, addMaterial, updateMaterial, updateModel, models, materials, textures } = engine
  // The libraries as of the last render: a drop reads them after awaits, when the closure's copies are stale.
  const libsRef = useRef<SourceLibraries>({ models, materials, textures })
  libsRef.current = { models, materials, textures }
  const callsRef = useRef({ instance, eventEmitter, importModelFiles, addMaterial, updateMaterial, updateModel })
  callsRef.current = { instance, eventEmitter, importModelFiles, addMaterial, updateMaterial, updateModel }
  // A prefab is not imported as art is: it installs (features/prefabs), with the kits it builds on.
  const ingestPrefab = usePrefabIngest()

  return useCallback(async (payload: SourceDragPayload, options: IngestOptions = {}) => {
    const key = `${payload.sourceId}:${payload.kind}:${payload.itemId}:${payload.variant}:${payload.entry ?? ''}`
    const running = inFlight.get(key)
    if (running) return running
    const run = ingest(payload, options)
    inFlight.set(key, run)
    try { return await run } finally { inFlight.delete(key) }
  }, [])

  async function ingest(payload: SourceDragPayload, options: IngestOptions): Promise<IngestResult | null> {
    const source = assetSourceById(payload.sourceId)
    if (!source) {
      toast.warning(`"${payload.name}" comes from an asset source that is not on in this project (Project ▸ Addons).`)
      return null
    }
    if (payload.kind === 'prefab') return ingestPrefab(source, payload, { signal: options.signal, throwErrors: options.throwErrors, onProgress: options.onProgress })
    const reuse = await reused(payload)
    if (reuse) return reuse

    const abort = new AbortController()
    if (options.signal?.aborted) abort.abort()
    else options.signal?.addEventListener('abort', () => abort.abort(), { once: true })
    const noun = KIND_NOUN[payload.kind]
    const task = startTask({
      title: `${source.name}: ${payload.name}`,
      steps: [
        { name: 'Download', status: 'running' as StepStatus, detail: 'Starting' },
        { name: payload.kind === 'model' ? 'Import' : payload.kind === 'hdri' ? 'Build the sky' : 'Build the material', status: 'pending' as StepStatus },
      ],
      cancellable: true,
      onCancel: () => abort.abort(),
    })
    const mb = (n: number) => `${(n / 1048576).toFixed(n >= 10485760 ? 0 : 1)} MB`
    const tell = (update: IngestProgress) => { try { options.onProgress?.(update) } catch { /* the caller's listener is not the ingest's */ } }
    tell({ stage: 'Starting the download' })
    try {
      const details = await source.details(payload.kind, payload.itemId, abort.signal)
      // A source whose downloads need the user's account asks for the sign-in here, when there is none yet.
      const download = await withSourceCredentials(source, credentials => source.download(
        { kind: payload.kind, itemId: payload.itemId, variant: payload.variant },
        (loaded, total) => {
          task.setStep(0, {
            status: 'running',
            progress: total > 0 ? Math.min(1, loaded / total) : undefined,
            detail: total > 0 ? `${mb(loaded)} of ${mb(total)}` : mb(loaded),
          })
          tell({ stage: 'Downloading', loaded, ...(total > 0 ? { total } : {}) })
        },
        abort.signal,
        credentials,
      ), abort.signal, { prompt: options.prompt })
      task.setStep(0, { status: 'done', progress: 1, detail: 'Downloaded' })
      const changes = download.kind === 'model' ? download.changes : undefined
      const provenance: AssetProvenance = {
        sourceId: source.id,
        sourceName: source.name,
        kind: payload.kind,
        assetId: payload.itemId,
        name: details.name,
        variant: download.variant ?? payload.variant,
        pageUrl: details.pageUrl,
        license: details.license,
        authors: details.authors,
        downloadedAt: Date.now(),
        sourceCredit: source.credit,
        ...(changes ? { changes } : {}),
      }
      // A model gets a folder of its own, wherever it goes: dropped on /Props it is /Props/<Name>, holding its materials'
      // folders (utils/importLayout.ts), as a model imported from the computer does.
      const folder = !options.folder ? defaultIngestFolder(source.name, payload.kind, details.name)
        : payload.kind === 'model' ? uniqueChildFolder(options.folder, folderSegment(details.name))
        : normalizeFolder(options.folder)
      task.setStep(1, { status: 'running', detail: payload.kind === 'model' ? 'Waiting for the import' : 'Working' })
      tell({ stage: payload.kind === 'model' ? 'Importing' : payload.kind === 'hdri' ? 'Building the sky' : 'Building the material' })

      if (download.kind === 'model') {
        // The model's textures are registered under their file names where those are free: say where they came
        // from, for the texture records minted for them. Where they go is the import's (utils/importLayout.ts: the
        // folder of the material that reads each, or Shared, inside `folder`).
        const images = download.files.filter(f => /\.(png|jpe?g|webp)$/i.test(f.name)).map(f => f.name)
        for (const name of images) hintTexture(name, provenance)
        task.setStep(1, options.decision ? { status: 'running', detail: 'Importing' } : { status: 'paused', detail: 'In the import window' })
        const made = await callsRef.current.importModelFiles([...download.files], {
          provenance, name: details.name, normalizeByDefault: download.normalizeSize ?? false, folder,
          ...(options.decision ? { decision: options.decision } : {}),
        })
        if (!made.models.length) {
          task.setStep(1, { status: 'skipped', detail: 'Not imported' })
          return null
        }
        task.setStep(1, { status: 'done', detail: `${made.models.length} model${made.models.length === 1 ? '' : 's'}` })
        thumbnailModels(made.models)
        return { kind: 'model', models: made.models, materials: made.materials, reused: false }
      }

      if (download.kind === 'material') {
        const material = await addSourceMaterial(download.maps, download.sizeMetres, details.name, provenance, folder)
        task.setStep(1, { status: 'done', detail: 'Added' })
        return { kind: 'material', material, reused: false }
      }

      if (download.kind !== 'hdri') throw new Error(`${source.name} sent a ${download.kind} where a sky was asked for`)
      const sky = await addSourceSky(download.file, download.exposureEv, details.name, provenance, folder,
        (fraction, stage) => {
          task.setStep(1, { status: 'running', progress: fraction, detail: stage || 'Working' })
          tell({ stage: stage || 'Building the sky' })
        })
      task.setStep(1, { status: 'done', detail: 'Sky built' })
      return sky
    } catch (e) {
      if (isAbort(e) || abort.signal.aborted) {
        // Declining the sign-in a download asked for aborts it too ('Not signed in').
        task.setStep(0, { status: 'skipped', detail: !abort.signal.aborted && (e as Error)?.message === 'Not signed in' ? 'Not signed in' : 'Cancelled' })
        task.setStep(1, { status: 'skipped' })
        if (options.throwErrors) throw e
        return null
      }
      const message = (e as Error)?.message ?? String(e)
      Logger.error(`Could not bring in "${payload.name}" from ${source.name}: ${message}`, 'Asset sources')
      task.setStep(1, { status: 'failed', error: message })
      // A caller that reports the failure itself (the agent) says it where it was asked; the user still sees the card.
      if (options.throwErrors) throw e
      toast.error(`The ${noun} "${payload.name}" could not be brought in: ${message}`)
      return null
    } finally {
      task.finish()
    }
  }

  async function reused(payload: SourceDragPayload): Promise<IngestResult | null> {
    const found = findSourceAssets(libsRef.current, { sourceId: payload.sourceId, kind: payload.kind, assetId: payload.itemId, variant: payload.variant })
    if (!found) return null
    // What the project holds of it may have lost its images (repair.ts): get them back before placing it again,
    // or the drop places the broken copy as it is.
    const ids = found.kind === 'model'
      ? [...found.models.flatMap(m => m.textureIds ?? []), ...found.materials.flatMap(m => m.textureIds ?? [])]
      : found.kind === 'material' ? (found.material.textureIds ?? []) : found.faceTextureIds
    const missing = missingFor(missingSourceTextures(libsRef.current.textures, textureHasBytes), ids)
    if (missing.length) await restoreSourceTextures(missing, e => callsRef.current.eventEmitter.emit(e))
    if (found.kind === 'model') return { kind: 'model', models: found.models, materials: found.materials, reused: true }
    if (found.kind === 'material') return { kind: 'material', material: found.material, reused: true }
    const faces = await facesOf(found.faceTextureIds)
    return faces ? { kind: 'hdri', name: found.name, faces, faceTextureIds: found.faceTextureIds, ...(found.panoramaTextureId ? { panoramaTextureId: found.panoramaTextureId } : {}), reused: true } : null
  }

  function thumbnailModels(made: readonly ModelAsset[]) {
    const engine = callsRef.current.instance
    if (!engine) return
    // After the fact: the wizard is done and the asset is in; the explorer card updates when its preview lands.
    void (async () => {
      for (const asset of made) {
        try {
          const thumbnail = await renderModelAssetThumbnail(engine, asset)
          const current = libsRef.current.models.find(m => m.id === asset.id) ?? asset
          if (thumbnail) callsRef.current.updateModel(asset.id, { ...current, thumbnail })
        } catch { /* a thumbnail is cosmetic */ }
      }
    })()
  }

  async function addSourceMaterial(maps: Partial<Record<MaterialMapSlot, File>>, size: readonly [number, number] | undefined,
                                   name: string, provenance: AssetProvenance, folder: string): Promise<MaterialAsset> {
    const ids: MaterialMapIds = {}
    const registered: string[] = []
    for (const [slot, file] of Object.entries(maps) as [MaterialMapSlot, File][]) {
      if (!file) continue
      const id = uniqueTextureId(file.name)
      // Before registering: the record minted for it reads both (textureHints, vfsPlacements).
      hintTexture(id, { ...provenance, part: slot })
      placeAssetsIn(folder, 'texture', [id])
      TextureManager.Instance.addTextureFromFile(file, { wrapping: 'repeat' }, id)
      ids[slot] = id
      registered.push(id)
    }
    await awaitTexturesReady(registered)
    let asset: MaterialAsset = { ...buildMaterialAsset(materialFromMaps(ids, size), name, ''), provenance }
    placeAssetsIn(folder, 'material', [asset.id])
    callsRef.current.addMaterial(asset)
    callsRef.current.eventEmitter.emit('TEXTURES_CHANGED')
    const engine = callsRef.current.instance
    if (engine) {
      try {
        const thumbnail = await renderMaterialAssetThumbnail(engine, asset)
        if (thumbnail) {
          const current = libsRef.current.materials.find(m => m.id === asset.id) ?? asset
          asset = { ...current, thumbnail }
          callsRef.current.updateMaterial(asset.id, asset)
        }
      } catch { /* a thumbnail is cosmetic */ }
    }
    return asset
  }

  async function addSourceSky(file: File, exposureEv: number | undefined, name: string, provenance: AssetProvenance, folder: string,
                              onProgress: (fraction: number, stage: string) => void): Promise<IngestResult> {
    const cube = await convertHdriToCube(file, { exposureEv }, onProgress)
    const ids: string[] = []
    for (let i = 0; i < CUBE_FACES.length; i++) {
      const face = CUBE_FACES[i]
      const png = await facePng(cube.faces[i], cube.size, `${name} ${provenance.variant} ${face}.png`)
      const id = uniqueTextureId(png.name)
      hintTexture(id, { ...provenance, part: face })
      placeAssetsIn(folder, 'texture', [id])
      TextureManager.Instance.addTextureFromFile(png, { wrapping: 'clamp' }, id)
      ids.push(id)
    }
    // The same sky as one 2:1 panorama, for a Skybox that shows a panorama (and the scene saves its id alone).
    const pano = await convertHdriToPanorama(file, { exposureEv })
    const png = await rgbaPng(pano.pixels, pano.width, pano.height, `${name} ${provenance.variant} panorama.png`)
    const panoramaTextureId = uniqueTextureId(png.name)
    hintTexture(panoramaTextureId, { ...provenance, part: 'panorama' })
    placeAssetsIn(folder, 'texture', [panoramaTextureId])
    TextureManager.Instance.addTextureFromFile(png, { wrapping: 'clamp' }, panoramaTextureId)
    callsRef.current.eventEmitter.emit('TEXTURES_CHANGED')
    const faces = await facesOf(ids)
    if (!faces) throw new Error('the sky faces did not decode')
    return { kind: 'hdri', name, faces, faceTextureIds: ids, panoramaTextureId, reused: false }
  }
}

/** Downloads under way, so a second drop of the same asset waits for the first instead of fetching it twice. */
const inFlight = new Map<string, Promise<IngestResult | null>>()
