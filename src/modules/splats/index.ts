// The Gaussian splats feature (catalog id `splats`): the Gaussian Splats node, captured places drawn as millions of
// soft, view-dependent splats (src/splats), sorted far to near off the main thread, and the renderer's splat pass.
// Installed by the full engine (src/modules/all.ts); a published application built with it loads it as a chunk of its own
// (src/modules/loaders.ts).
import type { FeatureModule } from "../../core/features/registry";
import { SplatNode } from "../../core/scene/nodes/splatNode";
import { SplatPasses } from "../../graphics/render/splats";
import { RENDER_FACTORY } from "../../graphics/render/featureSubsystems";
import * as api from "./api";

export * from "./api";

const feature: FeatureModule = {
    id: 'splats',
    api,
    install(reg) {
        reg.nodeType('splats', (parent, json) => SplatNode.parse(parent, json));
        reg.factory(RENDER_FACTORY.splats, (...a: ConstructorParameters<typeof SplatPasses>) => new SplatPasses(...a));
    },
};

export default feature;
