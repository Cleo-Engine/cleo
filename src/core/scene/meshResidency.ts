// Getting a built scene's models onto the GPU before anyone sees them. A static model uploads its mesh the first
// frame that draws it (ModelNode.initializeModel); for a scene a host built ahead of time (Game.preloadScene), or one
// it is about to swap in, that first frame would be the one the player is looking at.

import { Model } from '../../graphics/model';
import { SharedGeometry } from '../../graphics/sharedGeometry';
import { ShaderManager } from '../../graphics/systems/shaderManager';
import { geometryAttributesFor } from '../../graphics/rhi/vertexLayouts';
import { Logger } from '../logger';
import { nextFrame } from '../loadingOverlay';
import { ModelNode } from './nodes/modelNode';
import type { Node } from './nodes/node';
import type { Scene } from './scene';

/** Every model at or under `root`, dormant ones included. */
function eachModel(root: Node, visit: (node: ModelNode) => void): void {
    const stack: Node[] = [root];
    while (stack.length) {
        const node = stack.pop()!;
        if (node instanceof ModelNode) visit(node);
        for (const child of node.children) stack.push(child);
    }
}

/**
 * Bind every model at or under `root` whose shared geometry another live model has uploaded already (SharedGeometry),
 * in the same vertex layout, to that mesh. Uploads nothing, so it is cheap enough to run during a scene switch: a host
 * calls it on the scene it enters BEFORE it disposes the one it leaves, so the meshes the two have in common carry
 * over instead of going with the old scene and being uploaded again on the new one's first frame. Returns how many
 * it bound.
 */
export function adoptResidentMeshes(root: Node): number {
    const shaders = ShaderManager.Instance;
    let bound = 0;
    eachModel(root, node => {
        const model = node.model;
        if (node.initialized || !(model instanceof Model)) return;
        const key = model.sharedGeometryKey;
        if (key === null) return;
        try {
            const layout = geometryAttributesFor(shaders.getShader(model.material.type).attributes).join(',');
            if (!SharedGeometry.hasMesh(key, layout)) return;
            node.initializeModel();
            bound++;
        } catch { /* left for its first frame, as before */ }
    });
    return bound;
}

/**
 * Upload the mesh of every awake model in `scene` not on the GPU yet, a few milliseconds a frame (`budgetMs`), so a
 * scene built while another plays gets there without holding a frame up. Shared geometry another live model uploaded
 * costs nothing. Stops early when `signal` aborts. A model that fails is left for its first frame.
 */
export async function uploadSceneMeshes(scene: Scene, options: {
    budgetMs?: number;
    signal?: AbortSignal;
    onProgress?: (done: number, total: number) => void;
} = {}): Promise<void> {
    const budget = options.budgetMs ?? 4;
    const pending = [...scene.models].filter(node => !node.initialized);
    let sliceStart = performance.now();
    for (let i = 0; i < pending.length; i++) {
        if (options.signal?.aborted) return;
        const node = pending[i];
        if (!node.initialized) {
            try { node.initializeModel(); }
            catch (e) { Logger.warn(`Could not upload model '${node.name}' ahead of time: ${(e as Error)?.message ?? e}`, 'Scene'); }
        }
        if (performance.now() - sliceStart > budget) {
            options.onProgress?.(i + 1, pending.length);
            await nextFrame();
            sliceStart = performance.now();
        }
    }
    options.onProgress?.(pending.length, pending.length);
}
