// The Joints feature (catalog id `joints`): the Joint node, joining a Collider's body to another's or to the world.
// Installed by the full engine (src/modules/all.ts); a published application built with it loads it as a chunk of its
// own (src/modules/loaders.ts). The joints themselves (pal/types.ts JointDescV2, physics/joint.ts) are the physics
// layer's.
import type { FeatureModule } from "../../core/features/registry";
import { JointNode } from "../../core/scene/nodes/jointNode";
import * as api from "./api";

export * from "./api";

const feature: FeatureModule = {
    id: 'joints',
    api,
    install(reg) {
        reg.nodeType('joint', (parent, json) => JointNode.parse(parent, json));
    },
};

export default feature;
