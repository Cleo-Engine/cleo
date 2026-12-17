// Payloads read from an address while the application runs, instead of from its own build file: a Point Cloud, a
// Gaussian Splats or a Volume Scan node a Data Binding gave an address asks for the id `url:<sign-in>:<address>` (urlContentKey), and the one
// opener installed here answers it for every kind registered (registerUrlPayloadKind).
//
// A Cleo-built file (a `.cgspl` or `.cgpts` container) is read by range, a part at a time, as the view asks: the
// same streaming as from the build file. Anything else is a raw capture, handed to the kind's raw builder (a worker
// that builds its detail levels in the player) when one is set, and refused otherwise.
//
// While a file opens, downloads or builds, its state is kept by id (urlLoadState), so a node can show its progress,
// and a raw capture's previews (thinned samples of what has arrived) are kept under ids of their own.

import { resetPayloadSource, setUrlPayloadOpener, URL_PAYLOAD_PREFIX, type PayloadSource } from './payloadSources';
import { containerPayloadSource } from './payloadContainer';
import { CONTENT_AUTHS, openUrl, type ByteProgress, type ContentAuth, type OpenedUrl } from './httpRanges';

/** The up axis a raw capture is built with ('auto': the one its format implies), and whether it is centred. */
export type UrlUp = 'auto' | 'y' | 'z' | '-y';
export const URL_UPS: readonly UrlUp[] = ['auto', 'y', 'z', '-y'];
export interface UrlContentOptions { up?: UrlUp; centre?: boolean }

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

/** What a raw builder is asked to build. */
export interface RawPayloadJob {
    kind: string;
    url: string;
    auth: ContentAuth;
    options: UrlContentOptions;
    /** The file as opened: its first bytes (all of it when `ranged` is false), size and version. */
    opened: OpenedUrl;
}

/** What a raw builder tells as it goes. */
export interface RawPayloadReport {
    progress(phase: 'downloading' | 'building', done: number, total: number): void;
    /** A preview of what has arrived so far, to draw meanwhile (each replaces the last). */
    preview(source: PayloadSource): void;
}

/** Builds a raw capture's payload from the file at an address. */
export type RawPayloadBuilder = (job: RawPayloadJob, report: RawPayloadReport) => Promise<PayloadSource>;

const kinds = new Map<string, string>();
const raws = new Map<string, RawPayloadBuilder>();
const states = new Map<string, UrlLoadState>();
/** Previews by their own id (`url:~<n>:...`), and the newest of each load. */
const previews = new Map<string, PayloadSource>();
let previewCount = 0;

const stateKey = (kind: string, id: string) => `${kind}\u0000${id}`;

/**
 * The id a node set to load from `url` asks for (empty when there is no address): `url:<sign-in>[;up=..][;centre=0]:<address>`.
 * The options only change what a raw capture is built as, so they are written only when not the defaults.
 */
export function urlContentKey(url: string, auth: ContentAuth = 'none', options: UrlContentOptions = {}): string {
    const address = url.trim();
    if (!address) return '';
    const up = options.up && options.up !== 'auto' ? `;up=${options.up}` : '';
    const centre = options.centre === false ? ';centre=0' : '';
    return `${URL_PAYLOAD_PREFIX}${auth}${up}${centre}:${address}`;
}

/** An address id's parts, or null when `id` does not name an address. */
export function parseUrlKey(id: string): { auth: ContentAuth; url: string; options: UrlContentOptions } | null {
    if (!id.startsWith(URL_PAYLOAD_PREFIX)) return null;
    const rest = id.slice(URL_PAYLOAD_PREFIX.length);
    const colon = rest.indexOf(':');
    if (colon < 0) return null;
    const [auth, ...flags] = rest.slice(0, colon).split(';') as [ContentAuth, ...string[]];
    if (!CONTENT_AUTHS.includes(auth)) return null;
    const options: UrlContentOptions = {};
    for (const flag of flags) {
        const [k, v] = flag.split('=');
        if (k === 'up' && URL_UPS.includes(v as UrlUp)) options.up = v as UrlUp;
        else if (k === 'centre') options.centre = v !== '0';
    }
    const url = rest.slice(colon + 1);
    return url ? { auth, url, options } : null;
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
    kinds.set(kind, magic);
    if (raw) raws.set(kind, raw);
    setUrlPayloadOpener(openUrlPayload);
}

/** Set (or clear) how raw captures of `kind` are built (the host's: the player's and Studio's own worker). */
export function setRawPayloadBuilder(kind: string, raw: RawPayloadBuilder | null): void {
    if (raw) raws.set(kind, raw); else raws.delete(kind);
}

function startsWithMagic(bytes: Uint8Array, magic: string): boolean {
    if (bytes.byteLength < magic.length) return false;
    for (let i = 0; i < magic.length; i++) if (bytes[i] !== (magic.charCodeAt(i) & 0x7f)) return false;
    return true;
}

/** Let go of a load's preview (its payload and its source). */
function dropPreview(kind: string, id: string): void {
    const was = states.get(stateKey(kind, id))?.preview;
    if (!was) return;
    previews.delete(was);
    resetPayloadSource(kind, was);
}

async function openUrlPayload(kind: string, id: string): Promise<PayloadSource | null> {
    const preview = previews.get(id);
    if (preview) return preview;
    const magic = kinds.get(kind);
    const parsed = parseUrlKey(id);
    if (!magic || !parsed) return null;
    const { url, auth, options } = parsed;
    setState(kind, id, { phase: 'opening', done: 0, total: 0, message: null, preview: null });
    const progress: ByteProgress = (done, total) => setState(kind, id, { phase: 'downloading', done, total });
    try {
        const opened = await openUrl(url, { auth, onProgress: progress });
        let source: PayloadSource;
        const raw = raws.get(kind);
        if (startsWithMagic(opened.prefix, magic)) {
            source = await containerPayloadSource(magic, opened.read);
        } else if (raw) {
            setState(kind, id, { phase: opened.ranged ? 'downloading' : 'building', done: 0, total: opened.ranged ? opened.size : 1 });
            source = await raw({ kind, url, auth, options, opened }, {
                progress: (phase, done, total) => setState(kind, id, { phase, done, total }),
                preview: next => {
                    dropPreview(kind, id);
                    const previewId = `${URL_PAYLOAD_PREFIX}~${++previewCount}:${id.slice(URL_PAYLOAD_PREFIX.length)}`;
                    previews.set(previewId, next);
                    setState(kind, id, { preview: previewId });
                },
            });
        } else {
            throw new Error(`${url} is not a Cleo ${kind === 'pointCloud' ? 'point cloud' : kind} file, and capture files cannot be built here`);
        }
        dropPreview(kind, id);
        setState(kind, id, { phase: 'ready', preview: null, message: null });
        return source;
    } catch (error) {
        dropPreview(kind, id);
        setState(kind, id, { phase: 'failed', preview: null, message: String((error as Error)?.message ?? error) });
        throw error;
    }
}
