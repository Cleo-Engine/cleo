// Studio's Play builds each scene's JSON with its geometry inline (buildGameData), so it has no application file ids to
// key shared geometry by, as the published player does. The key here is the geometry's CONTENT (geometryContentKey):
// two models drawing the same mesh, in one scene or in two alive at once (the one played, one built ahead with
// App.preloadScene), take one Geometry and one uploaded mesh between them, as they do in a published application.

import { geometryContentKey } from 'cleo';

/** Whether a model's JSON is a static model's (Model, not AnimatedModel; ModelNode.parse decides the same way). */
function isStaticModelJson(model: any): boolean {
    return !!model && typeof model === 'object' && !model.skin && !model.animations && !model.jointIndices;
}

/**
 * Key every static Model node's geometry in a scene tree by its content (`model.geometryKey`), in place, leaving the
 * arrays beside it for the first model that has to build it. Returns how many it keyed. Only Model nodes' own models:
 * skinned, foliage and instanced models keep geometry of their own.
 */
export function keyPlayGeometry(node: any): number {
    if (!node || typeof node !== 'object') return 0;
    let keyed = 0;
    const model = node.model;
    const geometry = model?.geometry;
    if (node.type === 'model' && isStaticModelJson(model) && geometry && typeof geometry === 'object' && geometry.positions?.length) {
        model.geometryKey = geometryContentKey(geometry);
        keyed++;
    }
    for (const child of (node.children ?? [])) keyed += keyPlayGeometry(child);
    return keyed;
}
