// The live data hub: the application's data sources (config.data.sources, src/core/data/dataConfig.ts), each opened
// while something reads it and closed once nothing has for a while, and the latest reading of every thing each one
// reports.
//
// - Data Binding nodes read it every frame (`use`), which keeps their source open; a script holds one open with
//   `Data.hold`. A source nobody has read for `idleSeconds` closes.
// - Records arrive from the source's transport (transports.ts), from the page that embeds the application (`push`, the
//   `page` transport), or from a script (`Data.push`). Each is read through the source's settings (source.ts).
// - A script hears each record on the `data` channel: `data:<source name>`, the record its argument.
//
// One hub per engine: feeds outlive the scenes that read them.

import { Events, getChannel } from "../core/events/hub";
import { dataHubAccess, dataSourceConfig, onDataSourceConfig, setDataHubAccess, type DataHubAccess } from "../core/data/dataConfig";
import { realScheduler, type Scheduler } from "../netsync/time";
import { parseDataSourceDef, readRecords, type DataRecord, type DataSourceDef, type MessageMeta } from "./source";
import { openTransport, platformTransportEnv, type DataSourceStatus, type DataTransport, type TransportEnv } from "./transports";

/** The channel records are heard on: `data:<source name>`. */
export const DATA_CHANNEL = 'data';

/** Everything the hub knows about one source. */
export interface DataSourceState {
    readonly def: DataSourceDef;
    status: DataSourceStatus;
    /** Why, when it is not open: the last error, or what it waits for. */
    detail: string;
    /** Bumped by every record it takes: what a binding compares to know whether to write again. */
    version: number;
    /** The latest record of each thing, by key. */
    readonly latest: Map<string, DataRecord>;
    /** The latest record of any thing. */
    last: DataRecord | null;
    /** The last few records of each thing, oldest first. */
    readonly history: Map<string, DataRecord[]>;
    /** Records taken since it opened, and messages it could read nothing from. */
    received: number;
    unreadable: number;
}

interface Entry extends DataSourceState {
    transport: DataTransport | null;
    token: string | null;
    holds: Set<symbol>;
    connection?: symbol;
    /** Scheduler time it was last read. */
    lastUsed: number;
    /** Who hears its messages as they arrive, before they are read (Studio's Record). */
    taps: Set<(payload: unknown, meta: MessageMeta) => void>;
    /** The keys each recent version changed, oldest first (see {@link DataHub.changedKeys}). */
    changes: { version: number; keys: string[] }[];
    /** Keys the change log holds, all versions together. */
    changeKeys: number;
}

/** How far back the change log reaches: versions, and keys in them all. Past either, a reader writes everything again. */
const CHANGE_VERSIONS = 256;
const CHANGE_KEYS = 200_000;

export interface DataHubOptions {
    scheduler?: Scheduler;
    /** The platform's sockets and fetch, or a test's. */
    env?: Partial<Omit<TransportEnv, 'scheduler' | 'token' | 'clientId'>>;
    /** Seconds a source stays open with nobody reading it. Default 5. */
    idleSeconds?: number;
    /** Records kept per thing. Default 64. */
    historyLength?: number;
}

export class DataHub implements DataHubAccess {
    /** @internal Supplied by the live data feature. Standalone hubs have no attachment. */
    public attachmentSignal?: () => AbortSignal | undefined;
    private readonly _subscriptions = new Set<() => void>();
    private readonly _entries = new Map<string, Entry>();
    private readonly _byName = new Map<string, Entry>();
    private readonly _scheduler: Scheduler;
    private readonly _env: DataHubOptions['env'];
    private readonly _idleMs: number;
    private readonly _historyLength: number;
    private _sweep: unknown = null;
    private readonly _clientId = `cleo-${Math.random().toString(36).slice(2, 10)}`;

    constructor(options: DataHubOptions = {}) {
        this._scheduler = options.scheduler ?? realScheduler;
        this._env = options.env;
        this._idleMs = Math.max(0.1, options.idleSeconds ?? 5) * 1000;
        this._historyLength = Math.max(1, Math.floor(options.historyLength ?? 64));
    }

    // ---- Sources ---------------------------------------------------------------------------------------

    /** Take these sources' settings. A source whose settings changed starts again; one no longer listed closes. */
    public configure(list: readonly unknown[]): void {
        const defs = list.map(parseDataSourceDef).filter((d): d is DataSourceDef => !!d);
        const keep = new Set(defs.map(d => d.id));
        for (const [id, e] of this._entries) if (!keep.has(id)) { this._close(e); this._entries.delete(id); }
        for (const def of defs) {
            const old = this._entries.get(def.id);
            if (old && JSON.stringify(old.def) === JSON.stringify(def)) continue;
            const wasOpen = !!old?.transport;
            if (old) this._close(old);
            const entry: Entry = {
                def, status: 'idle', detail: '', version: 0, latest: new Map(), last: null, history: new Map(),
                received: 0, unreadable: 0, transport: null, token: old?.token ?? null, holds: old?.holds ?? new Set(), lastUsed: this._scheduler.now(),
                taps: old?.taps ?? new Set(), changes: [], changeKeys: 0,
            };
            this._entries.set(def.id, entry);
            if (wasOpen || entry.holds.size > 0) this._open(entry);
        }
        this._byName.clear();
        for (const e of this._entries.values()) this._byName.set(e.def.name, e);
    }

    /** Every source's settings. */
    public get sources(): DataSourceDef[] { return [...this._entries.values()].map(e => e.def); }

    /** A source by name or id, or null. Reading does not open it. */
    public state(source: string): DataSourceState | null {
        return this._find(source);
    }

    /** A source by name or id, opened if it was not, and kept open: what a binding calls every frame. */
    public use(source: string): DataSourceState | null {
        const e = this._find(source);
        if (!e) return null;
        e.lastUsed = this._scheduler.now();
        if (!e.transport && e.status !== 'waiting' && e.status !== 'error') this._open(e);
        return e;
    }

    /** Keep a source open until the returned function is called. */
    public hold(source: string): () => void {
        const e = this._find(source);
        if (!e) return () => {};
        const claim = Symbol();
        e.holds.add(claim);
        if (!e.transport) this._open(e);
        const { id } = e.def, holds = e.holds;
        return () => {
            if (!holds.delete(claim)) return;
            const current = this._entries.get(id);
            if (current?.holds === holds) current.lastUsed = this._scheduler.now();
        };
    }

    // ---- Records -----------------------------------------------------------------------------------------

    /**
     * Hand a source records, as one of its messages would carry them (JSON text, a parsed object or list, CSV text):
     * what the page that embeds the application does for a `page` source, and what a script may do for any.
     */
    public push(source: string, records: unknown): void {
        const e = this._find(source);
        if (!e) throw new Error(`There is no data source '${source}'.`);
        e.lastUsed = this._scheduler.now();
        if (e.def.transport === 'page' && (e.status === 'waiting' || e.status === 'idle')) this._status(e, 'open', 'Fed by the page');
        this._take(e, records, {});
    }

    /** The token source `source` signs in with. A source that waited for it connects. */
    public auth(source: string, token: string): void {
        const e = this._find(source);
        if (!e) throw new Error(`There is no data source '${source}'.`);
        e.token = token || null;
        if (e.def.auth !== 'token') return;
        // Connect again with it: now, or the next time something reads the source.
        if (e.transport) { this._close(e); this._open(e); }
        else if (e.status === 'waiting') this._status(e, 'idle', '');
    }

    /**
     * Called with each new record of a source on the `data` channel (at the frame's event flush), the source held open
     * meanwhile. Returns the function that stops both.
     */
    public listen(source: string, fn: (record: DataRecord) => void): () => void {
        const name = this._find(source)?.def.name ?? source;
        const release = this.hold(name);
        const off = Events.on(`${DATA_CHANNEL}:${name}`, fn as (...args: unknown[]) => void);
        const stop = () => {
            if (!this._subscriptions.delete(stop)) return;
            off();
            release();
        };
        this._subscriptions.add(stop);
        return stop;
    }

    /**
     * Hear every message of a source as it arrives, as it arrived (before it is read into records): what Studio records
     * a source's feed with, to play it back later. Returns the function that stops it.
     */
    public tap(source: string, fn: (payload: unknown, meta: MessageMeta) => void): () => void {
        const e = this._find(source);
        if (!e) return () => {};
        e.taps.add(fn);
        return () => { e.taps.delete(fn); };
    }

    /** The latest record of thing `key` (of any thing, without one). */
    public latest(source: string, key?: string): DataRecord | null {
        const e = this._find(source);
        if (!e) return null;
        return key === undefined ? e.last : e.latest.get(key) ?? null;
    }

    /**
     * The keys of `source` whose records changed after `sinceVersion` (its {@link DataSourceState.version} when the
     * reader last looked), or null when the hub no longer remembers that far back, or the source is unknown: then the
     * reader goes through every key. What lets a binding over a hundred thousand elements write only those whose
     * readings arrived.
     */
    public changedKeys(source: string, sinceVersion: number): Set<string> | null {
        const e = this._find(source);
        if (!e) return null;
        const out = new Set<string>();
        if (sinceVersion >= e.version) return out;
        const log = e.changes;
        // The log must hold every version after sinceVersion.
        if (log.length === 0 || log[0].version > sinceVersion + 1) return null;
        for (let i = log.length - 1; i >= 0 && log[i].version > sinceVersion; i--) for (const k of log[i].keys) out.add(k);
        return out;
    }

    /** Close every source and forget them. */
    public dispose(): void {
        for (const stop of this._subscriptions) stop();
        for (const e of this._entries.values()) this._close(e);
        this._entries.clear();
        this._byName.clear();
        if (this._sweep !== null) this._scheduler.clearTimeout(this._sweep);
        this._sweep = null;
    }

    // ---- Inside --------------------------------------------------------------------------------------------

    private _find(source: string): Entry | null {
        return this._byName.get(source) ?? this._entries.get(source) ?? null;
    }

    private _status(e: Entry, status: DataSourceStatus, detail = ''): void {
        e.status = status;
        e.detail = detail;
    }

    private _open(e: Entry): void {
        if (e.transport) return;
        if (e.def.auth === 'token' && !e.token && !e.def.useRecording && e.def.transport !== 'page' && e.def.transport !== 'recording') {
            this._status(e, 'waiting', 'Waiting for the page to hand over its token');
            return;
        }
        e.lastUsed = this._scheduler.now();
        const env: TransportEnv = {
            ...platformTransportEnv(this._scheduler, () => e.token, () => this._clientId),
            ...(this._env ?? {}),
            scheduler: this._scheduler,
            token: () => e.token,
            clientId: () => this._clientId,
        };
        const connection = e.connection = Symbol();
        e.transport = openTransport(e.def, {
            message: (payload, meta) => { if (e.connection === connection) this._take(e, payload, meta ?? {}); },
            status: (status, detail) => { if (e.connection === connection) this._status(e, status, detail ?? ''); },
        }, env);
        this._scheduleSweep();
    }

    private _close(e: Entry): void {
        const t = e.transport;
        e.connection = undefined;
        e.transport = null;
        t?.close();
        if (e.status !== 'error' && e.status !== 'waiting') this._status(e, 'idle', '');
    }

    private _take(e: Entry, payload: unknown, meta: MessageMeta): void {
        for (const fn of e.taps) {
            try { fn(payload, meta); } catch { /* a listener's fault is its own */ }
        }
        const records = isRecordList(payload) ? payload : readRecords(e.def, payload, { ...meta, receivedAt: meta.receivedAt ?? Date.now() });
        if (records.length === 0) { e.unreadable++; return; }
        const hear = Events.hasListeners(`${DATA_CHANNEL}:${e.def.name}`);
        const keys: string[] = [];
        for (const r of records) {
            keys.push(r.key);
            e.latest.set(r.key, r);
            e.last = r;
            let h = e.history.get(r.key);
            if (!h) e.history.set(r.key, h = []);
            h.push(r);
            if (h.length > this._historyLength) h.splice(0, h.length - this._historyLength);
            e.received++;
            if (hear) getChannel(DATA_CHANNEL).defer(e.def.name, [r], { signal: this.attachmentSignal?.() });
        }
        e.version++;
        e.changes.push({ version: e.version, keys });
        e.changeKeys += keys.length;
        while (e.changes.length > 1 && (e.changes.length > CHANGE_VERSIONS || e.changeKeys > CHANGE_KEYS)) e.changeKeys -= e.changes.shift()!.keys.length;
    }

    /** Close the sources nobody has read lately, once a second while any is open. */
    private _scheduleSweep(): void {
        if (this._sweep !== null) return;
        this._sweep = this._scheduler.setTimeout(() => {
            this._sweep = null;
            const now = this._scheduler.now();
            let open = 0;
            for (const e of this._entries.values()) {
                if (!e.transport) continue;
                if (e.holds.size === 0 && now - e.lastUsed > this._idleMs) this._close(e);
                else open++;
            }
            if (open > 0) this._scheduleSweep();
        }, 1000);
    }
}

/** Already records (a script's `Data.push([{ key, values }])`), not a message to read. */
function isRecordList(v: unknown): v is DataRecord[] {
    return Array.isArray(v) && v.length > 0 && v.every(r => r && typeof r === 'object' && typeof (r as DataRecord).key === 'string'
        && typeof (r as DataRecord).time === 'number' && !!(r as DataRecord).values && typeof (r as DataRecord).values === 'object');
}

let shared: DataHub | null = null;
let unsubscribe: (() => void) | undefined;

/** @internal Release only the service owned by this activation. */
export function releaseDataHub(hub: DataHub): void {
    if (hub !== shared) return;
    unsubscribe?.();
    unsubscribe = undefined;
    if (dataHubAccess() === hub) setDataHubAccess(null);
    shared = null;
    hub.dispose();
}

/** The engine's hub, made on first use and fed the application's sources (and again whenever they are set). */
export function dataHub(): DataHub {
    if (shared) return shared;
    const hub = new DataHub();
    hub.configure(dataSourceConfig());
    unsubscribe = onDataSourceConfig(() => hub.configure(dataSourceConfig()));
    setDataHubAccess(hub);
    shared = hub;
    return hub;
}
