// Where a published application's videos play from: each lies in data.bin, stored as its file (features/publish/
// pack.ts), and a <video> needs a URL of a file of its own that it can read by range as it plays and seeks. Which URL
// depends on how data.bin is read (player/dataBinSource.ts):
//
//   blob    Play in window: a slice of the stored Blob (nothing read until the video asks).
//   buffer  data.bin is in memory already: a Blob over that part of it.
//   range, packs
//           cleo-media/<length>/<name>?parts=<url>@<offset>-<length>,…: the video as the stretches of data.bin, or of
//           the pack files a packed data.bin keeps its data in (a long video is cut across several), that it lies in.
//           The desktop application's protocol (appProtocol.js) answers it by range; a web build's media worker
//           (features/publish/mediaWorker.ts) reads the parts by range for it. Where the worker cannot run (a page not
//           served over HTTPS or localhost, a browser without service workers), the video is read whole first.
//
// The engine asks by video id (core/assets/videoSources.ts) and gets the URL and the captions the pack carries.

import { Logger, parseWebVtt, setVideoSourceResolver } from 'cleo'
import type { PackManifest, PackedVideo } from '../features/publish/pack'
import type { AppContentSource } from './appContent'
import type { DataBinSource } from './dataBinSource'
import { MEDIA_PATH, MEDIA_WORKER_FILE } from './mediaWorkerFile'

/** How long the media worker may take to take the page over before videos are read whole instead. */
const WORKER_WAIT_MS = 4000

let worker: Promise<boolean> | null = null

/** Have the media worker answer this page's media requests: true once it does, false where it cannot. */
function mediaWorker(): Promise<boolean> {
  return worker ??= (async () => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator) || !isSecureContext) return false
    try {
      const sw = navigator.serviceWorker
      const registration = await sw.register(MEDIA_WORKER_FILE, { scope: './' })
      if (sw.controller) return true
      const taken = new Promise<boolean>(resolve => {
        const timer = setTimeout(() => resolve(false), WORKER_WAIT_MS)
        sw.addEventListener('controllerchange', () => { clearTimeout(timer); resolve(true) }, { once: true })
      })
      // A worker already running from an earlier visit takes a page only when asked (a reload that skipped it).
      const ready = await sw.ready
      ready.active?.postMessage('cleo-media:claim')
      registration.active?.postMessage('cleo-media:claim')
      return await taken
    } catch (e) {
      Logger.warn(`Videos are read whole before they play: the media worker could not start (${(e as Error)?.message ?? e})`, 'Video')
      return false
    }
  })()
}

/** A file name for the URL's last segment, by the video's type (what some browsers sniff the container by). */
function fileNameOf(video: PackedVideo): string {
  const ext = video.mime.includes('webm') ? 'webm' : video.mime.includes('quicktime') ? 'mov' : video.mime.includes('matroska') ? 'mkv' : 'mp4'
  return `${encodeURIComponent(video.id)}.${ext}`
}

/** `video` read whole out of `source` into a Blob of its own: what plays everywhere, once it has all arrived. */
async function wholeUrl(source: DataBinSource, blobStart: number, video: PackedVideo): Promise<string> {
  return URL.createObjectURL(await source.readBlob(blobStart + video.o, video.l, video.mime))
}

/**
 * The URL `video` plays from, read out of `source` (whose chunks start at `blobStart`), and for a URL read by range,
 * the whole read to fall back on: a browser that will not play a video through the media worker (WebKit's media
 * stack refuses the worker's answers), or a desktop application whose data.bin is still inside its archive.
 */
async function videoUrl(source: DataBinSource, blobStart: number, video: PackedVideo): Promise<{ url: string; ranged: boolean }> {
  const o = blobStart + video.o
  const type = encodeURIComponent(video.mime)
  // Where the video's bytes are as files read by range: one stretch of data.bin, or of one or more pack files.
  const parts = (source.kind === 'range' || source.kind === 'packs') ? source.partsOf?.(o, video.l) : undefined
  if (parts?.length) {
    // The desktop protocol and the web's media worker both serve the parts as one file of the video's own.
    const list = parts.map(p => `${encodeURIComponent(new URL(p.url, location.href).href)}@${p.o}-${p.l}`).join(',')
    const media = `${MEDIA_PATH}/${video.l}/${fileNameOf(video)}?parts=${list}&type=${type}`
    if (location.protocol === 'app:') return { url: media, ranged: true }
    if (await mediaWorker()) return { url: media, ranged: true }
  }
  return { url: await wholeUrl(source, blobStart, video), ranged: false }
}

/** Let the engine play the application's videos (Video and UI Video nodes, cutscenes) from data.bin. */
export function installVideoSources(at: AppContentSource, data: PackManifest): void {
  const videos = new Map((data.videos ?? []).map(v => [v.id, v]))
  const urls = new Map<string, Promise<{ url: string; ranged: boolean }>>()
  setVideoSourceResolver(async id => {
    const video = videos.get(id)
    if (!video) return null
    let found = urls.get(id)
    if (!found) { found = videoUrl(at.source, at.header.blobStart, video); urls.set(id, found) }
    const { url, ranged } = await found
    const fallback = ranged ? async () => {
      // From now on, every node of this video plays the whole read.
      const whole = wholeUrl(at.source, at.header.blobStart, video).then(u => ({ url: u, ranged: false }))
      urls.set(id, whole)
      return (await whole).url
    } : undefined
    return { url, ...(video.captions ? { captions: parseWebVtt(video.captions) } : {}), ...(fallback ? { fallback } : {}) }
  })
}
