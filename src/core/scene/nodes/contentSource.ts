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
 * The id a node's stream reads this frame: its content's, or, while a capture file is still being built and the
 * node shows while streaming, the preview of what has arrived so far.
 */
export function streamKeyOf(fields: ContentSourceFields, kind: string, key: string): string {
    if (fields.contentSource !== 'url' || !fields.showWhileStreaming || !key) return key;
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
    }

    /** Loading failed with `message`. Fires ContentFailed once per message. */
    public fail(node: Node, message: string): void {
        if (this._failed === message) return;
        this._failed = message;
        this._fire(node, 'ContentFailed', Math.max(0, this._progress), message);
    }

    /** Progress so far (0..1). Fires ContentProgress when it moved by a twentieth or more, or reached the end. */
    public progress(node: Node, share: number): void {
        if (this.revealed || !(share >= 0)) return;
        const p = Math.min(1, share);
        if (p - this._progress < 0.05 && !(p === 1 && this._progress < 1)) return;
        this._progress = p;
        this._fire(node, 'ContentProgress', p);
    }

    private _fire(node: Node, event: ContentEventInfo['event'], progress: number, message?: string): void {
        if (!hasScriptListeners()) return;
        const [ch, name] = resolveEvent(event, CONTENT_CHANNEL);
        const from = parseUrlKey(this.key)?.url ?? this.key;
        const info: ContentEventInfo = { source: 'content', event, node, from, progress, ...(message ? { message } : {}) };
        ch.fire(name, [info], node);
    }
}
