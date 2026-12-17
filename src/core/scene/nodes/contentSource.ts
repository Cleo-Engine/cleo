// Where a node's content comes from, for the nodes that can load it from an address while the application runs
// (Point Cloud and Gaussian Splats; docs/studio/splats.md): their asset in the project, or a URL. Shared fields, how
// they are saved, the id the node's stream asks for, and when the node first shows what it loaded.
//
// Show while streaming off (the default), a node draws nothing until its content is complete: the levels its view
// needs are all read (a scan), or the file is built (a raw capture). It then appears at once, fires ContentLoaded,
// and from there draws as it always does, finer levels coming in as the camera moves. On, it draws whatever has
// arrived from the start, and a raw capture shows a thinned preview of its points while it builds.

import type { Node } from './node';
import { CONTENT_AUTHS, type ContentAuth } from '../../assets/httpRanges';
import { parseUrlKey, urlContentKey, urlLoadState, URL_UPS, type UrlLoadState, type UrlUp } from '../../assets/remotePayloads';
import { hasScriptListeners, resolveEvent } from '../../events/hub';
import { URL_PAYLOAD_PREFIX } from '../../assets/payloadSources';
import {
    BoundAssetCancelled, isAssetAddress,
    type BoundAssetAccess, type BoundAssetRequest, type BoundAssetState, type BoundScanOptions,
} from '../boundAsset';

export type ContentSourceKind = 'asset' | 'url';
export const CONTENT_SOURCES: readonly ContentSourceKind[] = ['asset', 'url'];

/** The channel content events are fired on (at the node: ContentProgress, ContentLoaded, ContentFailed). */
export const CONTENT_CHANNEL = 'content';

/** The fields a node that loads content has. */
export interface ContentSourceFields {
    /** Its asset in the project, or the file at {@link contentUrl}. */
    contentSource: ContentSourceKind;
    /** The address read when {@link contentSource} is `url`. */
    contentUrl: string;
    /** How a request to that address signs in. */
    contentAuth: ContentAuth;
    /** Draw content as it arrives (true), or only once it is complete (false, the default). */
    showWhileStreaming: boolean;
    /** A capture file read from the address: the up axis it is built with ('auto': the one its format implies). */
    contentUp?: UrlUp;
    /** A capture file read from the address: move its centre to the node's origin (true when absent). */
    contentCentre?: boolean;
}

/** What a content event carries. */
export interface ContentEventInfo {
    source: 'content';
    event: 'ContentProgress' | 'ContentLoaded' | 'ContentFailed';
    node: Node;
    /** The address, or the asset id. */
    from: string;
    /** Progress so far, 0..1 (1 once loaded). */
    progress: number;
    /** Why it failed. */
    message?: string;
}

/** The id a node's stream asks for: its asset's, or its address's (empty: nothing to show). */
export function contentKeyOf(fields: ContentSourceFields, assetId: string): string {
    return fields.contentSource === 'url'
        ? urlContentKey(fields.contentUrl, fields.contentAuth, { up: fields.contentUp, centre: fields.contentCentre })
        : assetId;
}

/** The fields as saved (only what differs from the defaults, so older players read nothing new). */
export function writeContentSource(fields: ContentSourceFields): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    if (fields.contentSource !== 'asset') out.contentSource = fields.contentSource;
    if (fields.contentUrl) out.contentUrl = fields.contentUrl;
    if (fields.contentAuth !== 'none') out.contentAuth = fields.contentAuth;
    if (fields.showWhileStreaming) out.showWhileStreaming = true;
    if (fields.contentUp && fields.contentUp !== 'auto') out.contentUp = fields.contentUp;
    if (fields.contentCentre === false) out.contentCentre = false;
    return out;
}

export function readContentSource(fields: ContentSourceFields, json: any): void {
    if (CONTENT_SOURCES.includes(json?.contentSource)) fields.contentSource = json.contentSource;
    if (typeof json?.contentUrl === 'string') fields.contentUrl = json.contentUrl;
    if (CONTENT_AUTHS.includes(json?.contentAuth)) fields.contentAuth = json.contentAuth;
    if (typeof json?.showWhileStreaming === 'boolean') fields.showWhileStreaming = json.showWhileStreaming;
    if (URL_UPS.includes(json?.contentUp)) fields.contentUp = json.contentUp;
    if (typeof json?.contentCentre === 'boolean') fields.contentCentre = json.contentCentre;
}

/**
 * The id a node's stream reads this frame: its content's, or, while a capture file at an address is still being built
 * and the node shows its content progressively, the preview of what has arrived so far.
 */
export function streamKeyOf(kind: string, key: string, progressive: boolean): string {
    if (!progressive || !key.startsWith(URL_PAYLOAD_PREFIX)) return key;
    const load = urlLoadState(kind, key);
    return load && load.phase !== 'ready' && load.preview ? load.preview : key;
}

/** The download or build state of a node's address (null for an asset, or before it started). */
export function contentLoadState(kind: string, key: string): UrlLoadState | null {
    return key ? urlLoadState(kind, key) : null;
}

/**
 * When a node first shows its content, and the events it fires on the way: one per node, following the id its stream
 * reads (a new id hides the node again until that content is complete).
 */
export class ContentReveal {
    /** The id followed. */
    public key = '';
    /** Whether the content was complete once (from then on the node draws as it streams). */
    public revealed = false;
    private _failed: string | null = null;
    private _progress = -1;
    /** Told when the content followed shows, fails or moves on: the node's bound content, waiting for its request. */
    public observer: ContentObserver | null = null;

    /** Follow `key`: a new one starts over. */
    public follow(key: string): void {
        if (key === this.key) return;
        this.key = key;
        this.revealed = false;
        this._failed = null;
        this._progress = -1;
    }

    /** The content is complete: shown from now on. Fires ContentLoaded the first time. */
    public reveal(node: Node): void {
        if (this.revealed || !this.key) return;
        this.revealed = true;
        this._progress = 1;
        this._fire(node, 'ContentLoaded', 1);
        this.observer?.revealed(this.key);
    }

    /** Loading failed with `message`. Fires ContentFailed once per message. */
    public fail(node: Node, message: string): void {
        if (this._failed === message) return;
        this._failed = message;
        this._fire(node, 'ContentFailed', Math.max(0, this._progress), message);
        this.observer?.failed(this.key, message);
    }

    /** Progress so far (0..1). Fires ContentProgress when it moved by a twentieth or more, or reached the end. */
    public progress(node: Node, share: number): void {
        if (this.revealed || !(share >= 0)) return;
        const p = Math.min(1, share);
        if (p - this._progress < 0.05 && !(p === 1 && this._progress < 1)) return;
        this._progress = p;
        this._fire(node, 'ContentProgress', p);
        this.observer?.progressed(this.key, p);
    }

    private _fire(node: Node, event: ContentEventInfo['event'], progress: number, message?: string): void {
        if (!hasScriptListeners()) return;
        const [ch, name] = resolveEvent(event, CONTENT_CHANNEL);
        const from = parseUrlKey(this.key)?.url ?? this.key;
        const info: ContentEventInfo = { source: 'content', event, node, from, progress, ...(message ? { message } : {}) };
        ch.fire(name, [info], node);
    }
}

/** What a {@link ContentReveal} tells as the content it follows (by id) shows, fails or loads. */
export interface ContentObserver {
    revealed(key: string): void;
    failed(key: string, message: string): void;
    progressed(key: string, progress: number): void;
}

/**
 * The content a Data Binding put in a Point Cloud or a Gaussian Splats node (src/core/scene/boundAsset.ts): the id its
 * stream reads instead of its own asset's, and the request waiting for it to show. Runtime only, never saved.
 *
 * A request resolves once the node's content shows (its reveal fires), and fails when the content cannot be read.
 * One that fails or is cancelled gives the node back the content it showed before, so only the latest request that
 * worked stays.
 */
export class BoundScanContent implements ContentObserver {
    /** The id read instead of the node's asset (null: none bound). */
    public key: string | null = null;
    /** Whether that content draws as it arrives. */
    public progressive = false;
    public state: BoundAssetState | null = null;
    /** The bound content that showed last: what a failed or cancelled request goes back to. */
    private _shown: { key: string; progressive: boolean; state: BoundAssetState } | null = null;
    private _waiting: { key: string; asset: string; done(error: Error | null): void } | null = null;

    /** Read `request` (BoundAssetTarget.applyBoundAsset), `reveal` being the node's. */
    public apply(reveal: ContentReveal, request: BoundAssetRequest<unknown>, signal: AbortSignal,
                 access: BoundAssetAccess = { auth: 'none' }): Promise<void> {
        const asset = typeof request?.asset === 'string' ? request.asset.trim() : '';
        const options = (request?.options ?? {}) as BoundScanOptions;
        if (signal.aborted) return Promise.reject(new BoundAssetCancelled(asset));
        if (!asset) return Promise.reject(new Error('A request names no asset'));
        const key = isAssetAddress(asset) ? urlContentKey(asset, access.auth, { up: options.up, centre: options.centre }) : asset;
        this._waiting?.done(new BoundAssetCancelled(this._waiting.asset));
        this.key = key;
        this.progressive = options.reveal === 'progressive';
        this.state = { phase: 'loading', asset, progress: 0, message: null };
        return new Promise<void>((resolve, reject) => {
            const onAbort = () => waiting.done(new BoundAssetCancelled(asset));
            const waiting = {
                key, asset,
                done: (error: Error | null) => {
                    if (this._waiting !== waiting) return;
                    this._waiting = null;
                    signal.removeEventListener('abort', onAbort);
                    if (error) {
                        // Back to what showed before: a request that did not work keeps nothing.
                        if (this.key === key) this._restore();
                        if (!(error instanceof BoundAssetCancelled)) this.state = { phase: 'failed', asset, progress: 0, message: error.message };
                        reject(error);
                    } else {
                        this.state = { phase: 'ready', asset, progress: 1, message: null };
                        this._shown = { key, progressive: this.progressive, state: this.state };
                        resolve();
                    }
                },
            };
            this._waiting = waiting;
            signal.addEventListener('abort', onAbort, { once: true });
            // Already showing (the same content asked for again with other options that read the same): done now.
            if (reveal.key === key && reveal.revealed) waiting.done(null);
        });
    }

    /** Take the bound content away: the node shows its own asset again. */
    public clear(): void {
        const waiting = this._waiting;
        this._shown = null;
        this.key = null;
        this.progressive = false;
        this.state = null;
        waiting?.done(new BoundAssetCancelled(waiting.asset));
    }

    public revealed(key: string): void {
        if (this._waiting?.key === key) this._waiting.done(null);
    }

    public failed(key: string, message: string): void {
        if (this._waiting?.key === key) this._waiting.done(new Error(message));
    }

    public progressed(key: string, progress: number): void {
        if (this._waiting?.key === key && this.state) this.state = { ...this.state, progress };
    }

    private _restore(): void {
        const shown = this._shown;
        this.key = shown?.key ?? null;
        this.progressive = shown?.progressive ?? false;
        this.state = shown?.state ?? null;
    }
}
