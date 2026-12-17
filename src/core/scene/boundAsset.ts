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

/** @experimental The kinds of parent a binding can load content into. */
export type BoundAssetKind = 'model' | 'pointCloud' | 'splat' | 'volumeScan' | 'sound' | 'sprite';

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

/** @experimental What a binding asks its parent to show. */
export interface BoundAssetRequest<Options = BoundModelOptions> {
    /** An address (`https://…`, `/…`, `./…`), or the name or id of a template in the project. */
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
