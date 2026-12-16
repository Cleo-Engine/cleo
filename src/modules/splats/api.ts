// What the Gaussian splats feature adds to the engine API (scripts' `import { ... } from 'cleo'`, and the full barrel
// src/cleo.ts). The runtime barrel src/cleoCore.ts leaves these out: a published game loads the feature as a chunk.
export { SplatNode } from "../../core/scene/nodes/splatNode";
export { SplatStream, SPLATS_PAYLOAD } from "../../splats/stream";
export type { SplatPartUpload } from "../../splats/stream";
export { SplatSorter, SPLAT_SORT_WORKER } from "../../splats/sorter";
export {
    SPLATS_MAGIC, SPLATS_VERSION, SPLATS_PER_PART, MAX_SH_DEGREE, IDENTITY_BASIS, shCoefficients, shTexels, partLayout,
    isSplatsHeader, toHalf, fromHalf, covarianceOf, transformCovariance,
} from "../../splats/container";
export type { SplatsHeader, PartLayout } from "../../splats/container";
export { SH_C0, SH_C1, SH_C2, SH_C3, dcToColor, colorToDc, shBasisFunctions, evaluateSh, bandOf } from "../../splats/sh";
export { SORT_BUCKETS, sortScratch, sortSplats } from "../../splats/sort";
export type { SortScratch } from "../../splats/sort";
