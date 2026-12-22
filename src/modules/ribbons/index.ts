// The lines, trails and shapes feature (catalog id `ribbons`): the Line, Trail and Shape 2D nodes, and the pass that
// draws them (render/ribbons.ts) among a 3D scene's transparents and a 2D scene's sprites.
// Installed by the full engine (src/modules/all.ts); a published application built with it loads it as a chunk of its own
// (src/modules/loaders.ts).
import type { FeatureModule } from "../../core/features/registry";
import { LineNode } from "../../core/scene/nodes/lineNode";
import { TrailNode } from "../../core/scene/nodes/trailNode";
import { DrawnShape2DNode } from "../../core/scene/nodes/drawnShape2DNode";
import { RibbonPasses } from "../../graphics/render/ribbons";
import { RENDER_FACTORY } from "../../graphics/render/featureSubsystems";
import * as api from "./api";

export * from "./api";

const feature: FeatureModule = {
    id: 'ribbons',
    api,
    install(reg) {
        reg.nodeType('line', (parent, json) => LineNode.parse(parent, json));
        reg.nodeType('trail', (parent, json) => TrailNode.parse(parent, json));
        reg.nodeType('shape2D', (parent, json) => DrawnShape2DNode.parse(parent, json));
        reg.factory(RENDER_FACTORY.ribbons, (...a: ConstructorParameters<typeof RibbonPasses>) => new RibbonPasses(...a));
    },
};

export default feature;
