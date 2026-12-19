// Scan assets: a Point Cloud (`.pointcloud`) and a Gaussian Splats capture (`.splats`). The record the explorer and
// the libraries hold is small -- a name, a thumbnail, where it came from and what it holds -- and the payload itself
// (an octree of points, a capture's splats: hundreds of megabytes) lives apart from it, in the scan store
// (scanStore.ts), read a part at a time by the node that shows it (engine core/assets/payloadSources.ts).
//
// The record never carries the payload, so a library save, a JSON clone or an undo snapshot never touches it.

/**
 * The kinds whose payload lives in the scan store, as the asset explorer names them (utils/vfs.ts AssetKind): the
 * three scans, and a video asset's file (utils/videoAssets.ts), which is kept there for the same reason, one big Blob
 * read a range at a time.
 */
export type ScanKind = 'pointCloud' | 'splats' | 'volumeScan' | 'video'

/** What an import learnt of a scan, for the explorer, the node's card and its hover card. */
export interface ScanSummary {
  /** Points, or splats. */
  count: number
  /** Local metres (Y up), after the origin was taken off. */
  bounds: { min: [number, number, number]; max: [number, number, number] }
  /** What was subtracted from every point (the file's own coordinates of the local origin, metres). */
  origin: [number, number, number]
  /** The coordinate reference system the file declared, as it declared it. */
  crs?: string
  /** Point clouds: what each point carries besides its position. */
  attributes?: { color: boolean; intensity: boolean; classification: boolean }
  /** Point clouds: points per classification code. */
  classes?: Record<string, number>
  /** Splats: the highest spherical harmonic degree kept. */
  shDegree?: number
  /** Octree nodes (point clouds) or parts (splats) in the payload. */
  parts: number
  /** Volume scans: voxels a side, millimetres between them, what made the scan, its unit and its labels. */
  volume?: { dims: [number, number, number]; spacing: [number, number, number]; modality: string; unit: string; labels: number; precision: 16 | 8 }
}

export interface ScanAsset {
  id: string
  name: string
  /** A small picture of it (the import's front view), as a data URL. */
  thumbnail?: string | null
  /** The file it was imported from. */
  source?: { file: string; format: string; bytes: number }
  summary: ScanSummary
  /** The payload's size in bytes, as stored. */
  bytes: number
}

/** What a drag of a scan asset carries: its id (one MIME per kind, so a drop knows which node to make). */
export const POINT_CLOUD_DRAG_MIME = 'text/cleo-point-cloud'
export const SPLATS_DRAG_MIME = 'text/cleo-splats'
export const VOLUME_SCAN_DRAG_MIME = 'text/cleo-volume-scan'

/**
 * The payload container magic of each kind (engine src/pointClouds/container.ts, src/splats/container.ts). None for a
 * video: its payload is the movie file as it came, not a container.
 */
export const SCAN_MAGIC: Readonly<Record<ScanKind, string>> = { pointCloud: 'CLEOPTS1', splats: 'CLEOSPL1', volumeScan: 'CLEOVOL1', video: '' }

/** The payload's file extension in a project folder (`Scans/<id><ext>`). */
export const SCAN_FILE_EXT: Readonly<Record<ScanKind, string>> = { pointCloud: '.cgpts', splats: '.cgspl', volumeScan: '.cgvol', video: '.cgvid' }

/** A readable size: "1.2 GB", "340 MB". */
export function formatBytes(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`
  if (bytes >= 1e3) return `${Math.round(bytes / 1e3)} kB`
  return `${bytes} B`
}

/** A readable count: "52.4 M", "840 k". */
export function formatCount(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)} G`
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)} M`
  if (n >= 1e4) return `${Math.round(n / 1e3)} k`
  return String(n)
}
