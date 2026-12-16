// The Point clouds feature (catalog id `pointClouds`): the Point Cloud node, scanned sites and surveys of millions of
// points streamed a node of their octree at a time (src/pointClouds), and the renderer's point passes. Installed by
// the full engine (src/modules/all.ts); a published application built with it loads it as a chunk of its own
// (src/modules/loaders.ts).
import type { FeatureModule } from "../../core/features/registry";
import { PointCloudNode } from "../../core/scene/nodes/pointCloudNode";
import { PointCloudPasses } from "../../graphics/render/pointClouds";
import { RENDER_FACTORY } from "../../graphics/render/featureSubsystems";
import * as api from "./api";

export * from "./api";

const feature: FeatureModule = {
    id: 'pointClouds',
    api,
    install(reg) {
        reg.nodeType('pointCloud', (parent, json) => PointCloudNode.parse(parent, json));
        reg.factory(RENDER_FACTORY.pointClouds, (...a: ConstructorParameters<typeof PointCloudPasses>) => new PointCloudPasses(...a));
    },
};

export default feature;
