import { normalizeFolder } from '../../utils/vfsPlacements'
import type { SourceAssetKind } from './types'

// Where an asset-source download lands in the Assets explorer when nothing asked for a folder (a viewport drop, the
// browser's Add button): `/<Source>/<Models|Materials|HDRIs>/<Name>`, the way Unreal's Fab and Megascans keep
// theirs under one folder per source. A drop on the explorer lands in the folder dropped on instead.

// A prefab installs under /Prefabs/<its folder> wherever it is dropped (features/prefabs): its scripts import each other
// by those paths. Listed for completeness; never used as a download folder.
export const KIND_FOLDER: Record<SourceAssetKind, string> = { model: 'Models', material: 'Materials', hdri: 'HDRIs', prefab: 'Prefabs' }

/** A name as one explorer folder segment. */
export function folderSegment(name: string): string {
  return name.replace(/[\\/]+/g, '-').replace(/\s+/g, ' ').trim() || 'Untitled'
}

/** Where a download lands by default. */
export function defaultIngestFolder(sourceName: string, kind: SourceAssetKind, name: string): string {
  return normalizeFolder(`/${folderSegment(sourceName)}/${KIND_FOLDER[kind]}/${folderSegment(name)}`)
}
