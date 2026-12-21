// The video feature (catalog id `video`): the Video node (a video asset's picture as a texture, its sound through the
// mixer), the UI Video node (a video in a box of the UI) and cutscenes over the whole application (src/video).
// Installed by the full engine (src/modules/all.ts); a published application built with it loads it as a chunk of its
// own (src/modules/loaders.ts).
import type { FeatureModule } from "../../core/features/registry";
import { VideoNode } from "../../core/scene/nodes/videoNode";
import { UIVideoNode } from "../../core/scene/nodes/ui/uiVideo";
import * as api from "./api";

export * from "./api";

const feature: FeatureModule = {
    id: 'video',
    api,
    install(reg) {
        reg.nodeType('video', (parent, json) => VideoNode.parse(parent, json));
        reg.nodeType('uiVideo', (parent, json) => UIVideoNode.parse(parent, json));
    },
};

export default feature;
