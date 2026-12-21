import { featureNodeParser } from '../features/registry';
import { migrateLegacyPhysicsJson } from './nodes/physicsLegacy';
import { LEGACY_START_POINT_TYPE, readStartPointPayload } from './nodes/startPointLegacy';

/** Internal migration level. Existing documents and direct subtrees enter at level zero. */
export const NODE_REVISION = 1;

/** The old box keeps its size and enabled state. Its previous culling policy has no equivalent. */
export function upgradeOccluder(json: any): any {
    const { occluder, ...rest } = json;
    return {
        ...rest, type: 'occlusionVolume',
        occlusionVolume: { size: occluder?.size, enabled: occluder?.enabled !== false },
    };
}

/**
 * Normalize one node immediately before construction. A newly introduced wrapper's children
 * go through the same dispatch as authored children. No extra walk, even for a sliced load.
 * Keep migrations idempotent: callers can supply an already repaired subtree without a revision.
 */
export function normalizeNodeJson(input: any, fromRevision = 0): any {
    if (fromRevision >= NODE_REVISION || !input || typeof input !== 'object') return input;
    let node = migrateLegacyPhysicsJson(input);
    if (node.type === LEGACY_START_POINT_TYPE || (node.type === 'startPoint' && 'playerSpawn' in node)) {
        const { playerSpawn, ...rest } = node;
        node = { ...rest, type: 'startPoint', startPoint: readStartPointPayload(node) };
    }
    if (node.type === 'occluder') node = upgradeOccluder(node);
    const migrate = featureNodeParser(node.type)?.migrate;
    return migrate ? migrate(node) : node;
}
