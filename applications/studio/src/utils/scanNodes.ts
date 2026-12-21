// A scan dropped into a scene: a Point Cloud or Gaussian Splats node showing it. One place for the viewport's drop
// and the scene tree's, so both read a drag and make the node the same way.

import { PointCloudNode, SplatNode, VolumeScanNode, type Node } from 'cleo'
import { POINT_CLOUD_DRAG_MIME, SPLATS_DRAG_MIME, VOLUME_SCAN_DRAG_MIME, type ScanKind } from './scanAssets'

/** The drag MIMEs a scan asset travels under (assets/assetKinds.ts dragPayload). */
export const SCAN_DRAG_MIMES: readonly string[] = [POINT_CLOUD_DRAG_MIME, SPLATS_DRAG_MIME, VOLUME_SCAN_DRAG_MIME]

/** Whether a drag's types carry a scan asset. */
export const carriesScan = (types: readonly string[]): boolean => SCAN_DRAG_MIMES.some(m => types.includes(m))

/** The scan a drop carries, or null: which kind, and its asset id. */
export function scanOfDrop(data: Pick<DataTransfer, 'getData'>): { kind: ScanKind; id: string } | null {
  const pointCloud = data.getData(POINT_CLOUD_DRAG_MIME)
  if (pointCloud) return { kind: 'pointCloud', id: pointCloud }
  const splats = data.getData(SPLATS_DRAG_MIME)
  if (splats) return { kind: 'splats', id: splats }
  const volume = data.getData(VOLUME_SCAN_DRAG_MIME)
  return volume ? { kind: 'volumeScan', id: volume } : null
}

/**
 * The node that shows scan `id` of `kind`, named `name` (its asset's). It stays at its parent's origin: a scan keeps
 * the positions it was measured at, so where it was dropped says nothing about where it belongs.
 */
export function scanNodeFor(kind: ScanKind, id: string, name: string): Node {
  if (kind === 'pointCloud') {
    const node = new PointCloudNode(name)
    node.pointCloudId = id
    return node
  }
  if (kind === 'volumeScan') {
    const node = new VolumeScanNode(name)
    node.volumeId = id
    return node
  }
  const node = new SplatNode(name)
  node.splatsId = id
  return node
}

/** The crop box a new scan node starts with, before it is fitted to what it shows. */
const DEFAULT_CROP_MIN = [-10, -10, -10], DEFAULT_CROP_MAX = [10, 10, 10]

/** Whether `node`'s crop box is still the one it was made with. */
export function cropIsDefault(node: PointCloudNode | SplatNode | VolumeScanNode): boolean {
  return node.cropMin.every((v, a) => v === DEFAULT_CROP_MIN[a]) && node.cropMax.every((v, a) => v === DEFAULT_CROP_MAX[a])
}

/**
 * Fit `node`'s crop box to everything it shows (its asset's bounds, once its header is read). False when the bounds
 * are not known yet.
 */
export function fitCropToScan(node: PointCloudNode | SplatNode | VolumeScanNode): boolean {
  const bounds = node instanceof VolumeScanNode ? node.localBounds() : node.stream.header?.bounds
  if (!bounds) return false
  node.cropMin = [bounds.min[0], bounds.min[1], bounds.min[2]]
  node.cropMax = [bounds.max[0], bounds.max[1], bounds.max[2]]
  return true
}
