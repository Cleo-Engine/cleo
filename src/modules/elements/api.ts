// What the CAD & BIM models feature adds to the engine API (scripts' `import { ... } from 'cleo'`, and the full barrel
// src/cleo.ts). The runtime barrel src/cleoCore.ts leaves these out: a published application loads the feature as a
// chunk.
export { ElementModelNode, ELEMENT_CHUNK_PREFIX } from "../../core/scene/nodes/elementModelNode";
export { ELEMENT_SHADINGS, ELEMENT_LOOK_DEFAULTS } from "../../core/scene/nodes/elementModelNode";
export type { ElementLook, ElementKeyBy, ElementShading } from "../../core/scene/nodes/elementModelNode";
export { encodeRanges, decodeRanges, parseElementTable, elementProperty, elementAtIndex } from "../../elements/elementData";
export type { ElementTable, ElementModelData, ElementInfo, ElementProperties, ElementPropertyValue } from "../../elements/elementData";
