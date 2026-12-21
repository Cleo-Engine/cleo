// A texture a Data Binding shows in a slot of its parent's material (src/core/scene/boundAsset.ts, BoundTextureOptions),
// and the reading of a texture from an address that a Sprite's binding uses too.
//
// An address is opened by range (core/assets/httpRanges.ts): its first bytes say what it is. A KTX2 file is streamed
// as a published application's are (graphics/streaming/textureStreamer.ts), its levels past `maxSize` never read. Any other
// file is read whole and decoded by the browser, scaled down first when its header says it is larger than `maxSize`.
//
// The node shows it through COPIES of its materials with the one slot changed: the materials themselves, shared with
// whatever else uses them, and what the node saves, stay as they were. A texture read from an address is the node's
// and goes when it is replaced or the binding goes; a texture of the project is only pointed at.
//
// Loaded on demand: a Model or Decal imports this module the first time a binding asks it for a texture.

import { v4 as uuidv4 } from 'uuid';
import { TextureManager } from '../graphics/systems/textureManager';
import { Texture, type TextureConfig } from '../graphics/texture';
import type { Material } from '../graphics/material';
import { release, type BoundTextureSlots } from '../core/scene/boundTextureSlots';
import { isHandheld } from '../graphics/streaming/textureStreamer';
import { isKtx2, ktx2IndexBytes, readKtx2Index, type Ktx2Index } from '../graphics/ktx2/ktx2Index';
import { openUrl, type ContentAuth } from '../core/assets/httpRanges';
import type { Node } from '../core/scene/nodes/node';
import type { ContentReveal } from '../core/scene/nodes/contentSource';
import {
    BoundAssetCancelled, boundTextureSlot, isAssetAddress, throwIfCancelled,
    type BoundAssetAccess, type BoundAssetRequest, type BoundAssetState, type BoundTextureOptions,
} from '../core/scene/boundAsset';

/** The ids a texture read from an address is registered under: runtime only, never saved. */
export const BOUND_TEXTURE_PREFIX = '__bound__/';

/** The largest side a bound texture is shown at, when its request names none. */
export function defaultBoundTextureSize(): number { return isHandheld() ? 1024 : 2048; }

/** A texture a binding asked for, registered: drawn once `loaded` resolves true. */
export interface StartedTexture {
    id: string;
    /** Read from an address, so the node's to let go of; false: a texture of the project. */
    owned: boolean;
    loaded: Promise<boolean>;
}

/**
 * Register the texture `asset` names: a texture of the project by id, or a file at an address. Resolves once the
 * texture is registered (its id usable), with `loaded` for when it can be drawn. Rejects when the address cannot be
 * read or the project has no such texture.
 */
export async function startBoundTexture(asset: string, options: {
    auth?: ContentAuth; signal?: AbortSignal; maxSize?: number; config?: TextureConfig;
    onProgress?: (share: number) => void;
} = {}): Promise<StartedTexture> {
    const textures = TextureManager.Instance;
    if (!isAssetAddress(asset)) {
        if (!textures.getTexture(asset)) throw new Error(`There is no texture '${asset}' in the project`);
        return { id: asset, owned: false, loaded: Promise.resolve(true) };
    }
    const maxSize = options.maxSize ?? defaultBoundTextureSize();
    const opened = await openUrl(asset, {
        auth: options.auth, signal: options.signal,
        onProgress: (done, total) => { if (total > 0) options.onProgress?.(0.9 * done / total); },
    });
    const id = `${BOUND_TEXTURE_PREFIX}${uuidv4()}`;
    if (isKtx2(opened.prefix)) {
        const index = await readIndex(opened.prefix, opened.read);
        // Its levels are read as the streamer wants them, through the opened file (by range, or from memory).
        const made = textures.addStreamedTexture(index, { read: (o, l) => opened.read(o, l) }, options.config, id, { maxSize });
        return { id, owned: true, loaded: made.loaded };
    }
    const bytes = opened.ranged ? await opened.read(0, opened.size) : opened.prefix;
    if (options.signal?.aborted) throw new BoundAssetCancelled(asset);
    options.onProgress?.(0.9);
    const size = imageSize(bytes);
    if (size && Math.max(size.width, size.height) > maxSize && typeof createImageBitmap === 'function') {
        textures.addTexture(new Texture(options.config), id);
        return { id, owned: true, loaded: decodeScaled(bytes, size, maxSize, id) };
    }
    const made = textures.addTextureFromBlob(new Blob([bytes as BlobPart]), options.config, id);
    return { id: made.id, owned: true, loaded: made.loaded };
}

/** A KTX2 file's index from its first bytes, reading on where its index runs past them. */
async function readIndex(prefix: Uint8Array, read: (o: number, l: number) => Promise<Uint8Array>): Promise<Ktx2Index> {
    let head = prefix;
    const need = ktx2IndexBytes(head);
    if (head.byteLength < need) head = await read(0, need);
    try {
        return readKtx2Index(head);
    } catch (error) {
        // Its format descriptor past the first bytes (a file with long key/values): read more, once.
        const more = /needs (\d+) bytes/.exec(String((error as Error)?.message))?.[1];
        if (!more) throw error;
        return readKtx2Index(await read(0, Number(more)));
    }
}

/** Decode `bytes` scaled to at most `maxSize` a side, into the texture registered as `id`. */
async function decodeScaled(bytes: Uint8Array, size: { width: number; height: number }, maxSize: number, id: string): Promise<boolean> {
    const scale = maxSize / Math.max(size.width, size.height);
    const width = Math.max(1, Math.round(size.width * scale)), height = Math.max(1, Math.round(size.height * scale));
    try {
        // The browser decodes and scales off the page's thread; the pixels are then read once.
        const bitmap = await createImageBitmap(new Blob([bytes as BlobPart]),
            { resizeWidth: width, resizeHeight: height, resizeQuality: 'high', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
        const canvas = new OffscreenCanvas(width, height);
        const context = canvas.getContext('2d');
        if (!context) { bitmap.close(); return false; }
        context.drawImage(bitmap, 0, 0);
        bitmap.close();
        const texture = TextureManager.Instance.getTexture(id);
        if (!texture) return false;   // let go of meanwhile
        texture.createFromPixels(context.getImageData(0, 0, width, height).data, width, height);
        return true;
    } catch {
        return false;
    }
}

/**
 * An image's size from its header: PNG, JPEG, GIF or WebP. Null for anything else (the browser decides whether it is
 * an image at all).
 */
export function imageSize(bytes: Uint8Array): { width: number; height: number } | null {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const at = (i: number) => (i < bytes.byteLength ? bytes[i] : -1);
    if (bytes.byteLength >= 24 && at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47)
        return { width: view.getUint32(16), height: view.getUint32(20) };
    if (bytes.byteLength >= 10 && at(0) === 0x47 && at(1) === 0x49 && at(2) === 0x46)
        return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
    if (bytes.byteLength >= 30 && String.fromCharCode(at(0), at(1), at(2), at(3)) === 'RIFF'
        && String.fromCharCode(at(8), at(9), at(10), at(11)) === 'WEBP') {
        const chunk = String.fromCharCode(at(12), at(13), at(14), at(15));
        if (chunk === 'VP8X') return { width: 1 + (at(24) | at(25) << 8 | at(26) << 16), height: 1 + (at(27) | at(28) << 8 | at(29) << 16) };
        if (chunk === 'VP8L') {
            const b = view.getUint32(21, true);
            return { width: 1 + (b & 0x3fff), height: 1 + ((b >> 14) & 0x3fff) };
        }
        if (chunk === 'VP8 ') return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
        return null;
    }
    if (bytes.byteLength >= 4 && at(0) === 0xff && at(1) === 0xd8) {
        let i = 2;
        while (i + 9 < bytes.byteLength) {
            if (at(i) !== 0xff) { i++; continue; }
            const marker = at(i + 1);
            // Start of frame (SOF0-SOF15, but not DHT, JPG or DAC): its height and width.
            if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
                return { width: view.getUint16(i + 7), height: view.getUint16(i + 5) };
            if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01 || marker === 0xff) { i += marker === 0xff ? 1 : 2; continue; }
            i += 2 + view.getUint16(i + 2);
        }
    }
    return null;
}

// ---- a binding's request --------------------------------------------------------------------------------------------

/** A node that shows a bound texture in its material: a Model or a Decal. */
export interface BoundTextureHost extends Node {
    readonly boundTextureSlots: BoundTextureSlots;
    setBoundState(state: BoundAssetState | null): void;
    /** Its content events, when it has them (a Model's ContentProgress, ContentLoaded, ContentFailed). */
    readonly contentReveal?: ContentReveal;
    /** Its materials as it shows them now (a binding's copies while one shows). */
    boundMaterials(): Material[];
}

/** Load the texture `request` names into its slot of `node`'s material (BoundAssetTarget.applyBoundAsset). */
export async function applyBoundTexture(node: BoundTextureHost, request: BoundAssetRequest<unknown>, signal: AbortSignal,
                                        access: BoundAssetAccess = { auth: 'none' }): Promise<void> {
    const asset = typeof request?.asset === 'string' ? request.asset.trim() : '';
    const options = (request.options ?? {}) as BoundTextureOptions;
    const slot = boundTextureSlot(request);
    throwIfCancelled(signal, asset);
    if (!slot) throw new Error(`${node.name}: a texture request names no slot`);
    if (!asset) throw new Error(`${node.name}: a request names no asset`);
    const index = options.materialIndex;
    const count = node.boundMaterials().length;
    if (index !== undefined && !(Number.isInteger(index) && index >= 0 && index < count))
        throw new Error(`${node.name} has no material ${index} (it has ${count})`);

    const reveal = node.contentReveal;
    const state = (phase: BoundAssetState['phase'], progress: number, message: string | null = null) => {
        if (signal.aborted) return;
        node.setBoundState({ phase, asset, progress, message });
        if (!reveal) return;
        if (phase === 'loading') reveal.progress(node, progress);
        else if (phase === 'ready') reveal.reveal(node);
        else reveal.fail(node, message ?? 'The texture could not be read');
    };
    reveal?.follow('');
    reveal?.follow(asset);
    state('loading', 0);

    const slots = node.boundTextureSlots;
    // The settings of the texture the node's own material has in the slot (its wrapping, its colour space).
    const current = firstTextureIn(node, slot, index);
    const config = current ? TextureManager.Instance.getTexture(current)?.config : undefined;
    let started: StartedTexture | null = null;
    let previous: ReturnType<BoundTextureSlots['show']> = null;
    let showing = false;
    try {
        started = await startBoundTexture(asset, {
            auth: access.auth, signal, maxSize: options.maxSize, config: config ?? { wrapping: 'repeat', mipMap: true },
            onProgress: share => state('loading', share),
        });
        throwIfCancelled(signal, asset);
        if (options.reveal === 'progressive') { previous = slots.show(slot, index, started.id, started.owned); showing = true; }
        if (!await started.loaded) throw new Error(`${asset} is not an image or KTX2 texture that can be read`);
        throwIfCancelled(signal, asset);
        if (!showing) { previous = slots.show(slot, index, started.id, started.owned); showing = true; }
        if (previous?.id !== started.id) release(previous);
        state('ready', 1);
    } catch (error) {
        // What this request read goes, and what showed before shows again.
        if (showing) {
            if (previous) slots.show(previous.slot, previous.materialIndex, previous.id, previous.owned);
            else slots.clear();
        }
        if (started && (!showing || previous?.id !== started.id)) release(started);
        if (error instanceof BoundAssetCancelled || signal.aborted) throw new BoundAssetCancelled(asset);
        state('failed', 0, String((error as Error)?.message ?? error));
        throw error;
    }
}

/** The texture id in `slot` of the node's first material that has one there (of material `index`, when named). */
function firstTextureIn(node: BoundTextureHost, slot: string, index: number | undefined): string | null {
    let found: string | null = null;
    node.boundTextureSlots.withOriginals(() => {
        const materials = node.boundMaterials();
        for (let i = 0; i < materials.length && !found; i++)
            if (index === undefined || i === index) found = materials[i].textures.get(slot) ?? null;
    });
    return found;
}
