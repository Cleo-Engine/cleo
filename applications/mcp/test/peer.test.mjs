// The agent host's peer relay: the stdio MCP server each Claude Code session runs connects to the host as a
// peer, and the host runs its calls through its one editor link. Real sockets, a fake editor.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { EditorBridge } from '../src/bridge.mjs';
import { PeerBridge } from '../src/peer.mjs';

const TOKEN = 'host-test-token';

/** A fake editor: says hello and answers calls through `answer`. */
function editor(port, answer) {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}`, { origin: 'http://localhost:8080' });
        ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', token: TOKEN, client: { app: 'cleo-studio', project: { id: 'p1', name: 'Test' } } })));
        ws.on('message', raw => {
            const msg = JSON.parse(String(raw));
            if (msg.type === 'welcome') resolve(ws);
            else if (msg.type === 'call') {
                Promise.resolve().then(() => answer(msg.method, msg.params)).then(
                    result => ws.send(JSON.stringify({ type: 'result', id: msg.id, ok: true, result })),
                    err => ws.send(JSON.stringify({ type: 'result', id: msg.id, ok: false, error: { message: err.message } })));
            }
        });
        ws.on('error', reject);
    });
}

async function host() {
    const bridge = new EditorBridge({ port: 0, token: TOKEN });
    await bridge.start();
    return bridge;
}

test('a peer runs editor commands through the host', async () => {
    const bridge = await host();
    try {
        await editor(bridge.port, (method, params) => ({ text: `${method}:${params.n}` }));
        const peer = new PeerBridge({ resolveHost: async () => ({ port: bridge.port, token: TOKEN }) });
        assert.deepEqual(await peer.call('ping', { n: 3 }), { text: 'ping:3' });
        assert.equal(bridge.peers.size, 1);
        await peer.close();
    } finally { await bridge.close(); }
});

test('a peer with no editor behind the host gets the how-to-connect message', async () => {
    const bridge = await host();
    try {
        const peer = new PeerBridge({ resolveHost: async () => ({ port: bridge.port, token: TOKEN }) });
        await assert.rejects(peer.call('status', {}, { waitForEditorMs: 50 }), /No Cleo Studio is connected/);
        await peer.close();
    } finally { await bridge.close(); }
});

test('a cancelled call reaches Studio as a cancel frame, through the host', async () => {
    const bridge = await host();
    try {
        const cancels = [];
        const ws = await editor(bridge.port, () => new Promise(() => {})); // never answers
        ws.on('message', raw => { const msg = JSON.parse(String(raw)); if (msg.type === 'cancel') cancels.push(msg.id); });
        const peer = new PeerBridge({ resolveHost: async () => ({ port: bridge.port, token: TOKEN }) });
        const ac = new AbortController();
        const call = peer.call('play.control', { action: 'play', runSeconds: 30 }, { signal: ac.signal, timeoutMs: 60_000 });
        setTimeout(() => ac.abort(), 100);
        await assert.rejects(call, /cancelled/);
        for (let i = 0; i < 50 && !cancels.length; i++) await new Promise(r => setTimeout(r, 20));
        assert.equal(cancels.length, 1, 'Studio was told to stop the call');
        await peer.close();
    } finally { await bridge.close(); }
});

test('Studio\'s progress reaches the peer through the host and keeps its call alive', async () => {
    const bridge = await host();
    try {
        const ws = await editor(bridge.port, () => new Promise(() => {})); // answers by hand below
        ws.on('message', raw => {
            const msg = JSON.parse(String(raw));
            if (msg.type !== 'call') return;
            let n = 0;
            const tick = setInterval(() => ws.send(JSON.stringify({ type: 'progress', id: msg.id, message: 'Downloading', progress: ++n, total: 10 })), 40);
            setTimeout(() => { clearInterval(tick); ws.send(JSON.stringify({ type: 'result', id: msg.id, ok: true, result: { text: 'landed' } })); }, 400);
        });
        const peer = new PeerBridge({ resolveHost: async () => ({ port: bridge.port, token: TOKEN }) });
        const seen = [];
        // The host gives up after 150 ms of quiet and the peer 5 s after that: progress keeps both waiting.
        const res = await peer.call('asset.import', {}, { timeoutMs: 150, onProgress: p => seen.push(p) });
        assert.deepEqual(res, { text: 'landed' });
        assert.ok(seen.length >= 3, `progress reached the peer (${seen.length})`);
        assert.equal(seen[0].message, 'Downloading');
        await peer.close();
    } finally { await bridge.close(); }
});
