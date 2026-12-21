// How a live data source gets its messages: a WebSocket, Server-Sent Events, polling over HTTP, an MQTT broker over a
// WebSocket, the page that embeds the application, or a recording played back. Each one reconnects by itself, with a
// growing pause, and says what it is doing (DataSourceStatus). The platform's sockets, EventSource, fetch and timers
// come in through TransportEnv, so tests run every transport against fakes and a manual clock.

import type { Scheduler } from "../netsync/time";
import { DISCONNECT, MqttReader, PINGREQ, encodeConnect, encodePuback, encodeSubscribe } from "./mqtt";
import type { DataSourceDef, MessageMeta } from "./source";

/** What a source is doing. `waiting`: for the page (its records, or the token it signs in with). */
export type DataSourceStatus = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'waiting' | 'closed' | 'error';

export interface TransportSink {
    message(payload: unknown, meta?: MessageMeta): void;
    status(status: DataSourceStatus, detail?: string): void;
}

/** The smallest WebSocket a transport needs: the browser's, or a test's. */
export interface SocketLike {
    binaryType: string;
    readonly readyState: number;
    onopen: ((e: unknown) => void) | null;
    onmessage: ((e: { data: unknown }) => void) | null;
    onclose: ((e: { code?: number; reason?: string }) => void) | null;
    onerror: ((e: unknown) => void) | null;
    send(data: string | Uint8Array): void;
    close(): void;
}
export type SocketFactory = (url: string, protocols?: string[]) => SocketLike;

export interface EventSourceLike {
    readonly readyState: number;
    onopen: ((e: unknown) => void) | null;
    onmessage: ((e: { data: unknown }) => void) | null;
    onerror: ((e: unknown) => void) | null;
    close(): void;
}
export type EventSourceFactory = (url: string, withCredentials: boolean) => EventSourceLike;

export type FetchLike = (url: string, init: { headers: Record<string, string>; credentials: 'include' | 'same-origin' }) =>
    Promise<{ ok: boolean; status: number; headers: { get(name: string): string | null }; text(): Promise<string> }>;

export interface TransportEnv {
    scheduler: Scheduler;
    socket?: SocketFactory;
    eventSource?: EventSourceFactory;
    fetch?: FetchLike;
    /** The token the source signs in with, when the page has handed one over. */
    token(): string | null;
    /** A client id for the MQTT broker. */
    clientId(): string;
}

export interface DataTransport {
    close(): void;
}

/** Pauses between reconnects, in milliseconds; the last repeats. */
export const RECONNECT_BACKOFF = [500, 1000, 2000, 5000, 10000];

/** The platform's own: the browser's WebSocket, EventSource and fetch, when it has them. */
export function platformTransportEnv(scheduler: Scheduler, token: () => string | null, clientId: () => string): TransportEnv {
    const g = globalThis as any;
    return {
        scheduler, token, clientId,
        ...(typeof g.WebSocket === 'function' ? { socket: (url: string, protocols?: string[]) => new g.WebSocket(url, protocols) as SocketLike } : {}),
        ...(typeof g.EventSource === 'function' ? { eventSource: (url: string, withCredentials: boolean) => new g.EventSource(url, { withCredentials }) as EventSourceLike } : {}),
        ...(typeof g.fetch === 'function' ? { fetch: (url: string, init: any) => g.fetch(url, init) } : {}),
    };
}

/** `url` with the token in its query, as a WebSocket or EventSource must carry it (they cannot send headers). */
function withToken(def: DataSourceDef, url: string, token: string | null): string {
    if (def.auth !== 'token' || !token) return url;
    try {
        const u = new URL(url);
        u.searchParams.set(def.tokenParam, token);
        return u.toString();
    } catch {
        return url + (url.includes('?') ? '&' : '?') + `${encodeURIComponent(def.tokenParam)}=${encodeURIComponent(token)}`;
    }
}

/**
 * Keep a link up: `connect` makes one and calls `down` when it is lost; this waits (longer each time, until a link
 * stays up) and makes another, until closed.
 */
function reconnecting(env: TransportEnv, sink: TransportSink, connect: (up: () => void, down: (detail?: string) => void) => () => void): DataTransport {
    let closed = false, attempt = 0, timer: unknown = null;
    let stop: (() => void) | null = null;
    const start = () => {
        timer = null;
        if (closed) return;
        sink.status(attempt === 0 ? 'connecting' : 'reconnecting');
        let ended = false;
        stop = connect(
            () => { attempt = 0; sink.status('open'); },
            detail => {
                if (ended || closed) return;
                ended = true;
                stop = null;
                const wait = RECONNECT_BACKOFF[Math.min(attempt++, RECONNECT_BACKOFF.length - 1)];
                sink.status('reconnecting', detail);
                timer = env.scheduler.setTimeout(start, wait);
            },
        );
    };
    start();
    return {
        close() {
            closed = true;
            if (timer !== null) env.scheduler.clearTimeout(timer);
            stop?.();
            stop = null;
            sink.status('closed');
        },
    };
}

function webSocketTransport(def: DataSourceDef, sink: TransportSink, env: TransportEnv): DataTransport {
    const make = env.socket;
    if (!make) { sink.status('error', 'This platform has no WebSocket.'); return { close() {} }; }
    return reconnecting(env, sink, (up, down) => {
        let socket: SocketLike;
        try { socket = make(withToken(def, def.url, env.token())); }
        catch (e) { down(`Cannot open ${def.url}: ${(e as Error)?.message ?? e}`); return () => {}; }
        socket.binaryType = 'arraybuffer';
        socket.onopen = () => up();
        socket.onmessage = e => sink.message(e.data);
        socket.onerror = () => { /* the close that follows says it */ };
        socket.onclose = e => down(e?.reason || (e?.code ? `closed (${e.code})` : 'closed'));
        return () => { socket.onclose = null; socket.onmessage = null; try { socket.close(); } catch { /* already */ } };
    });
}

function sseTransport(def: DataSourceDef, sink: TransportSink, env: TransportEnv): DataTransport {
    const make = env.eventSource;
    if (!make) { sink.status('error', 'This platform has no EventSource.'); return { close() {} }; }
    return reconnecting(env, sink, (up, down) => {
        let source: EventSourceLike;
        try { source = make(withToken(def, def.url, env.token()), def.auth === 'cookies'); }
        catch (e) { down(`Cannot open ${def.url}: ${(e as Error)?.message ?? e}`); return () => {}; }
        source.onopen = () => up();
        source.onmessage = e => sink.message(e.data);
        // The browser retries a dropped stream by itself (readyState CONNECTING); one it gave up on (CLOSED, 2) is ours.
        source.onerror = () => { if (source.readyState === 2) down('the stream closed'); else sink.status('reconnecting'); };
        return () => { source.onmessage = null; source.onerror = null; source.close(); };
    });
}

function httpTransport(def: DataSourceDef, sink: TransportSink, env: TransportEnv): DataTransport {
    const fetchFn = env.fetch;
    if (!fetchFn) { sink.status('error', 'This platform has no fetch.'); return { close() {} }; }
    let closed = false, timer: unknown = null, etag: string | null = null, failures = 0;
    const poll = async () => {
        timer = null;
        if (closed) return;
        const headers: Record<string, string> = {};
        const token = env.token();
        if (def.auth === 'token' && token) headers.Authorization = `Bearer ${token}`;
        if (etag) headers['If-None-Match'] = etag;
        let wait = def.pollSeconds * 1000;
        try {
            const res = await fetchFn(def.url, { headers, credentials: def.auth === 'cookies' ? 'include' : 'same-origin' });
            if (closed) return;
            if (res.status === 304) { /* nothing new */ }
            else if (!res.ok) throw new Error(`HTTP ${res.status}`);
            else {
                etag = res.headers.get('ETag');
                const text = await res.text();
                if (closed) return;
                sink.message(text);
            }
            if (failures > 0 || !opened) sink.status('open');
            opened = true;
            failures = 0;
        } catch (e) {
            if (closed) return;
            wait = Math.max(wait, RECONNECT_BACKOFF[Math.min(failures++, RECONNECT_BACKOFF.length - 1)]);
            sink.status('reconnecting', (e as Error)?.message ?? String(e));
        }
        if (!closed) timer = env.scheduler.setTimeout(() => { void poll(); }, wait);
    };
    let opened = false;
    sink.status('connecting');
    void poll();
    return {
        close() {
            closed = true;
            if (timer !== null) env.scheduler.clearTimeout(timer);
            sink.status('closed');
        },
    };
}

/** Seconds between the pings an MQTT link keeps itself alive with. */
const MQTT_KEEP_ALIVE = 30;

function mqttTransport(def: DataSourceDef, sink: TransportSink, env: TransportEnv): DataTransport {
    const make = env.socket;
    if (!make) { sink.status('error', 'This platform has no WebSocket.'); return { close() {} }; }
    if (def.topics.length === 0) { sink.status('error', 'Name at least one topic to subscribe to.'); return { close() {} }; }
    return reconnecting(env, sink, (up, down) => {
        let socket: SocketLike;
        try { socket = make(def.url, ['mqtt']); }
        catch (e) { down(`Cannot open ${def.url}: ${(e as Error)?.message ?? e}`); return () => {}; }
        socket.binaryType = 'arraybuffer';
        const reader = new MqttReader();
        let ping: unknown = null;
        const keepAlive = () => {
            ping = env.scheduler.setTimeout(() => {
                try { socket.send(PINGREQ); } catch { /* the close says it */ }
                keepAlive();
            }, MQTT_KEEP_ALIVE * 750);
        };
        socket.onopen = () => {
            const token = def.auth === 'token' ? env.token() : null;
            socket.send(encodeConnect({ clientId: env.clientId(), username: def.username || (token ? 'token' : undefined), password: token ?? undefined, keepAlive: MQTT_KEEP_ALIVE }));
        };
        socket.onmessage = e => {
            const bytes = e.data instanceof ArrayBuffer ? new Uint8Array(e.data) : e.data instanceof Uint8Array ? e.data : null;
            if (!bytes) return;
            for (const p of reader.push(bytes)) {
                if (p.kind === 'connack') {
                    if (p.returnCode !== 0) { down(`The broker refused the connection (code ${p.returnCode}).`); return; }
                    socket.send(encodeSubscribe(1, def.topics));
                    keepAlive();
                    up();
                } else if (p.kind === 'publish') {
                    if (p.qos === 1) socket.send(encodePuback(p.packetId));
                    sink.message(p.payload, { topic: p.topic });
                }
            }
        };
        socket.onerror = () => { /* the close that follows says it */ };
        socket.onclose = e => down(e?.reason || 'the broker closed the connection');
        return () => {
            if (ping !== null) env.scheduler.clearTimeout(ping);
            socket.onclose = null; socket.onmessage = null;
            try { socket.send(DISCONNECT); socket.close(); } catch { /* already */ }
        };
    });
}

/** The source's recording, played on the scheduler's clock from its first message, again and again unless told not to. */
function recordingTransport(def: DataSourceDef, sink: TransportSink, env: TransportEnv): DataTransport {
    const messages = [...(def.recording ?? [])].sort((a, b) => a.t - b.t);
    if (messages.length === 0) { sink.status('error', 'The source has no recording.'); return { close() {} }; }
    const loop = def.loopRecording !== false;
    const length = messages[messages.length - 1].t;
    let closed = false, timer: unknown = null, index = 0, startedAt = env.scheduler.now();
    const next = () => {
        timer = null;
        if (closed) return;
        const elapsed = (env.scheduler.now() - startedAt) / 1000;
        while (index < messages.length && messages[index].t <= elapsed + 1e-6) {
            const m = messages[index++];
            sink.message(m.payload, m.topic ? { topic: m.topic } : {});
        }
        if (index >= messages.length) {
            if (!loop) return;
            // Round again a beat after the last message, so the last and the first are not one moment.
            index = 0;
            startedAt += (length + Math.max(0.5, length / Math.max(1, messages.length))) * 1000;
        }
        const due = startedAt + messages[index].t * 1000;
        timer = env.scheduler.setTimeout(next, Math.max(0, due - env.scheduler.now()));
    };
    sink.status('open', 'Playing its recording');
    next();
    return {
        close() {
            closed = true;
            if (timer !== null) env.scheduler.clearTimeout(timer);
            sink.status('closed');
        },
    };
}

/** Start getting `def`'s messages into `sink`. */
export function openTransport(def: DataSourceDef, sink: TransportSink, env: TransportEnv): DataTransport {
    if (def.useRecording || def.transport === 'recording') return recordingTransport(def, sink, env);
    if (def.transport === 'page') { sink.status('waiting', 'Waiting for the page'); return { close() { sink.status('closed'); } }; }
    if (!def.url) { sink.status('error', 'The source has no address.'); return { close() {} }; }
    switch (def.transport) {
        case 'websocket': return webSocketTransport(def, sink, env);
        case 'sse': return sseTransport(def, sink, env);
        case 'http': return httpTransport(def, sink, env);
        case 'mqtt': return mqttTransport(def, sink, env);
    }
    sink.status('error', `Unknown transport '${def.transport}'.`);
    return { close() {} };
}
