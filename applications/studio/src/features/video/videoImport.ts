import { useCallback, useRef } from 'react'
import { Logger, parseWebVtt } from 'cleo'
import type { InputVideoTrack } from 'mediabunny'
import { startTask, type StepStatus } from '@cleo/app-kit/feedback/progressStore'
import { toast } from '@cleo/app-kit/feedback/toastStore'
import { useAssetLibrary } from '../AssetLibraryContext'
import { cryptoRandomId } from '../../utils/ids'
import { putScan } from '../../utils/scanStore'
import { landingFolder, placeAssetsIn } from '../../utils/vfsPlacements'
import {
  captionsAsVtt, isCaptionFileName, isVideoFileName, videoMimeOf, videoPlaybackWarning, videoSummaryLine,
  type VideoAsset, type VideoSummary,
} from '../../utils/videoAssets'

// Video files into the project (docs/studio/video.md): .mp4, .m4v, .mov, .webm (one with a picture) and .mkv. Each
// file is read with mediabunny (Studio's movie writer's library, which reads as well) for what its headers say -- its
// size, rotation, length, codecs and frame rate, whether it has sound and whether this browser can decode it -- and one
// frame near its start, made small, for its poster. The file is then stored as it came, one Blob in the scan store
// (utils/scanStore.ts), beside a small record in the folder being browsed. Nothing is re-encoded and the file is never
// read whole: a `<video>` element plays it from there. A captions file (.vtt, .srt) dropped with it, named as it is,
// becomes its captions.
//
// On the main thread: only the headers and one frame are read.

/** How wide a video's poster frame is kept, pixels. */
const POSTER_WIDTH = 160

/** Rates a camera or an export writes, the NTSC ones exact (n·1000/1001). */
const STANDARD_RATES: readonly number[] = [12, 15, 24000 / 1001, 24, 25, 30000 / 1001, 30, 48, 50, 60000 / 1001, 60, 90, 100, 120000 / 1001, 120, 240]

/** A measured rate on the standard rate it is within 0.5% of, else itself (3 decimals). */
export function snapFrameRate(measured: number): number {
  if (!(measured > 0) || !Number.isFinite(measured)) return 30
  let best = measured, err = 0.005
  for (const r of STANDARD_RATES) {
    const e = Math.abs(measured - r) / r
    if (e < err) { err = e; best = r }
  }
  return best === measured ? Math.round(measured * 1000) / 1000 : best
}

/** What a video file was found to hold. */
export interface VideoProbe {
  summary: VideoSummary
  /** The container's MIME type, without its codecs. */
  mime: string
  /** The poster frame as a data URL, or null when no frame could be read. */
  thumbnail: string | null
}

/** Read what a video file holds: its headers, and one frame for its poster. Throws, in words, when it has no picture. */
export async function probeVideoFile(file: Blob, name: string): Promise<VideoProbe> {
  const { ALL_FORMATS, BlobSource, Input } = await import('mediabunny')
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
  try {
    const track = await input.getPrimaryVideoTrack().catch(() => null)
    if (!track) throw new Error('it has no video track a browser can read (try an .mp4 or a .webm)')
    const [codec, width, height, rotation, start, end, stats, audio, containerMime, canDecode] = await Promise.all([
      track.getCodec().catch(() => null),
      track.getDisplayWidth(), track.getDisplayHeight(), track.getRotation().catch(() => 0),
      track.getFirstTimestamp().catch(() => 0), track.computeDuration().catch(() => 0),
      // A sample of the packets is enough for the rate, and reads only the file's start.
      track.computePacketStats(240).catch(() => null),
      input.getPrimaryAudioTrack().catch(() => null),
      input.getMimeType().catch(() => ''),
      track.canDecode().catch(() => false),
    ])
    const audioCodec = audio ? await audio.getCodec().catch(() => null) : null
    const mime = (containerMime.split(';')[0].trim() || file.type || videoMimeOf(name)).replace(/^audio\//, 'video/')
    const summary: VideoSummary = {
      width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)),
      duration: Math.max(0, end - start),
      fps: snapFrameRate(stats?.averagePacketRate ?? 0),
      codec: codec ?? '',
      hasAudio: !!audio,
      audioCodec,
      canDecode,
      rotation,
    }
    const thumbnail = (canDecode ? await posterFromTrack(track, start, summary.duration).catch(() => null) : null)
      ?? await posterFromElement(file, mime, summary.duration).catch(() => null)
    return { summary, mime, thumbnail }
  } finally {
    input.dispose()
  }
}

/** A frame a tenth of the way in (at most a second), decoded with WebCodecs and drawn small. */
async function posterFromTrack(track: InputVideoTrack, start: number, duration: number): Promise<string | null> {
  const { CanvasSink } = await import('mediabunny')
  const sink = new CanvasSink(track, { width: POSTER_WIDTH, poolSize: 0 })
  const at = start + Math.min(1, duration * 0.1)
  const frame = (await sink.getCanvas(at)) ?? (await sink.getCanvas(start))
  return frame ? canvasDataUrl(frame.canvas) : null
}

/**
 * The same through a `<video>` element, for a picture WebCodecs does not decode but the page's own player might
 * (HEVC on some devices). Null where there is no page (a test), or when it cannot be seeked within a few seconds.
 */
async function posterFromElement(file: Blob, mime: string, duration: number): Promise<string | null> {
  if (typeof document === 'undefined') return null
  const url = URL.createObjectURL(file.type ? file : new Blob([file], { type: mime }))
  const video = document.createElement('video')
  try {
    video.muted = true
    video.playsInline = true
    video.preload = 'auto'
    const settle = (event: string) => new Promise<boolean>(resolve => {
      const timer = window.setTimeout(() => resolve(false), 8000)
      video.addEventListener(event, () => { window.clearTimeout(timer); resolve(true) }, { once: true })
      video.addEventListener('error', () => { window.clearTimeout(timer); resolve(false) }, { once: true })
    })
    const loaded = settle('loadeddata')
    video.src = url
    if (!(await loaded) || !video.videoWidth) return null
    const seeked = settle('seeked')
    video.currentTime = Math.min(1, duration * 0.1)
    if (!(await seeked)) return null
    const canvas = document.createElement('canvas')
    canvas.width = POSTER_WIDTH
    canvas.height = Math.max(1, Math.round(POSTER_WIDTH * video.videoHeight / video.videoWidth))
    canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height)
    return canvasDataUrl(canvas)
  } finally {
    video.removeAttribute('src')
    video.load()
    URL.revokeObjectURL(url)
  }
}

async function canvasDataUrl(canvas: HTMLCanvasElement | OffscreenCanvas): Promise<string | null> {
  if (typeof HTMLCanvasElement !== 'undefined' && canvas instanceof HTMLCanvasElement) return canvas.toDataURL('image/jpeg', 0.8)
  const blob = await (canvas as OffscreenCanvas).convertToBlob({ type: 'image/jpeg', quality: 0.8 })
  return new Promise<string | null>(resolve => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null)
    reader.onerror = () => resolve(null)
    reader.readAsDataURL(blob)
  })
}

/** A file name without its extension (and a captions file's language: `talk.en.vtt` is `talk`'s). */
function stemOf(name: string, captions = false): string {
  const base = name.slice(name.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '')
  return (captions ? base.replace(/\.[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/, '') : base).toLowerCase()
}

/**
 * Captions read from a `.vtt` or `.srt` file, as WebVTT text. Throws when the file holds no cue that can be read, so
 * a wrong file is not stored as empty captions.
 */
export async function readCaptionsFile(file: Blob & { name?: string }): Promise<string> {
  const vtt = captionsAsVtt(await file.text())
  if (!parseWebVtt(vtt).length) throw new Error(`${file.name ?? 'The file'} holds no captions that can be read (a WebVTT or SubRip file)`)
  return vtt
}

/** Where an import puts what it made. */
export interface VideoLibrary {
  addVideoAsset(asset: VideoAsset): void
}

/** Import `files` as videos; the ids of the assets made. */
export function useVideoImport(): (files: File[]) => Promise<string[]> {
  const library = useAssetLibrary()
  const latest = useRef(library)
  latest.current = library
  return useCallback((files: File[]) => runVideoImport(files, () => latest.current), [])
}

/**
 * Import the videos among `files` (and the captions files named as they are) into `folder` (the one being browsed by
 * default). Returns the ids of the assets made; a file that cannot be read is reported and skipped.
 */
export async function runVideoImport(files: File[], library: () => VideoLibrary, folder: () => string = landingFolder,
                                     name?: string): Promise<string[]> {
  const videos = files.filter(f => isVideoFileName(f.name))
  if (!videos.length) return []
  const captionFiles = files.filter(f => isCaptionFileName(f.name))
  const task = startTask({
    title: videos.length === 1 ? `Importing ${videos[0].name}` : `Importing ${videos.length} videos`,
    steps: videos.map(f => ({ name: f.name, status: 'pending' as StepStatus })),
    cancellable: true,
  })
  const made: string[] = []
  try {
    for (let i = 0; i < videos.length; i++) {
      const file = videos[i]
      if (task.cancelled) { task.setStep(i, { status: 'skipped', detail: 'Cancelled' }); continue }
      task.setStep(i, { status: 'running', detail: 'Reading', progress: 0.1 })
      try {
        const probe = await probeVideoFile(file, file.name)
        const warning = videoPlaybackWarning(probe.summary)
        if (warning) Logger.warn(`${file.name}: ${warning}`, 'Import')
        const caption = captionFiles.find(c => stemOf(c.name, true) === stemOf(file.name))
        let captions: string | undefined
        if (caption) {
          try { captions = await readCaptionsFile(caption) } catch (err) {
            Logger.warn(err instanceof Error ? err.message : String(err), 'Import')
          }
        }
        task.setStep(i, { status: 'running', detail: 'Saving', progress: 0.8 })
        const id = cryptoRandomId()
        // Kept with its type, which the `<video>` element and a published application play it as.
        const blob = file.type && file.type.startsWith('video/') ? file : new Blob([file], { type: probe.mime })
        await putScan(id, 'video', blob)
        const asset: VideoAsset = {
          id,
          name: (videos.length === 1 && name ? name : file.name.replace(/\.[^.]+$/, '')) || 'Video',
          thumbnail: probe.thumbnail,
          source: { file: file.name, format: blob.type || probe.mime, bytes: file.size },
          summary: probe.summary,
          bytes: blob.size,
          ...(captions ? { captions } : {}),
        }
        placeAssetsIn(folder(), 'video', [id])
        library().addVideoAsset(asset)
        made.push(id)
        task.setStep(i, { status: 'done', detail: `Video "${asset.name}"` })
        Logger.info(`Imported ${asset.name}: ${videoSummaryLine(asset.summary)}${captions ? ', with captions' : ''}`, 'Import')
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        task.setStep(i, { status: 'failed', error: message })
        toast.error(`Could not import ${file.name}: ${message}`)
        Logger.error(`Could not import ${file.name}: ${message}`, 'Import')
      }
    }
    return made
  } finally {
    task.finish()
  }
}
