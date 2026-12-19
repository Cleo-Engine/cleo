// Video assets (`.video`): a movie file the project plays, on a Video node, a Video Screen or a UI Video. The record the
// explorer and the libraries hold is small: a name, a poster frame, where it came from, what its import read of it
// (size, length, frame rate, codecs) and its captions. The file itself is kept as it came, one Blob in the scan store
// (scanStore.ts, kind 'video'), never read whole: a `<video>` element plays it through an object URL over that Blob
// (videoSources.ts), reading what it needs as it plays.
//
// The record never carries the file, so a library save, a JSON clone or an undo snapshot never touches it.

/** What an import read of a video file: its picture, its length, its codecs and whether this browser can play it. */
export interface VideoSummary {
  /** Displayed size in pixels, after the container's rotation. */
  width: number
  height: number
  /** Seconds. */
  duration: number
  /** The container's average frame rate. */
  fps: number
  /** The video codec, as mediabunny names it: 'avc', 'hevc', 'vp8', 'vp9', 'av1', 'prores', or '' when unknown. */
  codec: string
  hasAudio: boolean
  /** The sound's codec ('aac', 'opus', ...), when it has sound. */
  audioCodec?: string | null
  /** Whether the browser that imported it could decode its picture (WebCodecs). */
  canDecode: boolean
  /** Clockwise degrees the container asks the picture to be turned (0, 90, 180, 270). */
  rotation: number
}

export interface VideoAsset {
  id: string
  name: string
  /** A small frame from near its start, as a data URL. */
  thumbnail?: string | null
  /** The file it was imported from; `format` is its MIME type. */
  source?: { file: string; format: string; bytes: number }
  summary: VideoSummary
  /** The stored file's size in bytes. */
  bytes: number
  /** Its captions as WebVTT text (an `.srt` is converted on the way in). Absent: none. */
  captions?: string
}

/** The file extensions a video import takes. `.webm` is shared with audio: only one with a picture is a video. */
export const VIDEO_EXTS = ['.mp4', '.m4v', '.mov', '.webm', '.mkv'] as const

/** The extensions a captions file is read from. */
export const CAPTION_EXTS = ['.vtt', '.srt'] as const

/**
 * The video codecs every browser Cleo runs in plays: H.264, VP8, VP9 and AV1. HEVC plays only where the device has a
 * decoder for it, ProRes almost nowhere.
 */
export const PORTABLE_VIDEO_CODECS: readonly string[] = ['avc', 'vp8', 'vp9', 'av1']

function extOf(name: string): string {
  const i = name.lastIndexOf('.')
  return i < 0 ? '' : name.slice(i).toLowerCase()
}

/** Whether `name` has a video extension (a `.webm` may still be sound only: see uploadRouter's videoFilesOf). */
export function isVideoFileName(name: string): boolean {
  return (VIDEO_EXTS as readonly string[]).includes(extOf(name))
}

/** Whether `name` is a captions file (WebVTT or SubRip). */
export function isCaptionFileName(name: string): boolean {
  return (CAPTION_EXTS as readonly string[]).includes(extOf(name))
}

/** The MIME type a file of this name is played as, when the browser gave the file none. */
export function videoMimeOf(name: string): string {
  switch (extOf(name)) {
    case '.webm': return 'video/webm'
    case '.mov': return 'video/quicktime'
    case '.mkv': return 'video/x-matroska'
    default: return 'video/mp4'
  }
}

/** A codec as people know it: "H.264", "VP9", "AAC". Unknown names come back as they are. */
export function codecLabel(codec: string | null | undefined): string {
  switch (codec) {
    case 'avc': return 'H.264'
    case 'hevc': return 'HEVC'
    case 'vp8': return 'VP8'
    case 'vp9': return 'VP9'
    case 'av1': return 'AV1'
    case 'prores': return 'ProRes'
    case 'aac': return 'AAC'
    case 'opus': return 'Opus'
    case 'mp3': return 'MP3'
    case 'vorbis': return 'Vorbis'
    case 'flac': return 'FLAC'
    case 'ac3': return 'AC-3'
    case 'eac3': return 'E-AC-3'
    default: return codec ? codec : 'unknown'
  }
}

/** A length as a clock reads: "0:07", "1:23", "1:02:03". */
export function formatVideoLength(seconds: number): string {
  const s = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0))
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60
  const mm = h ? String(m).padStart(2, '0') : String(m)
  return `${h ? `${h}:` : ''}${mm}:${String(sec).padStart(2, '0')}`
}

/** A frame rate as it is usually written: "30", "29.97", "23.976". */
export function formatFrameRate(fps: number): string {
  return String(+(Number.isFinite(fps) ? fps : 0).toFixed(3))
}

/** One line about a video: "1920 × 1080, 1:23, 30 fps, H.264, sound (AAC)". */
export function videoSummaryLine(s: VideoSummary): string {
  const sound = s.hasAudio ? `sound${s.audioCodec ? ` (${codecLabel(s.audioCodec)})` : ''}` : 'no sound'
  return `${s.width} × ${s.height}, ${formatVideoLength(s.duration)}, ${formatFrameRate(s.fps)} fps, ${codecLabel(s.codec)}, ${sound}`
}

/** The picture's width over its height (16:9 when the record does not say). */
export function videoAspect(s: Pick<VideoSummary, 'width' | 'height'> | null | undefined): number {
  return s && s.width > 0 && s.height > 0 ? s.width / s.height : 16 / 9
}

/**
 * Why a video may not play everywhere, or null when it should: its picture could not be decoded here, or its codec
 * is one only some devices decode (HEVC, ProRes).
 */
export function videoPlaybackWarning(s: Pick<VideoSummary, 'codec' | 'canDecode'>): string | null {
  if (!s.canDecode) return `this browser cannot decode its ${codecLabel(s.codec)} picture: re-encode it as H.264 (an ordinary .mp4) or VP9 (.webm)`
  if (!PORTABLE_VIDEO_CODECS.includes(s.codec)) return `its ${codecLabel(s.codec)} picture plays only where the device decodes it: H.264, VP8, VP9 and AV1 play everywhere`
  return null
}

/**
 * Captions text as WebVTT: a `.vtt` as it is, a SubRip (`.srt`) given the WebVTT header and its comma timestamps
 * written with a point. The cue numbers SubRip puts before each cue are kept: WebVTT reads them as cue names.
 */
export function captionsAsVtt(text: string): string {
  const body = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n')
  if (/^WEBVTT/.test(body)) return body
  const pointed = body.replace(/(\d{1,2}:\d{2}:\d{2}),(\d{1,3})/g, '$1.$2')
  return `WEBVTT\n\n${pointed.trimStart()}`
}
