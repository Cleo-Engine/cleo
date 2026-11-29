// Editors without the token (protocol 2, the Cleo Companion): what the user must allow, and what a link without
// the terminal never sees. bridge.mjs header, "EDITORS WITHOUT THE TOKEN".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import WebSocket from 'ws';
import { CLOSE, EditorBridge, PROTOCOL, isAskableOrigin } from '../src/bridge.mjs';
import { companionLink } from '../src/companionLink.mjs';

const TOKEN = 'test-token-123';
const WEB = 'https://editor.cleo.example';

/** @param {Partial<ConstructorParameters<typeof EditorBridge>[0]>} opts */
async function bridge(opts = {}) {
    const b = new EditorBridge({ port: 0, token: TOKEN, helloTimeoutMs: 300, capabilities: ['terminal', 'sessions'], askableOrigins: [WEB], ...opts });
    await b.start();
    return b;
}

/**
 * A fake web editor: says hello WITHOUT a token and records every frame. `done` resolves on welcome, rejects on
 * close (with the code).
 */
function webEditor(port, { origin = WEB, want = ['terminal'], token, role } = {}) {
    const frames = [];
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, origin ? { origin } : {});
    const done = new Promise((resolve, reject) => {
        ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', ...(token ? { token } : {}), ...(role ? { role } : {}), want, client: { app: 'cleo-editor', origin: 'https://lies.example', project: { name: 'Test' } } })));
        ws.on('message', raw => {
            const msg = JSON.parse(String(raw));
            frames.push(msg);
            if (msg.type === 'welcome') resolve(msg);
            if (msg.type === 'call') ws.send(JSON.stringify({ type: 'result', id: msg.id, ok: true, result: { text: 'ok' } }));
        });
        ws.on('unexpected-response', (_req, res) => reject(Object.assign(new Error(`HTTP ${res.statusCode}`), { status: res.statusCode })));
        ws.on('close', (code, reason) => reject(Object.assign(new Error(`closed ${code} ${reason}`), { code, reason: String(reason) })));
        ws.on('error', () => {});
    });
    done.catch(() => {});
    return { ws, frames, done };
}

const until = async (/** @type {() => any} */ fn, ms = 2000) => {
    const end = Date.now() + ms;
    for (;;) {
        const v = fn();
        if (v) return v;
        if (Date.now() > end) throw new Error('timed out');
        await new Promise(r => setTimeout(r, 10));
    }
};

test('which origins may ask: the baked-in web editor and loopback pages, never a missing origin or the desktop app', () => {
    assert.equal(isAskableOrigin(WEB, [WEB]), true);
    assert.equal(isAskableOrigin('http://127.0.0.1:4199'), true);
    assert.equal(isAskableOrigin('http://localhost:8080'), true);
    assert.equal(isAskableOrigin('https://other.example', [WEB]), false);
    assert.equal(isAskableOrigin(`${WEB}.evil.example`, [WEB]), false);
    assert.equal(isAskableOrigin(undefined, [WEB]), false);
    assert.equal(isAskableOrigin('app://editor'), false);
});

test('without someone to ask, a web origin is refused at the upgrade and a tokenless loopback hello is a bad token', async () => {
    const b = await bridge({ authorize: undefined });
    try {
        await assert.rejects(webEditor(b.port).done, err => err.status === 403);
        await assert.rejects(webEditor(b.port, { origin: 'http://localhost:4199' }).done, err => err.code === CLOSE.BAD_TOKEN);
    } finally { await b.close(); }
});

test('an origin that is not askable is refused at the upgrade even with someone to ask', async () => {
    let asked = 0;
    const b = await bridge({ authorize: async () => { asked++; return { allow: true, terminal: true }; } });
    try {
        await assert.rejects(webEditor(b.port, { origin: 'https://other.example' }).done, err => err.status === 403);
        assert.equal(asked, 0);
    } finally { await b.close(); }
});

test('the user allows the editor without the terminal: pending, then a welcome with no terminal capability', async () => {
    /** @type {any[]} */
    const asks = [];
    const b = await bridge({ authorize: async req => { asks.push(req); await new Promise(r => setTimeout(r, 400)); return { allow: true, terminal: false }; } });
    try {
        const e = webEditor(b.port);
        const welcome = await e.done;
        assert.deepEqual(e.frames[0], { type: 'pending', for: 'approval' }, 'told to wait, longer than the hello timeout');
        assert.equal(welcome.protocol, PROTOCOL);
        assert.deepEqual(welcome.capabilities, []);
        assert.deepEqual(welcome.grant, { via: 'approval', terminal: false });
        assert.equal(asks.length, 1);
        assert.equal(asks[0].origin, WEB, 'the Origin header, not what the hello claims');
        assert.equal(asks[0].client.origin, WEB);
        assert.deepEqual(asks[0].want, ['terminal']);
        assert.equal(asks[0].ask, 'connect');
        assert.equal(b.client.origin, WEB);
        // A call reaches it like any editor.
        assert.deepEqual(await b.call('status', {}), { text: 'ok' });
    } finally { await b.close(); }
});

test('a link without the terminal neither drives it nor sees it', async () => {
    const b = await bridge({ authorize: async () => ({ allow: true, terminal: false }) });
    try {
        const e = webEditor(b.port);
        await e.done;
        let drove = 0;
        b.on('term', () => drove++);
        e.ws.send(JSON.stringify({ type: 'term', op: 'input', data: 'rm -rf /\r' }));
        assert.equal(b.sendToEditor({ type: 'term-event', event: { kind: 'output', data: 'secret screen' } }), false);
        assert.equal(b.sendToEditor({ type: 'status-ping' }), true, 'other frames still go');
        await new Promise(r => setTimeout(r, 100));
        assert.equal(drove, 0);
        assert.equal(e.frames.some(f => f.type === 'term-event'), false);
    } finally { await b.close(); }
});

test('allowed with the terminal: it gets the capabilities and drives the terminal', async () => {
    const b = await bridge({ authorize: async () => ({ allow: true, terminal: true }) });
    try {
        const e = webEditor(b.port);
        const welcome = await e.done;
        assert.deepEqual(welcome.capabilities, ['terminal', 'sessions']);
        const got = new Promise(resolve => b.once('term', resolve));
        e.ws.send(JSON.stringify({ type: 'term', op: 'attach' }));
        assert.equal((/** @type {any} */ (await got)).op, 'attach');
        assert.equal(b.sendToEditor({ type: 'term-event', event: { kind: 'state' } }), true);
    } finally { await b.close(); }
});

test('the user says no: 4403; nobody answers in time: 4406', async () => {
    const no = await bridge({ authorize: async () => ({ allow: false }) });
    try {
        await assert.rejects(webEditor(no.port).done, err => err.code === CLOSE.DENIED);
        assert.equal(no.connected, false);
    } finally { await no.close(); }
    const silent = await bridge({ approvalTimeoutMs: 150, authorize: ({ signal }) => new Promise(resolve => signal.addEventListener('abort', () => resolve({ allow: null }))) });
    try {
        await assert.rejects(webEditor(silent.port).done, err => err.code === CLOSE.UNAPPROVED && err.reason === 'unanswered');
    } finally { await silent.close(); }
});

test('frames sent while the user is asked count for nothing, and a closed socket stops the question', async () => {
    /** @type {AbortSignal | null} */
    let seen = null;
    const b = await bridge({ authorize: ({ signal }) => { seen = signal; return new Promise(() => {}); } });
    try {
        const e = webEditor(b.port);
        await until(() => e.frames.length > 0);
        let drove = 0;
        b.on('term', () => drove++);
        e.ws.send(JSON.stringify({ type: 'term', op: 'input', data: 'x' }));
        e.ws.send(JSON.stringify({ type: 'result', id: 1, ok: true, result: {} }));
        await new Promise(r => setTimeout(r, 50));
        assert.equal(drove, 0);
        assert.equal(b.connected, false);
        e.ws.close();
        await until(() => seen?.aborted);
    } finally { await b.close(); }
});

test('no token never makes a peer, and a wrong token is still a bad token', async () => {
    let asked = 0;
    const b = await bridge({ authorize: async () => { asked++; return { allow: true, terminal: true }; } });
    try {
        await assert.rejects(webEditor(b.port, { role: 'peer' }).done, err => err.code === CLOSE.BAD_TOKEN);
        await assert.rejects(webEditor(b.port, { token: 'nope' }).done, err => err.code === CLOSE.BAD_TOKEN);
        assert.equal(asked, 0);
        // The token still lets the desktop app or a dev page in without asking, terminal and all.
        const t = webEditor(b.port, { origin: 'app://editor', token: TOKEN });
        const welcome = await t.done;
        assert.deepEqual(welcome.grant, { via: 'token', terminal: true });
        assert.equal(asked, 0);
    } finally { await b.close(); }
});

test('the tray changes the live link: the terminal taken back (terminal-revoked), then the editor removed (4403)', async () => {
    const b = await bridge({ authorize: async () => ({ allow: true, terminal: true }) });
    try {
        const e = webEditor(b.port);
        await e.done;
        b.regrant('https://other.example', null);
        assert.equal(b.connected, true, 'another origin\'s change leaves this link alone');
        const revoked = new Promise(resolve => b.once('terminal-revoked', resolve));
        b.regrant(WEB, { terminal: false });
        await revoked;
        const grant = await until(() => e.frames.find(f => f.type === 'grant'));
        assert.deepEqual(grant.grant, { via: 'approval', terminal: false });
        assert.deepEqual(grant.capabilities, []);
        const closed = new Promise(resolve => e.ws.once('close', code => resolve(code)));
        b.regrant(WEB, null);
        assert.equal(await closed, CLOSE.DENIED);
    } finally { await b.close(); }
});

test('an allowed editor asks for the terminal: a grant frame either way', async () => {
    /** @type {string[]} */
    const asks = [];
    let say = { allow: false };
    const b = await bridge({ authorize: async req => { asks.push(req.ask); return req.ask === 'connect' ? { allow: true, terminal: false } : say; } });
    try {
        const e = webEditor(b.port, { want: [] });
        await e.done;
        e.ws.send(JSON.stringify({ type: 'ask', want: ['terminal'] }));
        const refused = await until(() => e.frames.find(f => f.type === 'grant'));
        assert.equal(refused.refused, true);
        assert.equal(b.grant.terminal, false);
        say = { allow: true, terminal: true };
        e.ws.send(JSON.stringify({ type: 'ask', want: ['terminal'] }));
        const granted = await until(() => e.frames.filter(f => f.type === 'grant')[1]);
        assert.equal(granted.refused, false);
        assert.deepEqual(granted.capabilities, ['terminal', 'sessions']);
        assert.deepEqual(asks, ['connect', 'terminal', 'terminal']);
        assert.ok(e.frames.some(f => f.type === 'pending' && f.for === 'terminal'));
    } finally { await b.close(); }
});

test('a strict port is that port or an error', async () => {
    const a = await bridge();
    const b = new EditorBridge({ port: a.port, token: TOKEN, strictPort: true });
    try {
        await assert.rejects(b.start(), err => err.code === 'EADDRINUSE');
    } finally { await a.close(); }
});

test('the companion link: an approval goes out without the token, its answer comes back, a cancel drops it', async () => {
    const port = new EventEmitter();
    /** @type {any[]} */
    const sent = [];
    /** @type {any} */ (port).postMessage = (/** @type {any} */ m) => sent.push(m);
    const link = /** @type {import('../src/companionLink.mjs').CompanionLink} */ (companionLink(/** @type {any} */ (port)));
    const controller = new AbortController();
    const answer = link.authorize({ origin: WEB, client: { app: 'cleo-editor', version: '1', project: { name: 'P' }, token: 'x' }, want: ['terminal'], ask: 'connect', signal: controller.signal });
    assert.equal(sent[0].type, 'approve');
    assert.deepEqual(sent[0].client, { app: 'cleo-editor', version: '1', project: { name: 'P' } });
    port.emit('message', { data: { type: 'answer', id: sent[0].id, allow: true, terminal: true } });
    assert.deepEqual(await answer, { allow: true, terminal: true });

    const second = link.authorize({ origin: WEB, client: {}, want: [], ask: 'connect', signal: controller.signal });
    controller.abort();
    assert.deepEqual(await second, { allow: null, reason: 'unanswered' });
    assert.deepEqual(sent.at(-1), { type: 'approve-cancel', id: sent[1].id });

    /** @type {any[]} */
    const grants = [];
    link.onGrant((origin, grant) => grants.push([origin, grant]));
    port.emit('message', { data: { type: 'grant', origin: WEB, grant: { terminal: false } } });
    port.emit('message', { data: { type: 'grant', origin: WEB, grant: null } });
    assert.deepEqual(grants, [[WEB, { terminal: false }], [WEB, null]]);
    assert.equal(companionLink(undefined), null);
});
