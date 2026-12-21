// What the Gaussian splats feature adds to the engine API (scripts' `import { ... } from 'cleo'`, and the full barrel
// src/cleo.ts). The runtime barrel src/cleoCore.ts leaves these out: a published application loads the feature as a chunk.
export { SplatNode } from "../../core/scene/nodes/splatNode";
export type { SplatView } from "../../core/scene/nodes/splatNode";
export { SplatStream, SPLATS_PAYLOAD } from "../../splats/stream";
export type { SplatNodeUpload } from "../../splats/stream";
export { SplatSorter, SPLAT_SORT_WORKER } from "../../splats/sorter";
export type { SorterSet } from "../../splats/sorter";
export { selectSplatNodes, projectedCell } from "../../splats/lod";
export type { SplatLodView, SplatLodOptions, SplatSelection } from "../../splats/lod";
export {
    SPLATS_MAGIC, SPLATS_VERSION, SPLAT_LEAF, SPLAT_MERGE_GRID, SPLAT_PAGE, MAX_SH_DEGREE, IDENTITY_BASIS, shCoefficients,
    shTexels, partLayout, isSplatsHeader, isOldSplatsHeader, splatTree, toHalf, fromHalf, covarianceOf, transformCovariance,
} from "../../splats/container";
export type { SplatsHeader, SplatNodeTable, SplatTree, PartLayout } from "../../splats/container";
export { SH_C0, SH_C1, SH_C2, SH_C3, dcToColor, colorToDc, shBasisFunctions, evaluateSh, bandOf } from "../../splats/sh";
export { SORT_BUCKETS, sortScratch, sortSplatSets } from "../../splats/sort";
export type { SortScratch, SortSet } from "../../splats/sort";
