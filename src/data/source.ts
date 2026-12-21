// A live data source: where readings come from, and how each message becomes records. Pure: no DOM, no engine.
//
// A record is one reading of one thing: a sensor, a room, a machine. It has a key (which thing), a time and named
// values. A message carries one record or a list of them, as JSON or CSV; `records` says where the list is in it,
// `key` and `time` which of a record's fields name the thing and the moment, and `fields` which values to keep.

/** How a source gets its messages. */
export type DataTransportKind = 'websocket' | 'sse' | 'http' | 'mqtt' | 'page' | 'recording';
export const DATA_TRANSPORTS: readonly DataTransportKind[] = ['websocket', 'sse', 'http', 'mqtt', 'page', 'recording'];

/** How a source signs in: not at all, with a token the page hands over (never published), or with the page's cookies. */
export type DataAuthKind = 'none' | 'token' | 'cookies';
export const DATA_AUTH_KINDS: readonly DataAuthKind[] = ['none', 'token', 'cookies'];

/** What a field's value is read as. */
export type DataFieldType = 'number' | 'boolean' | 'string' | 'vec3' | 'color';
export const DATA_FIELD_TYPES: readonly DataFieldType[] = ['number', 'boolean', 'string', 'vec3', 'color'];

export interface DataFieldDef {
    /** What bindings and scripts call it. */
    name: string;
    /** Where it is in a record (`temp`, `readings.temp`, `values[2]`). Empty: the field's name. */
    path: string;
    type: DataFieldType;
    /** For people: `°C`, `bar`, `%`. */
    unit?: string;
}

export interface DataSourceDef {
    id: string;
    name: string;
    transport: DataTransportKind;
    /** ws(s):// for a WebSocket or MQTT broker, http(s):// for SSE and polling. */
    url: string;
    /** MQTT topics to subscribe to (`plant/+/temp`). */
    topics: string[];
    /** Seconds between two polls (HTTP). */
    pollSeconds: number;
    auth: DataAuthKind;
    /** Where a token goes on a WebSocket or SSE address (`?access_token=`); HTTP sends it as a bearer header. */
    tokenParam: string;
    /** An MQTT user name. */
    username: string;
    format: 'json' | 'csv';
    /** Where the list of records is in a message (`data.sensors`); empty: the message itself (a record, or a list). */
    records: string;
    /** The field that names a record's thing (`id`); `$topic` for the MQTT topic. Empty: one thing, the source itself. */
    key: string;
    /** The field holding a record's time (ISO text, or milliseconds); empty: when it arrived. */
    time: string;
    /** The values kept, by name. None: every plain value of the record, by its own name. */
    fields: DataFieldDef[];
    /** Seconds after which a thing's last reading counts as stale (0: never). */
    staleAfter: number;
    /**
     * Messages captured from the source, each `{ t: seconds from the first, payload, topic? }`, which the source plays
     * back on application time when {@link useRecording} is on (or its transport is `recording`).
     */
    recording?: { t: number; payload: unknown; topic?: string }[];
    /** Play the recording instead of connecting. */
    useRecording?: boolean;
    /** Loop the recording. */
    loopRecording?: boolean;
}

/** One reading of one thing. */
export interface DataRecord {
    key: string;
    /** Milliseconds since 1970: the record's own time, else when it arrived. */
    time: number;
    values: Record<string, unknown>;
}

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** `raw` as a source, or null when it names none (no id or no name). What it does not say takes the defaults. */
export function parseDataSourceDef(raw: unknown): DataSourceDef | null {
    if (!raw || typeof raw !== 'object') return null;
    const r = raw as Record<string, any>;
    const id = str(r.id).trim(), name = str(r.name).trim();
    if (!id || !name) return null;
    const fields: DataFieldDef[] = Array.isArray(r.fields)
        ? r.fields.filter((f: any) => f && typeof f.name === 'string' && f.name.trim()).map((f: any) => ({
            name: f.name.trim(),
            path: str(f.path).trim(),
            type: (DATA_FIELD_TYPES as readonly string[]).includes(f.type) ? f.type : 'number',
            ...(typeof f.unit === 'string' && f.unit ? { unit: f.unit } : {}),
        }))
        : [];
    const recording = Array.isArray(r.recording)
        ? r.recording.filter((m: any) => m && typeof m.t === 'number' && Number.isFinite(m.t)).map((m: any) => ({
            t: Math.max(0, m.t), payload: m.payload, ...(typeof m.topic === 'string' ? { topic: m.topic } : {}),
        }))
        : undefined;
    return {
        id, name,
        transport: (DATA_TRANSPORTS as readonly string[]).includes(r.transport) ? r.transport : 'websocket',
        url: str(r.url).trim(),
        topics: Array.isArray(r.topics) ? r.topics.filter((t: unknown): t is string => typeof t === 'string' && !!t.trim()).map((t: string) => t.trim()) : [],
        pollSeconds: Math.max(0.25, num(r.pollSeconds, 5)),
        auth: (DATA_AUTH_KINDS as readonly string[]).includes(r.auth) ? r.auth : 'none',
        tokenParam: str(r.tokenParam, 'access_token').trim() || 'access_token',
        username: str(r.username),
        format: r.format === 'csv' ? 'csv' : 'json',
        records: str(r.records).trim(),
        key: str(r.key).trim(),
        time: str(r.time).trim(),
        fields,
        staleAfter: Math.max(0, num(r.staleAfter, 0)),
        ...(recording ? { recording } : {}),
        ...(r.useRecording === true ? { useRecording: true } : {}),
        ...(r.loopRecording === false ? { loopRecording: false } : {}),
    };
}

/** A new source's settings. */
export function defaultDataSource(id: string, name: string): DataSourceDef {
    return parseDataSourceDef({ id, name })!;
}

/**
 * The value at `path` in `value`: dotted names and indexes (`readings.temp`, `values[2]`, `values.2`). Empty: `value`
 * itself. Undefined where the path leads nowhere.
 */
export function readPath(value: unknown, path: string): unknown {
    if (!path) return value;
    let at: any = value;
    for (const part of path.replace(/\[(\d+)\]/g, '.$1').split('.')) {
        if (part === '') continue;
        if (at === null || at === undefined || typeof at !== 'object') return undefined;
        at = at[part];
    }
    return at;
}

/** Rows of a CSV text, its first line naming the columns. Quotes and doubled quotes inside them are kept apart. */
export function parseCsv(text: string): Record<string, string>[] {
    const rows: string[][] = [];
    let row: string[] = [], cell = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (quoted) {
            if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
            else if (c === '"') quoted = false;
            else cell += c;
        } else if (c === '"') quoted = true;
        else if (c === ',') { row.push(cell); cell = ''; }
        else if (c === '\n' || c === '\r') {
            if (c === '\r' && text[i + 1] === '\n') i++;
            row.push(cell); cell = '';
            if (row.some(x => x !== '')) rows.push(row);
            row = [];
        } else cell += c;
    }
    row.push(cell);
    if (row.some(x => x !== '')) rows.push(row);
    if (rows.length < 2) return [];
    const head = rows[0].map(h => h.trim());
    return rows.slice(1).map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}

/** A value read as a field's type, or undefined when it cannot be. */
export function coerceField(value: unknown, type: DataFieldType): unknown {
    switch (type) {
        case 'number': {
            const n = typeof value === 'string' ? Number(value.trim()) : typeof value === 'boolean' ? (value ? 1 : 0) : value;
            return typeof n === 'number' && Number.isFinite(n) && !(typeof value === 'string' && value.trim() === '') ? n : undefined;
        }
        case 'boolean':
            if (typeof value === 'boolean') return value;
            if (typeof value === 'number') return value !== 0;
            if (typeof value === 'string') {
                const s = value.trim().toLowerCase();
                if (['true', 'on', 'yes', '1'].includes(s)) return true;
                if (['false', 'off', 'no', '0'].includes(s)) return false;
            }
            return undefined;
        case 'string':
            return value === undefined || value === null ? undefined : typeof value === 'object' ? JSON.stringify(value) : String(value);
        case 'vec3': {
            const a = Array.isArray(value) ? value : value && typeof value === 'object' ? [(value as any).x, (value as any).y, (value as any).z] : null;
            if (!a || a.length < 3) return undefined;
            const v = a.slice(0, 3).map(Number);
            return v.every(Number.isFinite) ? v : undefined;
        }
        case 'color': return parseColor(value);
    }
}

/** A colour as [r, g, b] in 0..1: from `#rrggbb`, `#rgb`, or three or four numbers (0..1, or 0..255 when any is over 1). */
export function parseColor(value: unknown): number[] | undefined {
    if (typeof value === 'string') {
        const hex = value.trim().replace(/^#/, '');
        if (/^[0-9a-f]{3}$/i.test(hex)) return [...hex].map(h => parseInt(h + h, 16) / 255);
        if (/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(hex)) return [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
        return undefined;
    }
    if (Array.isArray(value) && value.length >= 3) {
        const v = value.slice(0, 3).map(Number);
        if (!v.every(Number.isFinite)) return undefined;
        return v.some(x => x > 1) ? v.map(x => x / 255) : v;
    }
    return undefined;
}

function timeOf(value: unknown, fallback: number): number {
    if (typeof value === 'number' && Number.isFinite(value)) return value < 1e11 ? value * 1000 : value; // seconds or ms
    if (typeof value === 'string' && value.trim()) {
        const n = Number(value);
        if (Number.isFinite(n)) return n < 1e11 ? n * 1000 : n;
        const t = Date.parse(value);
        if (Number.isFinite(t)) return t;
    }
    return fallback;
}

/** Every plain value of a record (numbers, strings, booleans, arrays of numbers), by its own name. */
function plainValues(record: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(record)) {
        if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') out[k] = v;
        else if (Array.isArray(v) && v.every(x => typeof x === 'number')) out[k] = v;
    }
    return out;
}

/** Where a message came from, besides its content: the MQTT topic, and when it arrived. */
export interface MessageMeta {
    topic?: string;
    /** Milliseconds since 1970. */
    receivedAt?: number;
}

/**
 * The records in one message of source `def`: text is parsed as its format (JSON or CSV), anything else taken as
 * already parsed. A message that cannot be read gives none (and throws nothing).
 */
export function readRecords(def: DataSourceDef, payload: unknown, meta: MessageMeta = {}): DataRecord[] {
    let message: unknown = payload;
    if (typeof payload === 'string') {
        if (def.format === 'csv') message = parseCsv(payload);
        else {
            try { message = JSON.parse(payload); } catch { return []; }
        }
    } else if (payload instanceof Uint8Array || payload instanceof ArrayBuffer) {
        const text = new TextDecoder().decode(payload instanceof ArrayBuffer ? new Uint8Array(payload) : payload);
        return readRecords(def, text, meta);
    }
    const list = readPath(message, def.records);
    const items = Array.isArray(list) ? list : list !== undefined && list !== null ? [list] : [];
    const received = meta.receivedAt ?? Date.now();
    const out: DataRecord[] = [];
    for (const item of items) {
        if (item === null || item === undefined) continue;
        // A bare value (a number a topic carries alone) is a record of one value, `value`.
        const record: Record<string, unknown> = typeof item === 'object' && !Array.isArray(item) ? item as Record<string, unknown> : { value: item };
        const keyValue = def.key === '$topic' ? meta.topic : def.key ? readPath(record, def.key) : '';
        if (keyValue === undefined || keyValue === null) continue;
        const values: Record<string, unknown> = {};
        if (def.fields.length === 0) Object.assign(values, plainValues(record));
        else {
            for (const f of def.fields) {
                const v = coerceField(readPath(record, f.path || f.name), f.type);
                if (v !== undefined) values[f.name] = v;
            }
        }
        out.push({ key: String(keyValue), time: def.time ? timeOf(readPath(record, def.time), received) : received, values });
    }
    return out;
}
