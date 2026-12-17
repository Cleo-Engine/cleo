// A Model node whose source is a URL (docs/studio/models-and-materials.md › Models from a URL): its file read
// (modelFromUrl.ts), each mesh made a part of the node, and the node's content events on the way.
//
// The parts are runtime children of the node, never saved (ModelNode leaves them out of its saved children) and
// owned by it (Studio does not list them). With Show while streaming on, each part goes in as soon as it is made, its
// textures filling in as they decode; off, they all go in at once when the last texture has arrived.
//
// Loaded on demand: ModelNode imports this module the first time a node reads a URL.

import { loadModelFromUrl, type UrlModelProgress } from './modelFromUrl';
import { ModelNode, type UrlModelLoad } from '../core/scene/nodes/modelNode';
import { TextureManager } from '../graphics/systems/textureManager';
import { Logger } from '../core/logger';
import type { ContentAuth } from '../core/assets/httpRanges';
import { quat, vec3 } from 'gl-matrix';

const frame = () => new Promise<void>(resolve =>
    typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => resolve()) : setTimeout(resolve, 16));

/** Read `url` into `node` as load `generation` (a later load, or a cleared source, makes this one stale). */
export async function loadUrlModelInto(node: ModelNode, generation: number, url: string, auth: ContentAuth, show: boolean): Promise<void> {
    const stale = () => node.urlGeneration !== generation;
    const set = (state: UrlModelLoad) => { if (!stale()) node.setUrlLoad(state); };
    const progress: UrlModelProgress = (phase, done, total) => {
        set({ phase, done, total, message: null });
        if (total > 0) node.contentReveal.progress(node, phase === 'downloading' ? 0.8 * done / total : 0.8 + 0.2 * done / total);
    };
    set({ phase: 'downloading', done: 0, total: 0, message: null });
    try {
        const loaded = await loadModelFromUrl(url, { auth, onProgress: progress });
        if (stale()) { for (const p of loaded.parts) p.model.dispose(); return; }
        const parts = loaded.parts.map(p => {
            const part = new ModelNode(p.name || 'part', p.model);
            if (p.transform) {
                part.setPosition(vec3.fromValues(...p.transform.translation));
                part.setQuaternion(quat.fromValues(...p.transform.rotation));
                part.setScale(vec3.fromValues(...p.transform.scale));
            }
            return part;
        });
        if (show) {
            for (const part of parts) {
                if (stale()) return;
                node.attachUrlPart(part);
                await frame();
            }
            await TextureManager.Instance.whenLoaded();
        } else {
            // Every image decoded first, so the whole model appears in one frame.
            await TextureManager.Instance.whenLoaded();
            if (stale()) { for (const part of parts) part.model.dispose(); return; }
            for (const part of parts) node.attachUrlPart(part);
        }
        if (stale()) return;
        const missing = [...loaded.report.missingFiles, ...loaded.report.unloadable].map(t => t.name);
        set({ phase: 'ready', done: 1, total: 1, message: missing.length ? `Images it names could not be read: ${missing.join(', ')}` : null });
        node.contentReveal.reveal(node);
    } catch (error) {
        if (stale()) return;
        const message = String((error as Error)?.message ?? error);
        set({ phase: 'failed', done: 0, total: 0, message });
        node.contentReveal.fail(node, message);
        Logger.error(`${node.name}: could not load its model from ${url}: ${message}`, 'Content');
    }
}
