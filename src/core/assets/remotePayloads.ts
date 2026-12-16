// Payloads read from an address while the application runs, instead of from its own build file: a Point Cloud or a
// Gaussian Splats node whose source is a URL asks for the id `url:<sign-in>:<address>` (urlContentKey), and the one
// opener installed here answers it for every kind registered (registerUrlPayloadKind).
//
// A Cleo-built file (a `.cgspl` or `.cgpts` container) is read by range, a part at a time, as the view asks: the
// same streaming as from the build file. Anything else is a raw capture, handed to the kind's raw builder (a worker
// that builds its detail levels in the player) when one is set, and refused otherwise.
//
// While a file opens, downloads or builds, its state is kept by id (urlLoadState), so a node can show its progress.

import { setUrlPayloadOpener, URL_PAYLOAD_PREFIX, type PayloadSource } from './payloadSources';
import { containerPayloadSource } from './payloadContainer';
import { CONTENT_AUTHS, openUrl, type ByteProgress, type ContentAuth, type OpenedUrl } from './httpRanges';

/** Where an address load is. */
export type UrlLoadPhase = 'opening' | 'downloading' | 'building' | 'ready' | 'failed';

export interface UrlLoadState {
    phase: UrlLoadPhase;
    /** Bytes downloaded, or the build's share done (0..1) while building. */
    done: number;
    /** The download's size in bytes (0 when unknown), or 1 while building. */
    total: number;
    message: string | null;
    /**
     * While a raw file builds: the id of a thinned preview of what has arrived so far (a payload of its own), which a
     * node set to show while streaming draws meanwhile; it changes as the preview grows. Null when there is none.
     */
    preview: string | null;
}

/** Builds a raw capture's payload from the file (a raw builder reports its share done, 0..1, and its previews). */
export type RawPayloadBuilder = (file: OpenedUrl, url: string, report: {
    progress(done: number): void;
    /** A new preview payload, ready to read under `id`. */
    preview(id: string): void;
}) => Promise<PayloadSource>;

interface KindEntry { magic: string; raw: RawPayloadBuilder | null }

const kinds = new Map<string, KindEntry>();
const states = new Map<string, UrlLoadState>();

const stateKey = (kind: string, id: string) => `${kind}\u0000${id}`;

/** The id a node set to load from `url` asks for (empty when there is no address). */
export function urlContentKey(url: string, auth: ContentAuth = 'none'): string {
    const address = url.trim();
    return address ? `${URL_PAYLOAD_PREFIX}${auth}:${address}` : '';
}

/** An address id's parts, or null when `id` does not name an address. */
export function parseUrlKey(id: string): { auth: ContentAuth; url: string } | null {
    if (!id.startsWith(URL_PAYLOAD_PREFIX)) return null;
    const rest = id.slice(URL_PAYLOAD_PREFIX.length);
    const colon = rest.indexOf(':');
    const auth = rest.slice(0, colon) as ContentAuth;
    if (colon < 0 || !CONTENT_AUTHS.includes(auth)) return null;
    const url = rest.slice(colon + 1);
    return url ? { auth, url } : null;
}

/** The state of the address load `id` of `kind`, or null before it started (or for an id that is not an address). */
export function urlLoadState(kind: string, id: string): UrlLoadState | null {
    return states.get(stateKey(kind, id)) ?? null;
}

function setState(kind: string, id: string, patch: Partial<UrlLoadState>): void {
    const key = stateKey(kind, id);
    const was = states.get(key) ?? { phase: 'opening', done: 0, total: 0, message: null, preview: null };
    states.set(key, { ...was, ...patch });
}

/**
 * Let ids naming an address be read for `kind`: a container of `magic` by range, and anything else through `raw`
 * (null: refused). Installs the opener the first time.
 */
export function registerUrlPayloadKind(kind: string, magic: string, raw: RawPayloadBuilder | null = null): void {
    kinds.set(kind, { magic, raw: raw ?? kinds.get(kind)?.raw ?? null });
    setUrlPayloadOpener(openUrlPayload);
}

/** Set (or clear) the raw builder of a kind already registered. */
export function setRawPayloadBuilder(kind: string, raw: RawPayloadBuilder | null): void {
    const entry = kinds.get(kind);
    if (entry) entry.raw = raw;
}

function startsWithMagic(bytes: Uint8Array, magic: string): boolean {
    if (bytes.byteLength < magic.length) return false;
    for (let i = 0; i < magic.length; i++) if (bytes[i] !== (magic.charCodeAt(i) & 0x7f)) return false;
    return true;
}

async function openUrlPayload(kind: string, id: string): Promise<PayloadSource | null> {
    const entry = kinds.get(kind);
    const parsed = parseUrlKey(id);
    if (!entry || !parsed) return null;
    const { url, auth } = parsed;
    setState(kind, id, { phase: 'opening', done: 0, total: 0, message: null, preview: null });
    const progress: ByteProgress = (done, total) => setState(kind, id, { phase: 'downloading', done, total });
    try {
        const opened = await openUrl(url, { auth, onProgress: progress });
        let source: PayloadSource;
        if (startsWithMagic(opened.prefix, entry.magic)) {
            source = await containerPayloadSource(entry.magic, opened.read);
        } else if (entry.raw) {
            setState(kind, id, { phase: 'building', done: 0, total: 1 });
            source = await entry.raw(opened, url, {
                progress: done => setState(kind, id, { phase: 'building', done: Math.min(1, Math.max(0, done)), total: 1 }),
                preview: previewId => setState(kind, id, { preview: previewId }),
            });
        } else {
            throw new Error(`${url} is not a Cleo ${kind === 'pointCloud' ? 'point cloud' : kind} file`);
        }
        setState(kind, id, { phase: 'ready', preview: null, message: null });
        return source;
    } catch (error) {
        setState(kind, id, { phase: 'failed', preview: null, message: String((error as Error)?.message ?? error) });
        throw error;
    }
}
