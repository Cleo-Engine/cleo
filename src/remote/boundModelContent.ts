// A model a Data Binding shows in its parent Model node (src/core/scene/boundAsset.ts): read from an address with the
// remote model loader, or made from a project template, processed as the binding's script asked, and shown as runtime
// parts of the node, never saved.
//
// `ready` (the default) stages the new parts while the previous content keeps showing, and swaps them in one frame once
// every image is in. `progressive` takes the previous content away and adds each part as it is made. Either way a
// request whose signal aborts shows nothing and keeps nothing.
//
// Loaded on demand: ModelNode imports this module the first time a binding asks it for a model.

import { quat, vec3 } from 'gl-matrix';
import { loadModelFromUrl } from './modelFromUrl';
import { ModelNode, disposeModelSubtree } from '../core/scene/nodes/modelNode';
import type { Node } from '../core/scene/nodes/node';
import { TextureManager } from '../graphics/systems/textureManager';
import {
    BoundAssetCancelled, isAssetAddress, throwIfCancelled,
    type BoundAssetAccess, type BoundAssetRequest, type BoundModelOptions,
} from '../core/scene/boundAsset';

const frame = () => new Promise<void>(resolve =>
    typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => resolve()) : setTimeout(resolve, 16));

/** Load `request` into `node` (BoundAssetTarget.applyBoundAsset for a Model node). */
export async function applyBoundModel(node: ModelNode, request: BoundAssetRequest<BoundModelOptions>, signal: AbortSignal,
                                      access: BoundAssetAccess = { auth: 'none' }): Promise<void> {
    const asset = request.asset;
    const options = request.options ?? {};
    throwIfCancelled(signal, asset);
    // The node's content events (ContentProgress, ContentLoaded, ContentFailed) follow the latest request.
    const reveal = node.contentReveal;
    const state = (phase: 'loading' | 'ready' | 'failed', progress: number, message: string | null = null) => {
        if (signal.aborted) return;
        node.setBoundState({ phase, asset, progress, message });
        if (phase === 'loading') reveal.progress(node, progress);
        else if (phase === 'ready') reveal.reveal(node);
        else reveal.fail(node, message ?? 'The model could not be read');
    };
    reveal.follow('');
    reveal.follow(asset);
    state('loading', 0);
    try {
        const message = isAssetAddress(asset)
            ? await showAddress(node, asset, options, signal, access, p => state('loading', p))
            : await showTemplate(node, asset, options, signal);
        throwIfCancelled(signal, asset);
        state('ready', 1, message);
    } catch (error) {
        if (error instanceof BoundAssetCancelled || signal.aborted) throw new BoundAssetCancelled(asset);
        state('failed', 0, String((error as Error)?.message ?? error));
        throw error;
    }
}

/** The script's processing, on one part and every model under it. */
function process(part: Node, options: BoundModelOptions): void {
    if (options.material) {
        const material = options.material;
        const visit = (n: Node) => {
            if (n instanceof ModelNode) n.model.materials = n.model.materials.map(() => material);
            for (const c of n.children) visit(c);
        };
        visit(part);
    }
    options.process?.(part);
}

async function showAddress(node: ModelNode, url: string, options: BoundModelOptions, signal: AbortSignal,
                           access: BoundAssetAccess, progress: (p: number) => void): Promise<string | null> {
    const loaded = await loadModelFromUrl(url, {
        auth: access.auth, signal,
        onProgress: (phase, done, total) => { if (total > 0) progress(phase === 'downloading' ? 0.8 * done / total : 0.8 + 0.2 * done / total); },
    });
    const parts = loaded.parts.map(p => {
        const part = new ModelNode(p.name || 'part', p.model);
        if (p.transform) {
            part.setPosition(vec3.fromValues(...p.transform.translation));
            part.setQuaternion(quat.fromValues(...p.transform.rotation));
            part.setScale(vec3.fromValues(...p.transform.scale));
        }
        return part;
    });
    const discard = (list: Node[]) => { for (const part of list) disposeModelSubtree(part); };
    if (signal.aborted) { discard(parts); throwIfCancelled(signal, url); }
    for (const part of parts) process(part, options);

    if (options.reveal === 'progressive') {
        node.replaceBoundParts([]);
        for (let i = 0; i < parts.length; i++) {
            if (signal.aborted) {
                // What this request already showed goes too: a cancelled request keeps nothing.
                node.replaceBoundParts([]);
                discard(parts.slice(i));
                throwIfCancelled(signal, url);
            }
            node.addBoundPart(parts[i]);
            await frame();
        }
        await TextureManager.Instance.whenLoaded();
        if (signal.aborted) { node.replaceBoundParts([]); throwIfCancelled(signal, url); }
    } else {
        // Staged: every image in before anything changes, so the new model replaces the old in one frame.
        await TextureManager.Instance.whenLoaded();
        if (signal.aborted) { discard(parts); throwIfCancelled(signal, url); }
        node.replaceBoundParts(parts);
    }
    const missing = [...loaded.report.missingFiles, ...loaded.report.unloadable].map(t => t.name);
    return missing.length ? `Images it names could not be read: ${missing.join(', ')}` : null;
}

/** A template is in the project already: nothing to wait for, so both reveals swap it in at once. */
async function showTemplate(node: ModelNode, name: string, options: BoundModelOptions, signal: AbortSignal): Promise<null> {
    const scene = node.scene;
    if (!scene) throw new Error(`${node.name} is in no scene, so it cannot show template '${name}'`);
    throwIfCancelled(signal, name);
    node.replaceBoundParts([]);
    const part = scene.instantiate(name, { parent: node });
    if (!part) throw new Error(`There is no template '${name}' in the project`);
    process(part, options);
    node.addBoundPart(part);
    return null;
}
