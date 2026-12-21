// What a Data Binding hands its parent when it binds an ASSET rather than a property (docs/design/engine-architecture-
// plan.md, milestone 5): the content a live record names, loaded and shown by the parent, which knows how.
//
// The binding chooses (its script's `onRecord`, or the field it reads), the parent loads. A request names an asset by
// address or by project template, with options the kind of parent defines. Only the latest request a binding made
// may show: an older one still loading is cancelled through its signal, and a target must neither show nor keep what
// a cancelled request loaded.

import type { Node } from './nodes/node';
import type { Material } from '../../graphics/material';
import type { ContentAuth } from '../assets/httpRanges';
import type { UrlUp } from '../assets/remotePayloads';

/** @experimental The kinds of parent a binding can load content into. */
export type BoundAssetKind = 'model' | 'pointCloud' | 'splat' | 'volumeScan' | 'sound' | 'sprite' | 'elementModel' | 'decal' | 'skybox';

/** @experimental How a bound model's parts are made ready: the processing a binding script chooses. */
export interface BoundModelOptions {
    /**
     * `ready` (the default): the parts appear together once every part is built and its images are in, and until then
     * the previous content stays. `progressive`: the previous content goes at once and each part appears as it is made.
     */
    reveal?: 'ready' | 'progressive';
    /** Every material of every part replaced by this one (an X-ray look, a status colour). */
    material?: Material;
    /**
     * Called with each part before it shows: its materials as the file made them, for the script to keep, change or
     * replace (fill in the parts that came without one, drop textures, tint).
     */
    process?(part: Node): void;
}

/**
 * @experimental How a bound Point Cloud or Gaussian Splats capture is read and shown. A node reads one capture at a
 * time, so the previous one goes as soon as the new one starts loading.
 */
export interface BoundScanOptions {
    /**
     * `ready` (the default): the node draws nothing until the content its view needs is read, then appears at once.
     * `progressive`: it draws what has arrived from the start, and a raw capture shows a thinned preview while it builds.
     */
    reveal?: 'ready' | 'progressive';
    /** A raw capture read from an address: the up axis it is built with ('auto': the one its format implies). */
    up?: UrlUp;
    /** A raw capture read from an address: move its centre to the node's origin (true when absent). */
    centre?: boolean;
}

/** @experimental How a bound Volume Scan is shown, and the scans it animates through. */
export interface BoundVolumeOptions {
    /**
     * `ready` (the default): the scan showing stays until every part of the new one is read, then the new one
     * replaces it in one frame. `progressive`: the new one replaces it at once and fills in slab by slab.
     */
    reveal?: 'ready' | 'progressive';
    /**
     * Scans to animate through, in order (addresses or asset ids; the request's `asset` shows first). Each is shown for
     * `1 / scansPerSecond` seconds of scene time; the one showing stays until the next is read.
     */
    sequence?: string[];
    /** The sequence's cadence (scans per second; the node's own when absent). */
    scansPerSecond?: number;
    /** Start the sequence again after its last scan (the node's own setting when absent). */
    loop?: boolean;
}

/**
 * @experimental How a bound Element Model (a BIM model: an element file `.cleoelements`, an IFC file, or a project
 * template) is shown. Its elements' looks and live values carry over to the new one by GlobalId.
 */
export interface BoundElementOptions {
    /**
     * `ready` (the default): the model showing stays until the new one is read whole, then the new one replaces it in
     * one frame. `progressive`: the new one replaces it at once and appears batch by batch, largest first (an element
     * file only; an IFC file is read whole either way).
     */
    reveal?: 'ready' | 'progressive';
}

/**
 * @experimental A texture shown in one slot of its parent's material: a Model's (all its materials, or one) or a
 * Decal's. The request's `asset` is an image or KTX2 file at an address, or a texture of the project. The node shows
 * it through a copy of its material made for it; the material itself, and what is saved, stay as they were.
 */
export interface BoundTextureOptions {
    /** The material slot: `baseColorTexture`, `normalMap`, `emissiveMap`, `roughnessMap`, `metallicMap`, ... */
    slot: string;
    /** A Model's material to change, by its index (every one when absent). */
    materialIndex?: number;
    /**
     * `ready` (the default): the texture showing stays until the new one can be drawn (a KTX2 file: its small levels;
     * the larger ones follow). `progressive`: the slot takes the new texture at once, drawn as it arrives.
     */
    reveal?: 'ready' | 'progressive';
    /**
     * The largest side it is shown at, in texels: a larger image is scaled down as it is decoded, a KTX2 file's larger
     * levels are never read. 2048 when absent (1024 on phones and tablets).
     */
    maxSize?: number;
}

/** @experimental The texture slot `request` asks for, when it asks for one (a {@link BoundTextureOptions} request). */
export function boundTextureSlot(request: BoundAssetRequest<unknown>): string | null {
    const slot = (request?.options as Partial<BoundTextureOptions> | undefined)?.slot;
    return typeof slot === 'string' && slot ? slot : null;
}

/** @experimental How a bound sound sample is used. */
export interface BoundSoundOptions {
    /** Play it once it is in (true), or leave playing to the node and its scripts (false, the default). */
    play?: boolean;
}

/** @experimental What a binding asks its parent to show. */
export interface BoundAssetRequest<Options = BoundModelOptions> {
    /**
     * An address (`https://…`, `/…`, `./…`), or the name or id of a template in the project (under an Element Model,
     * also the name or id of one of the project's Element Models).
     */
    asset: string;
    options?: Options;
}

/** @experimental Where a parent's bound content is. */
export interface BoundAssetState {
    phase: 'loading' | 'ready' | 'failed';
    /** The asset loading or shown. */
    asset: string;
    /** 0..1 while loading. */
    progress: number;
    /** Why it failed. */
    message: string | null;
}

/**
 * @experimental How a target signs in to an address: decided by the binding's data source (its Auth is Cookies), never by the
 * script, so credentials stay with the source and the host.
 */
export interface BoundAssetAccess {
    auth: ContentAuth;
}

/** @experimental A node a binding can load content into. */
export interface BoundAssetTarget {
    readonly boundAssetKind: BoundAssetKind;
    /** Where its bound content is (null: none asked for). */
    readonly boundAssetState: BoundAssetState | null;
    /**
     * Load `request` and show it. Resolves once it shows; rejects with why it could not, or with
     * {@link BoundAssetCancelled} when `signal` aborted first, in which case nothing it loaded shows or stays.
     */
    applyBoundAsset(request: BoundAssetRequest<unknown>, signal: AbortSignal, access?: BoundAssetAccess): Promise<void>;
    /** Take the bound content away: its binding left, or binds something else. */
    clearBoundAsset(): void;
}

/** @experimental A request that a newer one replaced, or whose binding went, before it showed. */
export class BoundAssetCancelled extends Error {
    constructor(asset: string) {
        super(`Loading ${asset} was cancelled: a newer request replaced it, or its binding went`);
        this.name = 'BoundAssetCancelled';
    }
}

/** @experimental Whether `node` can show what a binding asks for. */
export function isBoundAssetTarget(node: unknown): node is BoundAssetTarget {
    return !!node && typeof (node as BoundAssetTarget).applyBoundAsset === 'function'
        && typeof (node as BoundAssetTarget).clearBoundAsset === 'function'
        && typeof (node as BoundAssetTarget).boundAssetKind === 'string';
}

/** @experimental Whether `asset` names an address rather than a template. */
export function isAssetAddress(asset: string): boolean {
    return /^(https?:|blob:|data:)/i.test(asset) || asset.startsWith('/') || asset.startsWith('./') || asset.startsWith('../');
}

/** @experimental Throws {@link BoundAssetCancelled} once `signal` aborted: the check a target makes after each await. */
export function throwIfCancelled(signal: AbortSignal, asset: string): void {
    if (signal.aborted) throw new BoundAssetCancelled(asset);
}
