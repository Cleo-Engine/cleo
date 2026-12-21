import { useCallback, useEffect, useMemo, useState } from 'react'
import { Logger, TextureManager } from 'cleo'
import { CUBE_FACES } from 'cleo/core/math'
import { startTask } from '@cleo/app-kit/feedback/progressStore'
import { toast } from '@cleo/app-kit/feedback/toastStore'
import { useCleoEngine } from '../EngineContext'
import { toTextureConfig, type TextureAsset } from '../../utils/textureAssets'
import { convertHdriToCube, convertHdriToPanorama } from '../../workers/importClient'
import { dirOf } from '../../utils/vfs'
import { placeAssetsIn } from '../../utils/vfsPlacements'
import { committedVfs } from '../assets/VfsContext'
import { assetSourceById } from './registry'
import { facePng, rgbaPng } from './skyFaces'
import { fileForTexture, missingSourceTextures, type MissingSourceGroup } from './repair'
import { withSourceCredentials } from './sourceAccounts'

// Getting back the bytes of downloaded textures the project lost (repair.ts says which and why): each download is
// made again and every missing texture registered from its file under its own id. The texture reconciler then turns
// its record image-sourced (VfsContext), so the next save keeps the bytes, and whatever draws the id draws it again.

/** Whether the live texture `id` holds its encoded image, or is still reading it. */
export function textureHasBytes(id: string): boolean {
  const tm = TextureManager.Instance
  return !!tm.getSource(id) || tm.isAwaitingBytes(id)
}

/** Downloads under way, by group key: a second ask for the same one waits for the first. */
const inFlight = new Map<string, Promise<number>>()

const isAbort = (e: unknown) => (e as Error)?.name === 'AbortError'

/**
 * Download each group again and register its missing textures. Resolves to how many came back; failures are
 * reported on the progress card and in the log, never thrown. `emit` announces TEXTURES_CHANGED.
 */
export async function restoreSourceTextures(groups: readonly MissingSourceGroup[], emit: (event: 'TEXTURES_CHANGED') => void): Promise<number> {
  if (!groups.length) return 0
  const abort = new AbortController()
  const task = startTask({
    title: groups.length === 1 ? `Re-downloading ${groups[0].name}` : `Re-downloading ${groups.length} assets`,
    steps: groups.map(g => ({ name: `${g.sourceName}: ${g.name}`, status: 'pending' as const })),
    cancellable: true,
    onCancel: () => abort.abort(),
  })
  let restored = 0
  try {
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i]
      if (abort.signal.aborted) { task.setStep(i, { status: 'skipped', detail: 'Cancelled' }); continue }
      task.setStep(i, { status: 'running', detail: 'Starting' })
      try {
        let run = inFlight.get(g.key)
        if (!run) {
          run = restoreGroup(g, abort.signal, (loaded, total) => task.setStep(i, {
            status: 'running',
            progress: total > 0 ? Math.min(1, loaded / total) : undefined,
            detail: total > 0 ? `${(loaded / 1048576).toFixed(1)} of ${(total / 1048576).toFixed(1)} MB` : 'Downloading',
          }))
          inFlight.set(g.key, run)
          void run.finally(() => inFlight.delete(g.key)).catch(() => {})
        }
        const n = await run
        restored += n
        const left = g.textures.length - n
        task.setStep(i, left
          ? { status: 'failed', progress: 1, error: `${left} of ${g.textures.length} not in the download` }
          : { status: 'done', progress: 1, detail: `${n} file${n === 1 ? '' : 's'}` })
      } catch (e) {
        if (isAbort(e) || abort.signal.aborted) { task.setStep(i, { status: 'skipped', detail: 'Cancelled' }); continue }
        const message = (e as Error)?.message ?? String(e)
        Logger.error(`Could not download "${g.name}" from ${g.sourceName} again: ${message}`, 'Asset sources')
        task.setStep(i, { status: 'failed', error: message })
      }
    }
  } finally {
    task.finish()
  }
  if (restored) {
    // Whatever was registered is read by now (or failed): let the reconciler and every material see it.
    await TextureManager.Instance.whenLoaded()
    emit('TEXTURES_CHANGED')
    toast.success(`${restored} missing file${restored === 1 ? '' : 's'} downloaded again.`)
  }
  return restored
}

/** One download made again; its missing textures registered. Resolves to how many were. */
async function restoreGroup(g: MissingSourceGroup, signal: AbortSignal, onProgress: (loaded: number, total: number) => void): Promise<number> {
  const source = assetSourceById(g.sourceId)
  if (!source) throw new Error(`${g.sourceName} is not on in this project (Project ▸ Addons)`)
  const download = await withSourceCredentials(source, credentials =>
    source.download({ kind: g.kind, itemId: g.assetId, variant: g.variant }, onProgress, signal, credentials), signal)
  const tm = TextureManager.Instance
  const entries = committedVfs()?.vfs.entries ?? []
  const register = (t: TextureAsset, file: File) => {
    // Its image (a new record, under the texture's id) lands beside the texture, in its Source subfolder.
    const at = entries.find(e => e.kind === 'texture' && e.assetId === t.id)
    if (at) placeAssetsIn(dirOf(at.path), 'image', [t.id])
    // Under its OWN id, with its authored sampling: everything that names the id draws it again.
    tm.addTextureFromFile(file, toTextureConfig(t.settings), t.id)
  }
  let n = 0
  if (download.kind === 'hdri') {
    // A sky's faces were cut from the panorama, and its 2:1 panorama made from it: so cut and make them again.
    const faces = g.textures.filter(t => CUBE_FACES.includes(t.provenance?.part as (typeof CUBE_FACES)[number]))
    if (faces.length) {
      const cube = await convertHdriToCube(download.file, { exposureEv: download.exposureEv })
      for (const t of faces) {
        const face = CUBE_FACES.indexOf(t.provenance?.part as (typeof CUBE_FACES)[number])
        register(t, await facePng(cube.faces[face], cube.size, `${t.id}.png`))
        n++
      }
    }
    const panoramas = g.textures.filter(t => t.provenance?.part === 'panorama')
    if (panoramas.length) {
      const pano = await convertHdriToPanorama(download.file, { exposureEv: download.exposureEv })
      for (const t of panoramas) { register(t, await rgbaPng(pano.pixels, pano.width, pano.height, `${t.id}.png`)); n++ }
    }
    return n
  }
  for (const t of g.textures) {
    const file = fileForTexture(t, download)
    if (!file) { Logger.warn(`"${t.id}" is not in ${g.sourceName}'s download of "${g.name}"`, 'Asset sources'); continue }
    register(t, file)
    n++
  }
  return n
}

/**
 * The downloaded textures this project has lost the bytes of, grouped by download. Re-read whenever the texture
 * library changes or a texture is (re)registered.
 */
export function useMissingSourceTextures(): MissingSourceGroup[] {
  const { textures, eventEmitter } = useCleoEngine()
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const bump = () => setTick(n => n + 1)
    eventEmitter.on('TEXTURES_CHANGED', bump)
    return () => { eventEmitter.off('TEXTURES_CHANGED', bump) }
  }, [eventEmitter])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => missingSourceTextures(textures, textureHasBytes), [textures, tick])
}

/** `restoreSourceTextures` bound to the engine's event bus. */
export function useSourceRepair(): (groups: readonly MissingSourceGroup[]) => Promise<number> {
  const { eventEmitter } = useCleoEngine()
  return useCallback((groups: readonly MissingSourceGroup[]) => restoreSourceTextures(groups, e => eventEmitter.emit(e)), [eventEmitter])
}
