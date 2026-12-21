// An Element Model a Data Binding shows in its parent Element Model node (src/core/scene/boundAsset.ts): a BIM model
// read from an address — an element file (`.cleoelements`, src/elements/elementFile.ts) or an IFC file — or one of the
// project's own: a template holding one, or an Element Model asset by id or name, read only when it is asked for
// (src/core/assets/elementModelAssets.ts). Shown as the node's runtime content, never saved.
//
// An element file is read part by part: its table of contents, its element table, then its batches largest first
// (a few at a time, each by range), its property sets last. `progressive` shows each batch as it arrives; `ready` (the
// default) keeps the model showing until the new one is read whole. An IFC file is read whole and parsed by the host
// (src/core/assets/ifcParser.ts), off the page's thread. Either way a request whose signal aborts shows nothing and
// keeps nothing, and the elements' looks and live values carry over to the new model by GlobalId.
//
// Loaded on demand: ElementModelNode imports this module the first time a binding asks it for a model.

import { fetchBytes, openUrl } from '../core/assets/httpRanges';
import { ifcFileParser } from '../core/assets/ifcParser';
import { elementModelAssetResolver } from '../core/assets/elementModelAssets';
import { getTemplate } from '../core/scene/templates';
import type { ElementModelNode } from '../core/scene/nodes/elementModelNode';
import {
    BoundAssetCancelled, isAssetAddress, throwIfCancelled,
    type BoundAssetAccess, type BoundAssetRequest, type BoundElementOptions,
} from '../core/scene/boundAsset';
import {
    decodeElementBatch, decodeElementProperties, decodeElementTable, elementTocLength, ELEMENT_FILE_HEAD, isElementFile,
    parseElementToc, type ElementFileToc,
} from '../elements/elementFile';
import { elementModelDataFromBatches } from '../elements/fromBatches';
import type { ElementBatch } from '../elements/batchElements';
import { readElementModelData } from '../elements/elementData';

/** Batches read at once from an element file. */
const PARALLEL_READS = 3;

/** Load `request` into `node` (BoundAssetTarget.applyBoundAsset for an Element Model node). */
export async function applyBoundElements(node: ElementModelNode, request: BoundAssetRequest<BoundElementOptions>, signal: AbortSignal,
                                         access: BoundAssetAccess = { auth: 'none' }): Promise<void> {
    const asset = request.asset;
    const options = request.options ?? {};
    throwIfCancelled(signal, asset);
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
        if (!isAssetAddress(asset)) await showProjectModel(node, asset, signal);
        else if (/\.ifc(zip)?(\?|#|$)/i.test(asset)) await showIfc(node, asset, signal, access, p => state('loading', p));
        else await showElementFile(node, asset, options, signal, access, p => state('loading', p));
        throwIfCancelled(signal, asset);
        state('ready', 1);
    } catch (error) {
        if (error instanceof BoundAssetCancelled || signal.aborted) throw new BoundAssetCancelled(asset);
        state('failed', 0, String((error as Error)?.message ?? error));
        throw error;
    }
}

/**
 * One of the project's own: a template holding an Element Model (its data, shown at once), else an Element Model asset
 * by id or name, read when asked for (the host's resolver).
 */
async function showProjectModel(node: ElementModelNode, name: string, signal: AbortSignal): Promise<void> {
    const template = getTemplate(name);
    if (template) {
        const find = (json: any): any => {
            if (json?.type === 'elementModel' && json.elementModel) return json.elementModel;
            for (const c of json?.children ?? []) { const hit = find(c); if (hit) return hit; }
            return null;
        };
        const data = readElementModelData(find(template.node));
        if (!data) throw new Error(`Template '${name}' holds no Element Model`);
        node.showBoundData(data);
        return;
    }
    const resolve = elementModelAssetResolver();
    const data = readElementModelData(resolve ? await resolve(name, signal) : null);
    throwIfCancelled(signal, name);
    if (!data) throw new Error(`There is no template or Element Model '${name}' in the project`);
    node.showBoundData(data);
}

/** An IFC file: read whole, parsed by the host off the page's thread, shown at once. */
async function showIfc(node: ElementModelNode, url: string, signal: AbortSignal, access: BoundAssetAccess,
                       progress: (p: number) => void): Promise<void> {
    const parse = ifcFileParser();
    if (!parse) throw new Error('IFC files cannot be read here (no IFC reader is installed)');
    const bytes = await fetchBytes(url, { auth: access.auth, signal, onProgress: (done, total) => { if (total > 0) progress(0.5 * done / total); } });
    throwIfCancelled(signal, url);
    const read = await parse(bytes, f => progress(0.5 + 0.5 * f));
    throwIfCancelled(signal, url);
    node.showBoundData(elementModelDataFromBatches(read.batches, read.elements, read.origin, { file: fileName(url), schema: read.schema, ...(read.report ? { report: read.report } : {}), ...(read.georef ? { georef: read.georef } : {}) }));
}

/** An element file: its table and batches by range (or whole, from a server that will not send a range). */
async function showElementFile(node: ElementModelNode, url: string, options: BoundElementOptions, signal: AbortSignal,
                               access: BoundAssetAccess, progress: (p: number) => void): Promise<void> {
    const file = await openUrl(url, { auth: access.auth, signal });
    throwIfCancelled(signal, url);
    const read = async (offset: number, length: number) => {
        if (offset + length <= file.prefix.byteLength) return file.prefix.subarray(offset, offset + length);
        const bytes = await file.read(offset, length);
        throwIfCancelled(signal, url);
        return bytes;
    };
    const head = await read(0, ELEMENT_FILE_HEAD);
    if (!isElementFile(head)) throw new Error(`${fileName(url)} is not an Element Model file (.cleoelements) or an IFC file`);
    const toc: ElementFileToc = parseElementToc(await read(ELEMENT_FILE_HEAD, elementTocLength(head)));
    const table = decodeElementTable(await read(toc.table.offset, toc.table.length));
    const shell = (batches: ElementBatch[]) => elementModelDataFromBatches(batches, table, toc.origin, toc.source);
    const total = toc.batches.reduce((n, b) => n + b.length, 0) + toc.properties.length || 1;
    let done = 0;
    const progressive = options.reveal === 'progressive';
    // Read in order, a few at once; shown (progressive) in the order they were written, largest first.
    const batches: (ElementBatch | null)[] = toc.batches.map(() => null);
    let next = 0, shown = 0;
    const showReady = () => {
        if (signal.aborted || !progressive) return;
        while (shown < batches.length && batches[shown]) {
            const b = batches[shown++]!;
            node.addBoundBatch(shell([b]).models[0], b.ranges, b.colors);
        }
    };
    const worker = async () => {
        while (next < toc.batches.length) {
            const entry = toc.batches[next];
            const i = next++;
            const bytes = await read(entry.offset, entry.length);
            batches[i] = decodeElementBatch(bytes, entry);
            done += entry.length;
            progress(Math.min(0.99, done / total));
            showReady();
        }
    };
    if (progressive) node.beginBoundData(shell([]));
    try {
        await Promise.all(Array.from({ length: Math.min(PARALLEL_READS, toc.batches.length) }, worker));
        throwIfCancelled(signal, url);
    } catch (error) {
        // A cancelled progressive request keeps nothing it showed: the node's own model shows again.
        if (progressive && signal.aborted) node.clearBoundAsset();
        throw error;
    }
    if (!progressive) node.showBoundData(shell(batches as ElementBatch[]));
    // The property sets last: what a binding matching by a property, and the page's picks, read.
    if (toc.properties.length > 0 && file.size >= toc.properties.offset + toc.properties.length) {
        const properties = decodeElementProperties(await read(toc.properties.offset, toc.properties.length));
        throwIfCancelled(signal, url);
        node.setBoundProperties(properties);
    }
}

/** The file name in an address (its last path segment). */
function fileName(url: string): string {
    try { return decodeURIComponent(new URL(url, 'http://x/').pathname.split('/').pop() || 'model'); }
    catch { return 'model'; }
}
