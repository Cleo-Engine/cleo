// What the Map tiles feature adds to the engine API (scripts' `import { ... } from 'cleo'`, and the full barrel
// src/cleo.ts). The runtime barrel src/cleoCore.ts leaves these out: a published application loads the feature as a
// chunk.
export { MapTilesNode, MAP_COLOURS, MAX_MAP_RADIUS } from "../../core/scene/nodes/mapTilesNode";
export type { MapColours, MapCredit, MapTilesView } from "../../core/scene/nodes/mapTilesNode";
export {
    mapSources, mapSource, parseMapSourceDef, mapDate, mapSourceDated, mapTileUrl,
    OPEN_MAP_SOURCES, MAP_SOURCE_HOLDS, MAP_HEIGHT_ENCODINGS, MAP_TILE_ROWS,
} from "../../mapTiles/sources";
export type { MapSourceDef, MapSourceHolds, MapHeightEncoding, MapTileRows } from "../../mapTiles/sources";
export { MapFrame, MAX_MAP_LATITUDE } from "../../mapTiles/geo";
export type { MapPosition } from "../../mapTiles/geo";
