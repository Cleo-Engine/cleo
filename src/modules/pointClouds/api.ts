// What the Point clouds feature adds to the engine API (scripts' `import { ... } from 'cleo'`, and the full barrel
// src/cleo.ts). The runtime barrel src/cleoCore.ts leaves these out: a published application loads the feature as a
// chunk.
export {
    POINT_CLOUD_MAGIC, POINT_CLOUD_VERSION, POINT_STRIDE, POINT_QUANT, buildOctree, levelSpacing, quantize, dequantize,
    writePoint, readPoint, isPointCloudHeader,
} from "../../pointClouds/container";
export type { PointCloudHeader, PointAttributes, OctreeNode, PointRecord } from "../../pointClouds/container";
export { PointCloudNode, POINT_COLOR_MODES, defaultElevationGradient, defaultIntensityGradient } from "../../core/scene/nodes/pointCloudNode";
export type { PointColorMode, PointSizeMode, PointShape, PointCloudView } from "../../core/scene/nodes/pointCloudNode";
export { selectNodes, projectedSpacing } from "../../pointClouds/lod";
export type { LodView, LodOptions, LodSelection } from "../../pointClouds/lod";
export { PointCloudStream, POINT_CLOUD_PAYLOAD } from "../../pointClouds/streamer";
export { CLASS_SLOTS, CLASS_NAMES, className, defaultClassColor, classSlot } from "../../pointClouds/classes";
