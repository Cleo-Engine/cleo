// The Live data feature (catalog id `data`): data sources read through a hub (src/data), and the Data Binding node
// that writes their readings into the scene. Installed by the full engine (src/modules/all.ts); a published application
// built with it loads it as a chunk of its own (src/modules/loaders.ts). The application's sources arrive through the
// core (src/core/data/dataConfig.ts), which the player fills from `config.data.sources` before the first scene.
import { CleoEngine } from "../../core/engine";
import type { FeatureModule } from "../../core/features/registry";
import { DataBindingNode } from "../../core/scene/nodes/dataBindingNode";
import { dataHub } from "../../data/hub";
import * as api from "./api";

export * from "./api";

const feature: FeatureModule = {
    id: 'data',
    api,
    install(reg) {
        reg.nodeType('dataBinding', (parent, json) => DataBindingNode.parse(parent, json));
        // Made now, so the page that embeds the application can hand it records and tokens before any binding reads a
        // source.
        dataHub().attachmentSignal = () => CleoEngine.instance?.context?.attachment.signal;
    },
};

export default feature;
