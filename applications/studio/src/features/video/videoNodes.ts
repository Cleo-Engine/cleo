// The nodes Studio makes for a video: a Video Screen (a quad that shows the video as its glow, with a Video under it
// that plays it, heard from the screen) and a UI Video. One place for the Add grid, a drop from the Assets panel and
// the agent's tools, so each makes them the same way.

import { Geometry, Material, Model, ModelNode, UIVideoNode, VideoNode, setEmissiveExposureWeight } from 'cleo'

/** What a drag of a video asset carries: its id. */
export const VIDEO_DRAG_MIME = 'text/cleo-video'

/** Whether a drag's types carry a video asset. */
export const carriesVideo = (types: readonly string[]): boolean => types.includes(VIDEO_DRAG_MIME)

/** The video asset a drop carries, or null. */
export function videoOfDrop(data: Pick<DataTransfer, 'getData'>): string | null {
  return data.getData(VIDEO_DRAG_MIME) || null
}

/** A Video Screen's height, metres: a living-room TV. Its width follows the video's shape. */
export const VIDEO_SCREEN_HEIGHT = 1

/**
 * A Video Screen: a quad `aspect` times as wide as it is tall, black and a little glossy, its emission the video's
 * picture (the Video under it shows itself there), its sound heard from it. `videoId` null: a screen to pick the video
 * for.
 *
 * Its glow takes none of the camera's exposure (exposure weight 0): the picture looks as it was filmed at noon and in
 * a cave alike, as a viewer's eye sees a screen. Weight 1 makes it a physical 1-unit luminance, which only a dark scene
 * shows as a screen.
 */
export function videoScreenFor(videoId: string | null, name = 'video screen', aspect = 16 / 9): ModelNode {
  const height = VIDEO_SCREEN_HEIGHT
  const width = height * (Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9)
  const material = Material.Default({ baseColor: [0, 0, 0], roughness: 0.3, emissiveFactor: [1, 1, 1], emissiveIntensity: 1 })
  setEmissiveExposureWeight(material, 0)
  const screen = new ModelNode(name, new Model(screenQuad(width, height), material))
  screen.addChild(new VideoNode('video', { videoId, showIn: 'emission', spatial: true, refDistance: 2, maxDistance: 30 }))
  return screen
}

/**
 * A quad facing +Z, `width` by `height`, its bottom edge on the node's origin: a screen dropped on the ground stands on
 * it, as a primitive's centre would sink it halfway in.
 */
function screenQuad(width: number, height: number): Geometry {
  const w = width / 2
  const quad: [number, number, number][] = [[-w, 0, 0], [w, 0, 0], [w, height, 0], [-w, height, 0]]
  const each = <T,>(v: T): T[] => [v, v, v, v]
  return new Geometry(quad, each<[number, number, number]>([0, 0, 1]), [[0, 0], [1, 0], [1, 1], [0, 1]],
    each<[number, number, number]>([1, 0, 0]), each<[number, number, number]>([0, 1, 0]), [0, 1, 2, 0, 2, 3])
}

/** A Video node alone: its picture a texture any material can name (`video:<id>`), its sound heard everywhere. */
export function videoNodeFor(videoId: string | null, name = 'video'): VideoNode {
  return new VideoNode(name, { videoId })
}

/** A UI Video: a video in a box of the UI, 16:9 at 320 pixels wide, filling it. */
export function uiVideoFor(videoId: string | null, name = 'video'): UIVideoNode {
  const node = new UIVideoNode(name)
  node.videoId = videoId
  return node
}
