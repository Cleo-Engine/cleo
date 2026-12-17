// A model read from an address while the application runs (a Model node whose source is a URL;
// docs/studio/models-and-materials.md › Models from a URL): a `.glb`, or a `.gltf` with the files it names beside it,
// downloaded with its progress, parsed off the main thread by the host's parser (a worker: the player's remote
// content worker, Studio's import worker), then made into models and materials here.
//
// Loaded on demand (ModelNode imports it when a node first asks), so an application without a URL model never
// fetches it.

import { fetchBytes, type ByteProgress, type ContentAuth } from '../core/assets/httpRanges';
import { assembleGltfModels, type TextureLoadReport } from '../graphics/utils/gltfAssemble';
import type { ImportTransform } from '../graphics/utils/gltfLoader';
import { gltfFileParser } from '../core/assets/gltfParser';
import type { Model } from '../graphics/model';
import type { AnimatedModel } from '../animation/animatedModel';

/** One mesh of a model file, as a part of the node that loads it. */
export interface UrlModelPart {
    name: string;
    model: Model | AnimatedModel;
    /** Its place under the file's root (from the file's node hierarchy). */
    transform?: ImportTransform;
}

export interface UrlModel {
    parts: UrlModelPart[];
    /** Images the file named that could not be had. */
    report: TextureLoadReport;
}

/** Where a load is. */
export type UrlModelProgress = (phase: 'downloading' | 'building', done: number, total: number) => void;

const GLB_MAGIC = 0x46546c67; // 'glTF'

/** The file name in an address (its last path segment). */
function nameOf(url: string): string {
    try { return decodeURIComponent(new URL(url, 'http://x/').pathname.split('/').pop() || 'model'); }
    catch { return 'model'; }
}

/** The files a `.gltf` names by relative address (its buffers and images), read from beside it. */
async function filesOfGltf(url: string, json: any, auth: ContentAuth, onProgress: ByteProgress, signal?: AbortSignal): Promise<File[]> {
    const uris = new Set<string>();
    for (const b of json?.buffers ?? []) if (typeof b?.uri === 'string' && !b.uri.startsWith('data:')) uris.add(b.uri);
    for (const i of json?.images ?? []) if (typeof i?.uri === 'string' && !i.uri.startsWith('data:')) uris.add(i.uri);
    const list = [...uris];
    let done = 0;
    return Promise.all(list.map(async uri => {
        const bytes = await fetchBytes(new URL(uri, url).href, { auth, signal });
        onProgress(++done, list.length);
        // Named as the file refers to it: the reader matches a URI to a file by its last segment.
        return new File([bytes as BlobPart], decodeURIComponent(uri.split('/').pop() || uri));
    }));
}

/**
 * Read the model at `url`: its parts, each a model with its materials (their images load on their own after). An
 * aborted `signal` stops its downloads; the promise then rejects.
 */
export async function loadModelFromUrl(url: string, options: { auth?: ContentAuth; onProgress?: UrlModelProgress; signal?: AbortSignal } = {}): Promise<UrlModel> {
    const auth = options.auth ?? 'none';
    const progress = options.onProgress ?? (() => {});
    const parser = gltfFileParser();
    if (!parser) throw new Error('Models cannot be read from a URL here');
    const bytes = await fetchBytes(url, { auth, signal: options.signal, onProgress: (done, total) => progress('downloading', done, total) });
    const name = nameOf(url);
    const isGlb = bytes.byteLength >= 4 && new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true) === GLB_MAGIC;
    let files: File[];
    if (isGlb) {
        files = [new File([bytes as BlobPart], /\.glb$/i.test(name) ? name : `${name}.glb`)];
    } else {
        let json: unknown;
        try { json = JSON.parse(new TextDecoder().decode(bytes)); }
        catch { throw new Error(`${url} is not a glTF model (a .glb, or a .gltf)`); }
        const own = new File([bytes as BlobPart], /\.gltf$/i.test(name) ? name : `${name}.gltf`);
        files = [own, ...await filesOfGltf(url, json, auth, (done, total) => progress('downloading', done, total), options.signal)];
    }
    progress('building', 0, 1);
    const parsed = await parser(files, true);
    const report: TextureLoadReport = { missingFiles: [], unloadable: [] };
    const parts = assembleGltfModels(parsed, files, report).map(p => ({ name: p.name, model: p.model, ...(p.transform ? { transform: p.transform } : {}) }));
    progress('building', 1, 1);
    return { parts, report };
}
