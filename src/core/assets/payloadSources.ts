// Large binary payloads a node reads in parts, on demand, while the scene runs: where an asset's bytes come from is
// the host's business, and the node only asks for a part by number. Studio reads its own stored copy a slice at a
// time; a published application reads game.bin by range; a test hands bytes over from memory.
//
// One resolver per kind ('pointCloud', 'splats', ...), set by the host. A source, once resolved for an id, is
// kept until it is reset: its header was read once and every part read after goes through it.
//
// A leaf: it imports nothing, so a feature module can read it without reaching any other core module.

/** An asset's payload: its header (the asset's own description of its parts), and each part's bytes on request. */
export interface PayloadSource {
    /** The header the parts are described by, already parsed (its shape is the kind's own). */
    readonly header: unknown;
    /** Part `part`'s bytes. Each call is a read: callers keep what they need. */
    read(part: number): Promise<Uint8Array>;
}

/** Finds the payload of asset `id`, or null when there is none (a missing asset, an application built without it). */
export type PayloadResolver = (id: string) => Promise<PayloadSource | null>;

const resolvers = new Map<string, PayloadResolver>();
const sources = new Map<string, Promise<PayloadSource | null>>();
/** Opens an id naming an address (`url:...`, see remotePayloads.ts) for any kind, whatever the host's resolver. */
let urlOpener: ((kind: string, id: string) => Promise<PayloadSource | null>) | null = null;
/** What an address id starts with. */
export const URL_PAYLOAD_PREFIX = 'url:';
const listeners = new Set<(kind: string) => void>();
let version = 0;

const keyOf = (kind: string, id: string) => `${kind}\u0000${id}`;

/**
 * Where the payloads of `kind` come from from now on (null: nowhere). Every source already resolved for that kind
 * is dropped, and the nodes that read one are told to ask again ({@link onPayloadSourcesChanged}).
 */
export function setPayloadResolver(kind: string, resolve: PayloadResolver | null): void {
    if (resolve) resolvers.set(kind, resolve); else resolvers.delete(kind);
    resetPayloadSources(kind);
}

/**
 * Where ids naming an address (`url:...`) are opened from now on, for every kind (null: nowhere). Address sources
 * already resolved are dropped, and their nodes asked again.
 */
export function setUrlPayloadOpener(open: ((kind: string, id: string) => Promise<PayloadSource | null>) | null): void {
    if (open === urlOpener) return;
    urlOpener = open;
    let dropped = false;
    for (const key of [...sources.keys()]) {
        if (key.slice(key.indexOf('\u0000') + 1).startsWith(URL_PAYLOAD_PREFIX)) { sources.delete(key); dropped = true; }
    }
    if (dropped) { version++; for (const cb of [...listeners]) cb('*'); }
}

/** Whether a resolver is set for `kind`. */
export function hasPayloadResolver(kind: string): boolean {
    return resolvers.has(kind);
}

/**
 * The payload of asset `id` of `kind`, or null. Resolved once and shared: two nodes showing the same asset read
 * through one source. A resolver that fails is not remembered, so a later call tries again.
 */
export function payloadSource(kind: string, id: string): Promise<PayloadSource | null> {
    const key = keyOf(kind, id);
    const known = sources.get(key);
    if (known) return known;
    const resolve: PayloadResolver | undefined = id.startsWith(URL_PAYLOAD_PREFIX) && urlOpener
        ? (address => urlOpener!(kind, address)) : resolvers.get(kind);
    if (!resolve) return Promise.resolve(null);
    const pending = resolve(id).catch(error => {
        if (sources.get(key) === pending) sources.delete(key);
        throw error;
    });
    sources.set(key, pending);
    return pending;
}

/**
 * Forget the resolved sources of `kind` (every kind when absent): an asset was replaced or deleted, or the
 * project changed. Their nodes are told, and read again from a fresh source.
 */
export function resetPayloadSources(kind?: string): void {
    if (kind === undefined) sources.clear();
    else for (const key of [...sources.keys()]) if (key.startsWith(`${kind}\u0000`)) sources.delete(key);
    version++;
    for (const cb of [...listeners]) cb(kind ?? '*');
}

/** Forget one asset's source (it was re-imported, or deleted). */
export function resetPayloadSource(kind: string, id: string): void {
    sources.delete(keyOf(kind, id));
    version++;
    for (const cb of [...listeners]) cb(kind);
}

/**
 * Bumped by every reset: a reader that keeps a source compares it each frame and asks again when it moved, with no
 * subscription to forget.
 */
export function payloadSourcesVersion(): number {
    return version;
}

/** Call `cb(kind)` whenever sources of a kind are reset ('*': all of them). Returns the unsubscribe. */
export function onPayloadSourcesChanged(cb: (kind: string) => void): () => void {
    listeners.add(cb);
    return () => { listeners.delete(cb); };
}

/** A source over bytes already in memory: a header and its parts (tests, a payload built on the spot). */
export function memoryPayloadSource(header: unknown, parts: readonly Uint8Array[]): PayloadSource {
    return {
        header,
        read: async part => {
            const bytes = parts[part];
            if (!bytes) throw new Error(`No part ${part} (the payload has ${parts.length})`);
            return bytes;
        },
    };
}
