// Reading a file at an address while an application runs: whole, with its progress, or a range at a time when the
// server answers Range requests. What a node that loads from a URL reads through (remotePayloads.ts).
//
// A leaf: it imports only a type, so any feature and the player can use it without reaching other core modules.

import type { RangeReader } from './payloadContainer';

/** How a request signs in: not at all (the address is public), or with the page's cookies for that server. */
export type ContentAuth = 'none' | 'cookies';
export const CONTENT_AUTHS: readonly ContentAuth[] = ['none', 'cookies'];

/** Bytes asked for first: a Cleo file's header usually fits, and a server that ignores Range shows it at once. */
export const PROBE_BYTES = 64 * 1024;

/** Called as a download goes: bytes so far, and the whole size when the server said it (0 when it did not). */
export type ByteProgress = (done: number, total: number) => void;

/** The request options a sign-in choice asks for. */
export function requestInit(auth: ContentAuth, headers?: Record<string, string>, signal?: AbortSignal): RequestInit {
    return {
        mode: 'cors',
        credentials: auth === 'cookies' ? 'include' : 'same-origin',
        ...(headers ? { headers } : {}),
        ...(signal ? { signal } : {}),
    };
}

/** `bytes a-b/size` as its parts; null when absent or unreadable (an unknown `*` size included). */
export function parseContentRange(header: string | null): { start: number; end: number; size: number } | null {
    const m = header ? /^\s*bytes\s+(\d+)-(\d+)\/(\d+)\s*$/i.exec(header) : null;
    return m ? { start: Number(m[1]), end: Number(m[2]), size: Number(m[3]) } : null;
}

const encoded = (res: Response) => {
    const e = res.headers.get('content-encoding');
    return !!e && e.toLowerCase() !== 'identity';
};

/**
 * Why a request to `url` failed, in words: a fetch that throws (rather than answering) is the server refusing this
 * page's origin, the address being wrong, or the network being down, and the browser does not say which.
 */
export function fetchFailure(url: string, error: unknown): Error {
    if ((error as { name?: string })?.name === 'AbortError') return error as Error;
    const why = String((error as Error)?.message ?? error);
    return new Error(`Could not read ${url} (${why}). The server may be offline, or it does not allow this page's ` +
        `origin to read it (CORS: it must send Access-Control-Allow-Origin, and expose Content-Range for range reads).`);
}

async function request(url: string, init: RequestInit): Promise<Response> {
    try {
        return await fetch(url, init);
    } catch (error) {
        throw fetchFailure(url, error);
    }
}

/**
 * A body into one buffer, reporting `onProgress`. Streamed into a buffer of the announced length, so the file is
 * never held twice; grown as it comes when the length is unknown or the body is encoded (its decoded length is not
 * the header's).
 */
export async function readBody(res: Response, onProgress?: ByteProgress, signal?: AbortSignal): Promise<Uint8Array> {
    const announced = Number(res.headers.get('content-length'));
    const total = !encoded(res) && announced > 0 ? announced : 0;
    if (!res.body) {
        const bytes = new Uint8Array(await res.arrayBuffer());
        onProgress?.(bytes.byteLength, bytes.byteLength);
        return bytes;
    }
    let out = new Uint8Array(total || 1 << 20);
    let pos = 0;
    const reader = res.body.getReader();
    try {
        for (;;) {
            if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
            const { done, value } = await reader.read();
            if (done) break;
            if (pos + value.byteLength > out.byteLength) {
                if (total) throw new Error(`${res.url || 'The file'} is longer than its server said (${total} bytes)`);
                const grown = new Uint8Array(Math.max(out.byteLength * 2, pos + value.byteLength));
                grown.set(out.subarray(0, pos));
                out = grown;
            }
            out.set(value, pos);
            pos += value.byteLength;
            onProgress?.(pos, total);
        }
    } catch (error) {
        void reader.cancel().catch(() => {});
        throw error;
    }
    if (total && pos !== total) throw new Error(`${res.url || 'The file'} ended early: ${pos} of ${total} bytes`);
    onProgress?.(pos, pos);
    return pos === out.byteLength ? out : out.slice(0, pos);
}

/** The whole file at `url`, reporting `onProgress` as it arrives. */
export async function fetchBytes(url: string, options: { auth?: ContentAuth; onProgress?: ByteProgress; signal?: AbortSignal } = {}): Promise<Uint8Array> {
    const res = await request(url, requestInit(options.auth ?? 'none', undefined, options.signal));
    if (!res.ok) throw new Error(`Could not read ${url} (HTTP ${res.status})`);
    return readBody(res, options.onProgress, options.signal);
}

/** A file at an address opened for reading: by range, or whole when the server would not answer a range. */
export interface OpenedUrl {
    /** Reads bytes `o .. o + l` of the file. */
    read: RangeReader;
    /** The file's size in bytes. */
    size: number;
    /** Whether reads go to the server a range at a time (false: the whole file was read into memory). */
    ranged: boolean;
    /** The first bytes of the file (at least the probe's, or all of it). */
    prefix: Uint8Array;
    /** The file's version as the server named it (its ETag), when it did. */
    etag: string | null;
}

/**
 * Open the file at `url`. The first request asks for its first {@link PROBE_BYTES}: a server that answers with those
 * (206) is read by range from then on, each answer checked to be the bytes asked of the same file (its size, and its
 * ETag when it had one); one that answers with the whole file (200) ignored the Range, and that answer is read whole,
 * reporting `onProgress`.
 */
export async function openUrl(url: string, options: { auth?: ContentAuth; onProgress?: ByteProgress; signal?: AbortSignal } = {}): Promise<OpenedUrl> {
    const auth = options.auth ?? 'none';
    const res = await request(url, requestInit(auth, { Range: `bytes=0-${PROBE_BYTES - 1}` }, options.signal));
    if (res.status === 206) {
        const range = parseContentRange(res.headers.get('content-range'));
        if (range && range.start === 0 && !encoded(res)) {
            const prefix = new Uint8Array(await res.arrayBuffer());
            const size = range.size;
            const etag = res.headers.get('etag');
            if (range.end + 1 >= size) {
                options.onProgress?.(prefix.byteLength, size);
                return { read: bytesReader(prefix, url), size, ranged: false, prefix, etag };
            }
            return { read: rangeReader(url, auth, size, etag), size, ranged: true, prefix, etag };
        }
        // A range we cannot use (an encoded body, an unknown size): read the file whole instead.
        void res.body?.cancel().catch(() => {});
        return wholeOf(await request(url, requestInit(auth, undefined, options.signal)), url, options);
    }
    return wholeOf(res, url, options);
}

async function wholeOf(res: Response, url: string, options: { onProgress?: ByteProgress; signal?: AbortSignal }): Promise<OpenedUrl> {
    if (!res.ok) throw new Error(`Could not read ${url} (HTTP ${res.status})`);
    const bytes = await readBody(res, options.onProgress, options.signal);
    return { read: bytesReader(bytes, url), size: bytes.byteLength, ranged: false, prefix: bytes, etag: res.headers.get('etag') };
}

function bytesReader(bytes: Uint8Array, url: string): RangeReader {
    return async (o, l) => {
        if (o < 0 || o + l > bytes.byteLength) throw new Error(`Bytes ${o}..${o + l} are past the end of ${url} (${bytes.byteLength})`);
        return bytes.subarray(o, o + l);
    };
}

/** Reads of the file at `url` by range, each checked to be exactly the bytes asked of the same file. */
function rangeReader(url: string, auth: ContentAuth, size: number, etag: string | null): RangeReader {
    return async (o, l) => {
        if (o < 0 || o + l > size) throw new Error(`Bytes ${o}..${o + l} are past the end of ${url} (${size})`);
        if (l === 0) return new Uint8Array(0);
        const ask = () => request(url, requestInit(auth, { Range: `bytes=${o}-${o + l - 1}` }));
        let res: Response;
        try { res = await ask(); }
        catch { res = await ask(); } // one retry: a dropped connection, not a wrong answer
        const range = parseContentRange(res.headers.get('content-range'));
        const tag = res.headers.get('etag');
        if (res.status !== 206 || !range || range.start !== o || range.end !== o + l - 1 || range.size !== size ||
            encoded(res) || (etag && tag && tag !== etag)) {
            void res.body?.cancel().catch(() => {});
            throw new Error(`${url} changed while it was being read (HTTP ${res.status})`);
        }
        const bytes = new Uint8Array(await res.arrayBuffer());
        if (bytes.byteLength !== l) throw new Error(`${url} answered ${bytes.byteLength} bytes for a range of ${l}`);
        return bytes;
    };
}
