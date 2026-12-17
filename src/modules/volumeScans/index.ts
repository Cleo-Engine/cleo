// The volume scans feature (catalog id `volumeScans`): the Volume Scan node, 3D scans (CT, MRI, industrial scans, any
// grid of values) with their labels (src/volumeScans), and the renderer's volume pass. Installed by the full engine
// (src/modules/all.ts); a published application built with it loads it as a chunk of its own (src/modules/loaders.ts).
import type { FeatureModule } from "../../core/features/registry";
import { VolumeScanNode } from "../../core/scene/nodes/volumeScanNode";
import { VolumeScanPasses } from "../../graphics/render/volumeScans";
import { RENDER_FACTORY } from "../../graphics/render/featureSubsystems";
import * as api from "./api";

export * from "./api";

const feature: FeatureModule = {
    id: 'volumeScans',
    api,
    install(reg) {
        reg.nodeType('volumeScan', (parent, json) => VolumeScanNode.parse(parent, json));
        reg.factory(RENDER_FACTORY.volumeScans, (...a: ConstructorParameters<typeof VolumeScanPasses>) => new VolumeScanPasses(...a));
    },
};

export default feature;
