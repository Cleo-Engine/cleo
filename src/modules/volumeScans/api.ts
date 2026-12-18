// What the volume scans feature adds to the engine API (scripts' `import { ... } from 'cleo'`, and the full barrel
// src/cleo.ts). The runtime barrel src/cleoCore.ts leaves these out: a published application loads the feature as a
// chunk.
export { VolumeScanNode, defaultTransfer } from "../../core/scene/nodes/volumeScanNode";
export type { VolumeSample, VolumeLabelView } from "../../core/scene/nodes/volumeScanNode";
export { VOLUME_SCAN_PRESETS, VOLUME_TRANSFER_PRESETS } from "../../core/scene/nodes/volumeScanPresets";
export type { VolumeScanPreset, VolumeScanLook } from "../../core/scene/nodes/volumeScanPresets";
export { VolumeStream, VOLUME_PAYLOAD, decodeValues } from "../../volumeScans/stream";
export type { VolumeUpload, VolumePickGrid, VolumeStreamStatus } from "../../volumeScans/stream";
export {
    VOLUME_MAGIC, VOLUME_VERSION, VOLUME_SLAB, VOLUME_BRICK, PICK_MAX, HISTOGRAM_BINS, MAX_LABEL, PATIENT_TO_CLEO,
    volumeParts, slabSlices, voxelBytes, brickDims, pickDimsOf, isVolumeHeader, isOldVolumeHeader, normalizedOf, realValueOf,
    boxToLocalOf, labelColour, localBounds,
} from "../../volumeScans/container";
export type { VolumeHeader, VolumeLabel, VolumeWindow, VolumeParts, VolumePrecision } from "../../volumeScans/container";
export {
    VOLUME_MODES, VOLUME_COLOURS, TABLE_SIZE, ORGAN_OPACITY, labelSolidity, transferTable, transferAlpha, visibleRange, labelTable, windowInStored,
} from "../../volumeScans/look";
export type { VolumeMode, VolumeColours, VolumeLook, TransferTable, LabelLook } from "../../volumeScans/look";
export { pickVolume, sampleGrid, labelAt, labelShows } from "../../volumeScans/pick";
export type { VolumeRay } from "../../volumeScans/pick";
export { encodeVolume, shrinkGrid, valueRange, defaultWindowOf, volumeContainer, relabelVolume } from "../../volumeScans/encode";
export type { VolumeGrid, VolumeEncodeOptions, EncodedVolume, RelabelledVolume } from "../../volumeScans/encode";
