// What the CAD & BIM models feature adds to the engine API (scripts' `import { ... } from 'cleo'`, and the full barrel
// src/cleo.ts). The runtime barrel src/cleoCore.ts leaves these out: a published application loads the feature as a
// chunk.
export { ElementModelNode, ELEMENT_CHUNK_PREFIX } from "../../core/scene/nodes/elementModelNode";
export { ELEMENT_SHADINGS, ELEMENT_LOOK_DEFAULTS } from "../../core/scene/nodes/elementModelNode";
export type { ElementLook, ElementKeyBy, ElementShading } from "../../core/scene/nodes/elementModelNode";
export { encodeRanges, decodeRanges, parseElementTable, readElementModelData, elementProperty, elementPropertyUnit, elementAtIndex } from "../../elements/elementData";
export type { ElementTable, ElementModelData, ElementInfo, ElementProperties, ElementPropertyValue } from "../../elements/elementData";
export { encodeWords, decodeWords, ELEMENT_GROUP_COLUMNS } from "../../elements/elementData";
export type { ElementGroupColumn } from "../../elements/elementData";
export { batchElements, ElementBatcher, packColor, unpackColor } from "../../elements/batchElements";
export type { ElementPiece, ElementBatch, BatchOptions } from "../../elements/batchElements";
export { elementModelDataFromBatches } from "../../elements/fromBatches";
export { batchesOfElementData } from "../../elements/fromBatches";
export {
    writeElementFile, decodeElementBatch, decodeElementTable, decodeElementProperties, parseElementToc, elementTocLength,
    isElementFile, ELEMENT_FILE_EXTENSION, ELEMENT_FILE_HEAD,
} from "../../elements/elementFile";
export type { ElementFileToc, ElementFileBatch } from "../../elements/elementFile";
export type { BoundElementOptions } from "../../core/scene/boundAsset";
export { ImportIssues, importReportSummary, parseImportReport, IMPORT_ISSUE_EXAMPLES } from "../../elements/importReport";
export type { ImportReport, ImportIssue, ImportIssueLevel } from "../../elements/importReport";
export { elementAlignment, mapPointOf, parseElementGeoref } from "../../elements/georef";
export type { ElementGeoref, ElementAlignment, AlignmentSource } from "../../elements/georef";
export { parseIds, checkIds, idsValueMatches } from "../../elements/ids/ids";
export type { IdsDocument, IdsSpecification, IdsSpecificationResult, IdsFacet, IdsValue, IdsCardinality } from "../../elements/ids/ids";
