// The foliage layers a frame draws, from both of their owners: a landscape's scattered plants (terrain.foliage) and
// an Instanced Model's hand-placed props (core/scene/nodes/instancedModelNode.ts). Every pass that walks foliage
// (render/foliage.ts, the packed-texture sync, GI captures, the overdraw view) asks here, so the two are drawn
// alike. Type imports only: this sits below the renderer and the scene alike.
import type { Scene } from '../../core/scene/scene';
import type { FoliageLayer } from '../../terrain/foliage';

/**
 * Fill `out` with the layers of the visible landscapes and Instanced Models in `scene`, and return it. `authored`
 * reads each owner's own visibility flag rather than what the editor shows (a GI capture sees what the application
 * would). An Instanced Model's layer is brought up to date with its node as it is collected. `renderMask` keeps only
 * the owners on render layers it meets (FrameView.renderMask: what a view draws); -1, the default, keeps every one.
 */
export function collectFoliageLayers(scene: Scene, out: FoliageLayer[], authored = false, renderMask = -1): FoliageLayer[] {
    out.length = 0;
    for (const landscape of scene.landscapes) {
        if (!(authored ? landscape.authoredVisible : landscape.visible)) continue;
        if ((landscape.renderLayers & renderMask) === 0) continue;
        for (const layer of landscape.terrain.foliage) out.push(layer);
    }
    // `?? []`: a stand-in scene (a test's, a capture's) may list none.
    for (const node of scene.instancedModels ?? []) {
        if (!(authored ? node.authoredVisible : node.visible)) continue;
        if ((node.renderLayers & renderMask) === 0) continue;
        const layer = node.foliageLayer;
        if (layer) out.push(layer);
    }
    return out;
}
