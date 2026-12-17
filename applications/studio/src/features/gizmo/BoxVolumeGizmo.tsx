import { ExposureVolumeNode, GIVolumeNode, LightProbeNode, MIN_EXPOSURE_VOLUME_SIZE, MIN_FOG_VOLUME_SIZE, MIN_REVERB_ZONE_SIZE, MIN_SOUND_AREA_SIZE, MIN_WEATHER_VOLUME_SIZE, OcclusionVolumeNode, PointCloudNode, ReverbZoneNode, SoundNode, SplatNode, VolumetricFogNode, WeatherNode, type Node } from 'cleo';
import { VolumeScanNode } from 'cleo';
import BoxVolumeGizmoView, { type VolumeTarget } from '@cleo/app-kit/gizmo/BoxVolumeGizmo';
import { useCleoEngine } from '../EngineContext';
import { usePlayback } from '../PlaybackContext';
import { isLockedInCopy } from '../../utils/copyEditing';

/**
 * Studio's face handles for box VOLUME nodes — light probes, exposure and occlusion volumes — and for a scan's crop
 * box (a Point Cloud's or a Gaussian Splats node's, while its crop is on): app-kit's
 * context-free box gizmo (see its header), on the selected node when it is one, outside Play and outside
 * a template instance. Every change announces SCENE_CHANGED and BOX_VOLUME_EDITED.
 */

/** Announced on every change a handle makes, so an open inspector re-reads the size it shows. */
export const BOX_VOLUME_EDITED = 'BOX_VOLUME_EDITED';

/** The smallest side a crop box is dragged down to, in metres. */
const MIN_CROP_SIZE = 0.01;

/**
 * A scan's crop box as the handles edit it: its size and centre in the node's own frame, written back as the two
 * corners the node keeps (`cropMin`, `cropMax`).
 */
export function cropBoxTarget(node: PointCloudNode | SplatNode | VolumeScanNode): VolumeTarget {
  const size = (): [number, number, number] => [0, 1, 2].map(a => node.cropMax[a] - node.cropMin[a]) as [number, number, number];
  const centre = (): [number, number, number] => [0, 1, 2].map(a => (node.cropMax[a] + node.cropMin[a]) / 2) as [number, number, number];
  const set = (s: readonly number[], c: readonly number[]) => {
    node.cropMin = [c[0] - s[0] / 2, c[1] - s[1] / 2, c[2] - s[2] / 2];
    node.cropMax = [c[0] + s[0] / 2, c[1] + s[1] / 2, c[2] + s[2] / 2];
  };
  return {
    size, centre, minSize: MIN_CROP_SIZE, outline: true,
    setSize: s => set(s, centre()),
    setCentre: c => set(size(), c),
  };
}

/** What the handles edit on a node, or null when it is not a box volume (or an unbounded probe). */
export function boxVolumeTarget(node: Node | null | undefined): VolumeTarget | null {
  // A scan cropped to a box: the box, not the node, is what the handles move.
  if ((node instanceof PointCloudNode || node instanceof SplatNode) && node.cropEnabled) return cropBoxTarget(node);
  if (node instanceof VolumeScanNode && node.cropEnabled) return cropBoxTarget(node);
  if (node instanceof ExposureVolumeNode) {
    return { size: () => [...node.size] as [number, number, number], setSize: s => { node.size = s; }, minSize: MIN_EXPOSURE_VOLUME_SIZE };
  }
  // A reverb zone: fitted to a cave's mouth, a hall's walls.
  if (node instanceof ReverbZoneNode) {
    return { size: () => [...node.size] as [number, number, number], setSize: s => { node.size = s; }, minSize: MIN_REVERB_ZONE_SIZE };
  }
  // An ambient sound's area: a forest's birdsong over the forest, a room's tone in the room. The whole scene's has none.
  if (node instanceof SoundNode && node.bounded) {
    return { size: () => [...node.areaSize] as [number, number, number], setSize: s => { node.areaSize = s; }, minSize: MIN_SOUND_AREA_SIZE };
  }
  // A GI volume: grown past a room's walls, or over a street.
  if (node instanceof GIVolumeNode) {
    return { size: () => [...node.size] as [number, number, number], setSize: s => { node.size = s; }, minSize: 0.01 };
  }
  // A bank of fog: dragged out over the pond, down into a valley floor, in to a room's walls.
  if (node instanceof VolumetricFogNode) {
    return { size: () => [...node.size] as [number, number, number], setSize: s => { node.size = s; }, minSize: MIN_FOG_VOLUME_SIZE };
  }
  // Rain or snow over part of the map. An unbounded one (size [0, 0, 0]) covers the scene: no box to grab.
  if (node instanceof WeatherNode && node.bounded) {
    return { size: () => [...node.size] as [number, number, number], setSize: s => { node.size = s; }, minSize: MIN_WEATHER_VOLUME_SIZE };
  }
  // Fitted to a room's interior by dragging its faces in to the walls.
  if (node instanceof OcclusionVolumeNode) {
    return { size: () => [...node.size] as [number, number, number], setSize: s => { node.size = s; }, minSize: 0.01 };
  }
  // An unbounded probe (any side 0) has no box to grab: it covers the whole scene.
  if (node instanceof LightProbeNode && node.bounded) {
    return { size: () => [...node.size] as [number, number, number], setSize: s => { node.size = s; }, minSize: 0.01 };
  }
  return null;
}

interface Props {
  selectedNodeId: string | null;
  viewportRef: React.RefObject<HTMLDivElement>;
}

export default function BoxVolumeGizmo({ selectedNodeId, viewportRef }: Props) {
  const { instance, editorScene, eventEmitter, editorMode } = useCleoEngine();
  const { isPlayMode } = usePlayback();

  const node = selectedNodeId && editorScene ? editorScene.getNodeById(selectedNodeId) ?? null : null;
  const readOnly = editorMode === 'scene' && !!node && isLockedInCopy(node);
  const target = boxVolumeTarget(node);

  return <BoxVolumeGizmoView instance={instance} bus={eventEmitter} node={node} target={target}
                             active={!!node && !isPlayMode && !readOnly && !!target} viewportRef={viewportRef}
                             onEdited={n => {
                               eventEmitter.emit('SCENE_CHANGED', { kind: 'environment', node: n });
                               eventEmitter.emit(BOX_VOLUME_EDITED, { nodeId: n.id });
                             }} />;
}
