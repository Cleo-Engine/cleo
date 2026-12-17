import { afterEach, describe, expect, it } from 'vitest';
import { ManualScheduler } from '../src/netsync/time';
import { DataHub } from '../src/data/hub';
import { openTransport, type SocketLike, type TransportEnv } from '../src/data/transports';
import { parseDataSourceDef, type DataSourceDef } from '../src/data/source';
import { encodePuback } from '../src/data/mqtt';
import { Events } from '../src/core/events/hub';

// Live data's transports (src/data/transports.ts) against fake sockets, EventSources and fetch on a manual clock, and
// the hub (src/data/hub.ts) that opens and closes sources and keeps their latest records.

class FakeSocket implements SocketLike {
    static all: FakeSocket[] = [];
    binaryType = 'blob';
    readyState = 0;
    sent: (string | Uint8Array)[] = [];
    closed = false;
    onopen: ((e: unknown) => void) | null = null;
    onmessage: ((e: { data: unknown }) => void) | null = null;
    onclose: ((e: { code?: number; reason?: string }) => void) | null = null;
    onerror: ((e: unknown) => void) | null = null;
    constructor(public url: string, public protocols?: string[]) { FakeSocket.all.push(this); }
    send(data: string | Uint8Array) { this.sent.push(data); }
    close() { this.closed = true; }
    open() { this.readyState = 1; this.onopen?.({}); }
    receive(data: unknown) { this.onmessage?.({ data }); }
    drop(reason = 'gone') { this.readyState = 3; this.onclose?.({ code: 1006, reason }); }
}

const def = (over: Record<string, unknown> = {}): DataSourceDef =>
    parseDataSourceDef({ id: 's1', name: 'Sensors', url: 'wss://feed.example/live', key: 'id', ...over })!;

function env(scheduler: ManualScheduler, extra: Partial<TransportEnv> = {}): TransportEnv {
    return { scheduler, socket: (url, protocols) => new FakeSocket(url, protocols), token: () => null, clientId: () => 'test', ...extra };
}

function sink() {
    const messages: unknown[] = [], statuses: string[] = [];
    return { messages, statuses, message: (p: unknown) => messages.push(p), status: (s: string) => statuses.push(s) };
}

afterEach(() => { FakeSocket.all = []; });

describe('transports', () => {
    it('a WebSocket reconnects after a drop, waiting longer each time until a link holds', async () => {
        const clock = new ManualScheduler();
        const s = sink();
        const t = openTransport(def(), s, env(clock));
        expect(FakeSocket.all).toHaveLength(1);
        FakeSocket.all[0].open();
        FakeSocket.all[0].receive('{"id":"a"}');
        expect(s.messages).toEqual(['{"id":"a"}']);
        FakeSocket.all[0].drop();
        await clock.advance(499);
        expect(FakeSocket.all).toHaveLength(1);
        await clock.advance(1);
        expect(FakeSocket.all).toHaveLength(2);
        FakeSocket.all[1].drop();
        await clock.advance(999);
        expect(FakeSocket.all).toHaveLength(2);
        await clock.advance(1);
        expect(FakeSocket.all).toHaveLength(3);
        expect(s.statuses).toEqual(['connecting', 'open', 'reconnecting', 'reconnecting', 'reconnecting', 'reconnecting']);
        t.close();
        expect(FakeSocket.all[2].closed).toBe(true);
        FakeSocket.all[2].drop();
        await clock.advance(20_000);
        expect(FakeSocket.all).toHaveLength(3);
    });

    it('puts a token on a WebSocket address, never in the settings', () => {
        const clock = new ManualScheduler();
        openTransport(def({ auth: 'token', tokenParam: 'key' }), sink(), env(clock, { token: () => 's3cret' }));
        expect(FakeSocket.all[0].url).toBe('wss://feed.example/live?key=s3cret');
    });

    it('polls over HTTP, sends the token as a bearer header and skips what has not changed', async () => {
        const clock = new ManualScheduler();
        const calls: { url: string; headers: Record<string, string> }[] = [];
        let body = '{"id":"a","v":1}';
        const fetch = async (url: string, init: { headers: Record<string, string> }) => {
            calls.push({ url, headers: init.headers });
            const unchanged = init.headers['If-None-Match'] === '"1"';
            return { ok: !unchanged, status: unchanged ? 304 : 200, headers: { get: () => '"1"' }, text: async () => body };
        };
        const s = sink();
        const t = openTransport(def({ transport: 'http', url: 'https://feed.example/now', pollSeconds: 2, auth: 'token' }), s, env(clock, { fetch, token: () => 'tok' }));
        await clock.advance(0);
        expect(s.messages).toEqual([body]);
        expect(calls[0].headers.Authorization).toBe('Bearer tok');
        await clock.advance(2000);
        expect(calls).toHaveLength(2);
        expect(calls[1].headers['If-None-Match']).toBe('"1"');
        expect(s.messages).toHaveLength(1);
        t.close();
        body = 'later';
        await clock.advance(10_000);
        expect(calls).toHaveLength(2);
    });

    it('speaks MQTT: connects, subscribes once accepted, acknowledges QoS 1, keeps the link alive', async () => {
        const clock = new ManualScheduler();
        const s = sink();
        openTransport(def({ transport: 'mqtt', topics: ['plant/#'] }), s, env(clock));
        const sock = FakeSocket.all[0];
        expect(sock.protocols).toEqual(['mqtt']);
        sock.open();
        expect((sock.sent[0] as Uint8Array)[0]).toBe(0x10);
        sock.receive(new Uint8Array([0x20, 2, 0, 0]).buffer);
        expect((sock.sent[1] as Uint8Array)[0]).toBe(0x82);
        expect(s.statuses).toContain('open');
        const topic = new TextEncoder().encode('plant/p1');
        const payload = new TextEncoder().encode('{"v":3}');
        const body = [0, topic.length, ...topic, 0, 9, ...payload];
        sock.receive(new Uint8Array([0x32, body.length, ...body]).buffer);
        expect(Array.from(sock.sent[2] as Uint8Array)).toEqual(Array.from(encodePuback(9)));
        expect(new TextDecoder().decode(s.messages[0] as Uint8Array)).toBe('{"v":3}');
        await clock.advance(30_000);
        expect(sock.sent.some(p => p instanceof Uint8Array && p[0] === 0xc0)).toBe(true);
    });

    it('plays a recording back on the clock, again and again', async () => {
        const clock = new ManualScheduler();
        const s = sink();
        openTransport(def({ useRecording: true, recording: [{ t: 0, payload: 'a' }, { t: 1, payload: 'b' }] }), s, env(clock));
        expect(s.messages).toEqual(['a']);
        await clock.advance(1000);
        expect(s.messages).toEqual(['a', 'b']);
        await clock.advance(2000);
        expect(s.messages.slice(0, 3)).toEqual(['a', 'b', 'a']);
    });
});

describe('the hub', () => {
    let hub: DataHub;
    afterEach(() => hub?.dispose());

    const make = (clock: ManualScheduler, sources: unknown[]) => {
        hub = new DataHub({ scheduler: clock, env: { socket: (url, p) => new FakeSocket(url, p) }, idleSeconds: 2, historyLength: 3 });
        hub.configure(sources);
        return hub;
    };

    it('opens a source when it is read, keeps its latest records, and closes it once nobody reads it', async () => {
        const clock = new ManualScheduler();
        make(clock, [{ id: 's1', name: 'Sensors', url: 'wss://x', key: 'id' }]);
        expect(FakeSocket.all).toHaveLength(0);
        const state = hub.use('Sensors')!;
        expect(FakeSocket.all).toHaveLength(1);
        FakeSocket.all[0].open();
        for (let i = 0; i < 5; i++) FakeSocket.all[0].receive(JSON.stringify([{ id: 'a', v: i }, { id: 'b', v: -i }]));
        expect(state.status).toBe('open');
        expect(state.latest.get('a')?.values.v).toBe(4);
        expect(state.last?.key).toBe('b');
        expect(state.history.get('a')!.map(r => r.values.v)).toEqual([2, 3, 4]);
        expect(state.version).toBe(5);
        expect(hub.latest('s1', 'b')?.values.v).toBe(-4);
        await clock.advance(1000);
        hub.use('Sensors');
        await clock.advance(1500);
        expect(FakeSocket.all[0].closed).toBe(false);
        await clock.advance(2000);
        expect(FakeSocket.all[0].closed).toBe(true);
        expect(state.status).toBe('idle');
    });

    it('waits for the page\'s token before signing in, then connects with it', () => {
        const clock = new ManualScheduler();
        make(clock, [{ id: 's1', name: 'Sensors', url: 'wss://x', auth: 'token' }]);
        expect(hub.use('Sensors')!.status).toBe('waiting');
        expect(FakeSocket.all).toHaveLength(0);
        hub.auth('Sensors', 'abc');
        hub.use('Sensors');
        expect(FakeSocket.all[0].url).toBe('wss://x/?access_token=abc');
    });

    it('takes records the page pushes, as a message would carry them', () => {
        const clock = new ManualScheduler();
        make(clock, [{ id: 'p', name: 'From page', transport: 'page', key: 'room', records: 'rooms' }]);
        expect(hub.use('From page')!.status).toBe('waiting');
        hub.push('From page', { rooms: [{ room: 'R1', temp: 20 }] });
        hub.push('From page', '{"rooms":[{"room":"R2","temp":22}]}');
        const state = hub.state('From page')!;
        expect(state.status).toBe('open');
        expect([...state.latest.keys()]).toEqual(['R1', 'R2']);
        expect(() => hub.push('Nowhere', [])).toThrow(/no data source/);
    });

    it('posts each record on the data channel for scripts', () => {
        const clock = new ManualScheduler();
        make(clock, [{ id: 'p', name: 'Feed', transport: 'page', key: 'id' }]);
        const heard: unknown[] = [];
        const off = Events.on('data:Feed', (r: unknown) => { heard.push(r); });
        hub.push('Feed', [{ id: 'x', v: 1 }]);
        Events.flush();
        expect(heard).toEqual([expect.objectContaining({ key: 'x', values: { id: 'x', v: 1 } })]);
        off();
    });

    it('releases a hold across configuration changes and drops listeners on hub disposal', async () => {
        const clock = new ManualScheduler();
        make(clock, [{ id: 's1', name: 'Sensors', url: 'wss://a' }]);
        const release = hub.hold('Sensors');
        hub.configure([{ id: 's1', name: 'Sensors', url: 'wss://b' }]);
        release();
        release();
        await clock.advance(10000);
        expect(FakeSocket.all[1].closed).toBe(true);
        hub.listen('Sensors', () => {});
        hub.dispose();
        expect(Events.hasListeners('data:Sensors')).toBe(false);
    });

    it('starts a source again when its settings change, and drops one no longer listed', () => {
        const clock = new ManualScheduler();
        make(clock, [{ id: 's1', name: 'Sensors', url: 'wss://a' }]);
        hub.use('Sensors');
        hub.configure([{ id: 's1', name: 'Sensors', url: 'wss://b' }]);
        expect(FakeSocket.all[0].closed).toBe(true);
        expect(FakeSocket.all[1].url).toBe('wss://b');
        hub.configure([]);
        expect(FakeSocket.all[1].closed).toBe(true);
        expect(hub.state('Sensors')).toBeNull();
    });
});
