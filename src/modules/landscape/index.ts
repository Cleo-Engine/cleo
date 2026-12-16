// The Landscape feature (catalog id `landscape`): sculpted terrain with painted layers and its scattered foliage,
// which draws through the Foliage & instancing feature's renderer (src/modules/instancing), so it depends on that.
// Installed by the full engine (src/modules/all.ts); a published application built with it loads it as a chunk of its
// own (src/modules/loaders.ts).
import type { FeatureModule } from "../../core/features/registry";
import { K } from "../../core/scene/sceneKinds";
import { LandscapeNode } from "../../core/scene/nodes/landscapeNode";
import * as api from "./api";

export * from "./api";

const feature: FeatureModule = {
    id: 'landscape',
    dependsOn: ['instancing'],
    api,
    install(reg) {
        reg.nodeType('landscape', (parent, json) => LandscapeNode.parse(parent, json));
        reg.nodeKind(LandscapeNode, K.LANDSCAPE);
    },
};

export default feature;
