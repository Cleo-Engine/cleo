// What the 2D physics feature adds to the engine API (scripts' `import { ... } from 'cleo'`, and the full barrel
// src/cleo.ts). The runtime barrel src/cleoCore.ts leaves these out: a published game loads the feature as a chunk.
export { CharacterBody2DNode } from "../../core/scene/nodes/characterBody2DNode";
export { Body2DNode } from "../../core/scene/nodes/body2DNode";
export type { Body2DKind } from "../../core/scene/nodes/body2DNode";
export { World2D } from "../../physics2d/world2d";
// What a tile is to the 2D physics (Tilemap.collision2DAt): Studio's tile collision overlay draws by it.
export { TILE_NONE, TILE_SOLID, TILE_ONE_WAY, TILE_SLOPE } from "../../physics2d/types";
export type { TileKind } from "../../physics2d/types";
