// The Map tiles feature (catalog id `mapTiles`): the Map Tiles node and the renderer's side that draws it
// (graphics/render/mapTiles.ts). Installed by the full engine (src/modules/all.ts); a published application built with it
// loads it as a chunk of its own (src/modules/loaders.ts). The project's own map sources arrive through the core
// (src/core/data/mapSourceConfig.ts), which the player fills from `config.data.maps` before the first scene.
import type { FeatureModule } from "../../core/features/registry";
import { MapTilesNode } from "../../core/scene/nodes/mapTilesNode";
import { MapTilesPasses } from "../../graphics/render/mapTiles";
import { RENDER_FACTORY } from "../../graphics/render/featureSubsystems";
import * as api from "./api";

export * from "./api";

const feature: FeatureModule = {
    id: 'mapTiles',
    api,
    install(reg) {
        reg.nodeType('mapTiles', (parent, json) => MapTilesNode.parse(parent, json));
        reg.factory(RENDER_FACTORY.mapTiles, (...a: ConstructorParameters<typeof MapTilesPasses>) => new MapTilesPasses(...a));
    },
};

export default feature;
