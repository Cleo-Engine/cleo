import type { Node } from 'cleo'
import { videoAspect, type VideoAsset } from '../../utils/videoAssets'
import { uiVideoFor, videoScreenFor } from './videoNodes'

// What a video dragged from the Assets panel makes where it is dropped: in the world a Video Screen of the video's
// shape, named after it; into a UI (on a UI element in the scene tree, or the viewport in UI mode) a UI Video playing
// it. The viewport and the scene tree place what this makes, each as it places its other drops.

/** The node a dropped video makes: a UI Video when it goes into a UI, else a Video Screen as wide as the video is. */
export function nodeForDroppedVideo(asset: VideoAsset, intoUi: boolean): Node {
  return intoUi ? uiVideoFor(asset.id, asset.name) : videoScreenFor(asset.id, asset.name, videoAspect(asset.summary))
}
