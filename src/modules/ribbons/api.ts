// What the lines, trails and shapes feature adds to the engine API (scripts' `import { ... } from 'cleo'`, and the full
// barrel src/cleo.ts). The runtime barrel src/cleoCore.ts leaves these out: a published application loads the feature as
// a chunk.
export { RibbonNode } from "../../core/scene/nodes/ribbonNode";
export type { RibbonOptions, RibbonWidthUnits, RibbonFacing, RibbonTextureMode } from "../../core/scene/nodes/ribbonNode";
export { LineNode } from "../../core/scene/nodes/lineNode";
export type { LineOptions } from "../../core/scene/nodes/lineNode";
export { TrailNode } from "../../core/scene/nodes/trailNode";
export type { TrailOptions, TrailPoint, TrailShape } from "../../core/scene/nodes/trailNode";
export { TRAIL_PRESETS } from "../../core/scene/nodes/trailPresets";
export type { TrailPresetId } from "../../core/scene/nodes/trailPresets";
export { DrawnShape2DNode, DRAWN_SHAPE_2D_FORMS } from "../../core/scene/nodes/drawnShape2DNode";
export type { DrawnShape2DForm, DrawnShape2DOptions, DrawnShape2DSolid } from "../../core/scene/nodes/drawnShape2DNode";
export type { RibbonJoin, RibbonCap } from "../../core/ribbon";
