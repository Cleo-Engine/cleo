import { SOURCE_ASSET_KINDS, type SourceAssetKind } from './types'

// The drag of an asset-source card (the browser in an addon's dock tab) onto the viewport or the Assets explorer.
// The payload names the asset, not its files: the drop downloads it (useSourceIngest).
//
// A `dragover` handler cannot read a drag's data, only its types, so the kind rides as a type of its own
// (sourceKindMime): the viewport can tell a sky from a model before the drop.

export const SOURCE_ASSET_MIME = 'text/cleo-source-asset'

/**
 * The event the browser's place button sends, with a SourceDragPayload: EngineViewport brings the asset in and places
 * it as a drop in the middle of the view would (a material onto the selected model, a sky as the scene's).
 */
export const PLACE_SOURCE_ASSET = 'PLACE_SOURCE_ASSET'

/** The marker type saying which kind of source asset is being dragged. */
export function sourceKindMime(kind: SourceAssetKind): string {
  return `text/cleo-source-${kind}`
}

export interface SourceDragPayload {
  readonly sourceId: string
  readonly kind: SourceAssetKind
  readonly itemId: string
  /** The download to make (a resolution). */
  readonly variant: string
  /** Its name, for messages before the source has been asked. */
  readonly name: string
  /** A prefab's: which of its templates to place (SourcePrefabEntry.key), when not its primary one. */
  readonly entry?: string
}

/** Put `payload` on a drag. */
export function encodeSourceDrag(dt: DataTransfer, payload: SourceDragPayload): void {
  dt.setData(SOURCE_ASSET_MIME, JSON.stringify(payload))
  dt.setData(sourceKindMime(payload.kind), '1')
  dt.effectAllowed = 'copy'
}

/** The payload a drag carries, or null when it carries none (or a malformed one). */
export function decodeSourceDrag(dt: DataTransfer): SourceDragPayload | null {
  return parseSourcePayload(dt.getData(SOURCE_ASSET_MIME))
}

/** A payload from its JSON, checked field by field. */
export function parseSourcePayload(json: string): SourceDragPayload | null {
  if (!json) return null
  let raw: unknown
  try { raw = JSON.parse(json) } catch { return null }
  if (!raw || typeof raw !== 'object') return null
  const p = raw as Record<string, unknown>
  const str = (v: unknown) => typeof v === 'string' && v.length > 0 && v.length <= 256
  if (!str(p.sourceId) || !str(p.itemId) || !str(p.variant) || typeof p.name !== 'string') return null
  if (!(SOURCE_ASSET_KINDS as readonly unknown[]).includes(p.kind)) return null
  if (p.entry !== undefined && (p.kind !== 'prefab' || !str(p.entry))) return null
  return {
    sourceId: p.sourceId as string, kind: p.kind as SourceAssetKind, itemId: p.itemId as string, variant: p.variant as string,
    name: (p.name as string).slice(0, 256), ...(p.entry !== undefined ? { entry: p.entry as string } : {}),
  }
}

/** Whether a drag's types say it carries a source asset. */
export function isSourceDrag(types: readonly string[]): boolean {
  return types.includes(SOURCE_ASSET_MIME)
}

/** The kind of source asset a drag carries, from its types alone (for dragover). */
export function draggedSourceKind(types: readonly string[]): SourceAssetKind | null {
  for (const kind of SOURCE_ASSET_KINDS) if (types.includes(sourceKindMime(kind))) return kind
  return null
}
