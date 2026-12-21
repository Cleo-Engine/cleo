// The Foliage & instancing feature (catalog id `instancing`): the foliage renderer (its passes, GPU culling,
// interaction and octahedral impostors) and the Instanced Model node that draws hand-placed props through it. A
// landscape's plants draw through it too, so Landscape depends on it. Installed by the full engine
// (src/modules/all.ts); a published application built with it loads it as a chunk of its own (src/modules/loaders.ts).
import type { FeatureModule } from "../../core/features/registry";
import { InstancedModelNode } from "../../core/scene/nodes/instancedModelNode";
import { FoliagePasses } from "../../graphics/render/foliage";
import { RENDER_FACTORY } from "../../graphics/render/featureSubsystems";
import * as api from "./api";

export * from "./api";

const feature: FeatureModule = {
    id: 'instancing',
    api,
    install(reg) {
        // No kind bit (all are taken): the scene files these by type (Scene._filterByType).
        reg.nodeType('instancedModel', (parent, json) => InstancedModelNode.parse(parent, json));
        reg.factory(RENDER_FACTORY.foliage, (...a: ConstructorParameters<typeof FoliagePasses>) => new FoliagePasses(...a));
    },
};

export default feature;
