import { MapTilesNode, type CameraNode, type Node, type Scene } from 'cleo'
import { pickedByIcon } from '../../utils/viewportPick'

// How far Studio's own camera sees over a Map Tiles node. It sees from 10 cm to 10 km, and a map goes on for up to 50 km
// round its place. Its Far then reaches past the map's edge, from far enough back to frame it whole; and its Near moves
// out as it climbs, since depth is told apart by the Near: at 10 cm, ridges 20 km away would show through each other.

/** Studio's camera without a map (createEmptyScene.ts). */
const NEAR = 0.1, FAR = 10000
/** The Near never comes closer than this share of the way to whatever is nearest, so nothing is ever cut. */
const NEAR_SHARE = 1 / 200
const MOST_NEAR = 100
/** Far enough to stand back until the whole map fits the view (viewport/frameNode.ts), as a multiple of its radius. */
const FRAMED_WHOLE = 5
/** Frames between two looks at what is near: the share above leaves room for the camera to move meanwhile. */
const EVERY = 10

export interface MapClip { near: number; far: number }

/** What the camera sees with `nearest` metres to the closest thing, a map `radius` metres round and its far edge `edge` metres away. */
export function mapClip(nearest: number, radius: number, edge: number): MapClip {
  // In steps of two, so a camera on the move does not change its projection every frame.
  const step = (v: number, round: (x: number) => number) => 2 ** round(Math.log2(v))
  const near = Math.max(0, nearest) * NEAR_SHARE
  return {
    near: near <= NEAR ? NEAR : Math.min(MOST_NEAR, Math.max(NEAR, step(near, Math.floor))),
    far: Math.max(FAR, radius * FRAMED_WHOLE, edge > radius * FRAMED_WHOLE ? step(edge, Math.ceil) : 0),
  }
}

const distance = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

/** Metres from `eye` to a map's ground under it, or to its box from beside it; 0 inside a box whose ground is not known. */
function groundDistance(map: MapTilesNode, eye: ArrayLike<number>): number {
  const at = map.toMap(eye)
  const ground = at && map.toScene(at.latitude, at.longitude)
  if (ground) return eye[1] > ground[1] ? distance(eye, ground) : 0
  const { min, max } = map.getBoundingBox()
  return Math.hypot(...[0, 1, 2].map(i => Math.max(min[i] - eye[i], 0, eye[i] - max[i])))
}

/** Metres from `eye` to the nearest thing the scene shows besides its maps, up to `most`. */
function nearestThing(scene: Scene, eye: ArrayLike<number>, most: number): number {
  let nearest = most
  for (const node of scene.nodes as Iterable<Node>) {
    if (node === scene.root || node.isEditorOwned || !node.visible || node instanceof MapTilesNode) continue
    if (pickedByIcon(node)) { nearest = Math.min(nearest, distance(eye, node.worldPosition)); continue }
    const sphere = node.getBoundingSphere()
    const d = distance(eye, sphere.center) - sphere.radius
    // A node with no size of its own may have no sphere to speak of.
    if (Number.isFinite(d)) nearest = Math.min(nearest, d)
  }
  return nearest
}

const fitted = new WeakMap<CameraNode, { wait: number; changed: boolean }>()

/** Fit Studio's camera to the maps of its scene: called each frame it is looked through, and given back as it was once no map is left. */
export function fitViewToMaps(scene: Scene, camera: CameraNode): void {
  let state = fitted.get(camera)
  if (!state) fitted.set(camera, state = { wait: 0, changed: false })
  if (state.wait-- > 0) return
  state.wait = EVERY - 1
  const eye = camera.worldPosition
  let far = 0, nearest = Infinity
  for (const node of scene.nodes as Iterable<Node>) {
    if (!(node instanceof MapTilesNode) || !node.visible) continue
    const { center, radius } = node.getBoundingSphere()
    nearest = Math.min(nearest, groundDistance(node, eye))
    // The sphere is round the map's square box: its radius is the circle's by the root of two.
    far = Math.max(far, mapClip(0, radius / Math.SQRT2, distance(eye, center) + radius).far)
  }
  if (far === 0 && !state.changed) return
  state.changed = far > 0
  // What else is near matters only once the ground is far enough away to move the Near at all.
  camera.camera.near = far > 0 && nearest * NEAR_SHARE > NEAR ? mapClip(nearestThing(scene, eye, nearest), 0, 0).near : NEAR
  camera.camera.far = far || FAR
}
