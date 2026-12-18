// The CAD & BIM models feature (catalog id `elements`): the Element Model node, a model of thousands of parts drawn
// as a few batches, each part coloured, hidden or highlighted on its own (src/elements). Installed by the full engine
// (src/modules/all.ts); a published application built with it loads it as a chunk of its own (src/modules/loaders.ts).
import type { FeatureModule } from "../../core/features/registry";
import { ElementModelNode } from "../../core/scene/nodes/elementModelNode";
import { ElementEdgePasses } from "../../graphics/render/elementEdges";
import { RENDER_FACTORY } from "../../graphics/render/featureSubsystems";
import * as api from "./api";

export * from "./api";

const feature: FeatureModule = {
    id: 'elements',
    api,
    install(reg) {
        reg.nodeType('elementModel', (parent, json) => ElementModelNode.parse(parent, json));
        reg.factory(RENDER_FACTORY.elementEdges, (...a: ConstructorParameters<typeof ElementEdgePasses>) => new ElementEdgePasses(...a));
    },
};

export default feature;
