// Where Studio's Video nodes play a video asset from: an object URL over the file the scan store keeps for it
// (scanStore.ts, kind 'video'), with the captions its record holds. The engine asks by id (engine
// core/assets/videoSources.ts setVideoSourceResolver) and keeps what it is told until it is reset; this module keeps
// one object URL per id, so every node playing a video shares it, and lets go of it when the file changes.
//
// The records come from the open project's library (EngineContext hands its live list to setVideoRecords), and the
// file from the open project's store, so the resolver follows the project as the scan resolvers do.

import { parseWebVtt, resetVideoSource, type ResolvedVideo } from 'cleo'
import type { VideoAsset } from './videoAssets'

let records: () => readonly VideoAsset[] = () => []
/** Object URLs handed out, by video asset id. */
const urls = new Map<string, string>()

/** Where the open project's video records are read from (null: none, as between projects). */
export function setVideoRecords(read: (() => readonly VideoAsset[]) | null): void {
  records = read ?? (() => [])
}

/** The open project's record of video `id`, if it has one. */
export function videoRecord(id: string): VideoAsset | undefined {
  return records().find(v => v.id === id)
}

/**
 * Let go of video `id`'s file (every video's, without an id): its object URL is revoked, and the engine asks again
 * the next time a node plays it. Called when the file is replaced or deleted, and when a project closes.
 */
export function forgetVideoFile(id?: string): void {
  if (id === undefined) {
    for (const url of urls.values()) URL.revokeObjectURL(url)
    urls.clear()
  } else {
    const url = urls.get(id)
    if (url) URL.revokeObjectURL(url)
    urls.delete(id)
  }
  resetVideoSource(id)
}

/**
 * Video `id`'s captions changed: the engine asks again, and gets the same URL with the new captions. The URL is kept,
 * so a video playing it is not cut off.
 */
export function videoCaptionsChanged(id: string): void {
  resetVideoSource(id)
}

/**
 * The ids among `next` whose captions differ from `prev`'s, and those `prev` had that `next` does not: what a library
 * change asks the engine to resolve again. A video new to the list with captions counts: a node may have asked for it
 * before the library was read, and been told it had none.
 */
export function changedVideoCaptions(prev: readonly VideoAsset[], next: readonly VideoAsset[]): string[] {
  const before = new Map(prev.map(v => [v.id, v.captions ?? '']))
  const out: string[] = []
  for (const v of next) if ((before.get(v.id) ?? '') !== (v.captions ?? '')) out.push(v.id)
  const now = new Set(next.map(v => v.id))
  for (const id of before.keys()) if (!now.has(id)) out.push(id)
  return out
}

/**
 * Video `id` as the engine plays it: an object URL over its stored file (typed as its record says when the stored
 * Blob carries no type, as one read back from a bundle or a project folder does) and its captions. Null when the
 * open project has no file for it.
 */
export async function resolveStudioVideo(id: string, readFile: (id: string) => Promise<Blob | null>): Promise<ResolvedVideo | null> {
  const record = videoRecord(id)
  let url = urls.get(id)
  if (!url) {
    const blob = await readFile(id)
    if (!blob) return null
    // Asked twice at once: the first one's URL stands.
    url = urls.get(id)
    if (!url) {
      const typed = blob.type || !record?.source?.format ? blob : new Blob([blob], { type: record.source.format })
      url = URL.createObjectURL(typed)
      urls.set(id, url)
    }
  }
  const captions = record?.captions ? parseWebVtt(record.captions) : undefined
  return { url, ...(captions?.length ? { captions } : {}) }
}
