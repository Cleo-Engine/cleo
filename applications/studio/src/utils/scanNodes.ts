// A scan dropped into a scene: a Point Cloud or Gaussian Splats node showing it. One place for the viewport's drop
// and the scene tree's, so both read a drag and make the node the same way.

import { PointCloudNode, SplatNode, type Node } from 'cleo'
import { POINT_CLOUD_DRAG_MIME, SPLATS_DRAG_MIME, type ScanKind } from './scanAssets'

/** The drag MIMEs a scan asset travels under (assets/assetKinds.ts dragPayload). */
export const SCAN_DRAG_MIMES: readonly string[] = [POINT_CLOUD_DRAG_MIME, SPLATS_DRAG_MIME]

/** Whether a drag's types carry a scan asset. */
export const carriesScan = (types: readonly string[]): boolean => SCAN_DRAG_MIMES.some(m => types.includes(m))

/** The scan a drop carries, or null: which kind, and its asset id. */
export function scanOfDrop(data: Pick<DataTransfer, 'getData'>): { kind: ScanKind; id: string } | null {
  const pointCloud = data.getData(POINT_CLOUD_DRAG_MIME)
  if (pointCloud) return { kind: 'pointCloud', id: pointCloud }
  const splats = data.getData(SPLATS_DRAG_MIME)
  return splats ? { kind: 'splats', id: splats } : null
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
  const node = new SplatNode(name)
  node.splatsId = id
  return node
}
