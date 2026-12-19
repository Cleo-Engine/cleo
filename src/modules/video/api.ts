// What the video feature adds to the engine API (scripts' `import { ... } from 'cleo'`, and the full barrel
// src/cleo.ts). The runtime barrel src/cleoCore.ts leaves these out: a published application loads the feature as a
// chunk.
export { VideoNode, VIDEO_SHOW_IN, MIN_VIDEO_RATE, MAX_VIDEO_RATE } from "../../core/scene/nodes/videoNode";
export type { VideoNodeOptions, VideoPlayOptions, VideoShowIn } from "../../core/scene/nodes/videoNode";
export { UIVideoNode, UI_VIDEO_FITS } from "../../core/scene/nodes/ui/uiVideo";
export type { UIVideoFit } from "../../core/scene/nodes/ui/uiVideo";
export { playCutscene, cutscenePlaying, skipCutscene } from "../../video/cutscene";
export type { CutsceneOptions, CutsceneSkip, CutsceneResult } from "../../video/cutscene";
