// @ts-check
// The link to the running editor. Studio is a web page, and a page cannot listen on a socket, so the
// roles are reversed: this process hosts a loopback WebSocket and Studio connects OUT to it (the
// PlayCanvas Editor MCP topology). Every tool call is relayed to Studio, which owns the project data
// (IndexedDB) and the live scene, and runs the command there.
//
// Wire protocol (JSON text frames):
//   editor -> server   {type:'hello', token, client:{app, version, origin, project}, want?:['terminal']}
//   server -> editor   {type:'pending', for:'approval'}       (no token: the user is being asked; see below)
//   server -> editor   {type:'welcome', server:{name, version}, protocol, capabilities, grant:{via, terminal}}
//   server -> editor   {type:'grant', grant, capabilities, refused?}   (what this link may do changed)
//   editor -> server   {type:'ask', want:['terminal']}         (an allowed editor asks for the terminal too)
//   server -> editor   {type:'call', id, method, params}
//   editor -> server   {type:'result', id, ok:true, result} | {type:'result', id, ok:false, error:{message}}
//   editor -> server   {type:'progress', id, message?, progress?, total?}   (call `id` is still moving: a download)
//   server -> editor   {type:'cancel', id}                     (the agent gave up on call `id`: stop it)
//   editor -> server   {type:'status', client:{...}}           (project switched, play state, ...)
//   editor -> server   {type:'term', provider, op, ...}        (the agents hosted in Studio; terminal.mjs)
//   server -> editor   {type:'term-event', event}
//
// PEERS. When this bridge runs in the agent host (host.mjs), other processes -- the stdio MCP server each
// Claude Code session launches -- connect as peers ({type:'hello', role:'peer', token}) and send
// {type:'call', id, method, params, timeoutMs}; the host runs each through its one editor link and answers
// {type:'result', ...}. So any number of agents share Studio without fighting over its single socket.
// A peer's {type:'cancel', id} cancels its call, and the host passes the cancel on to Studio. The host passes
// Studio's progress on to the peer as {type:'progress', id, ...} with the peer's own id.
//
// TIMEOUTS. A call's `timeoutMs` is how long it may go without a sign of life: a progress frame starts it again, so
// a download that keeps moving is never given up on, up to `maxMs` in all. A call that goes quiet past it is given
// up on HERE only: Studio is not told to stop, and what it was doing may still finish.
//
// Security (the holes behind CVE-2025-52882 / CVE-2025-49596 were exactly an unauthenticated localhost
// socket): bound to 127.0.0.1 only; the Host header must name the loopback address (DNS rebinding); a
// browser Origin must be a local editor origin; and the first frame must carry the per-launch token that
// only the discovery file holds.
//
// EDITORS WITHOUT THE TOKEN (protocol 2, the Cleo Companion: applications/companion). A web Studio cannot read
// the discovery file, so it says hello with no token. That is let in only when this bridge has an `authorize`
// (the companion's main process, which asks the user natively) and the page's Origin header -- never what the
// hello says -- is one the companion was built to ask about, or a loopback one. The socket waits, unauthenticated,
// for the answer; frames sent meanwhile are ignored. The terminal is a permission of its own: a link without it
// gets no 'terminal'/'sessions'/'agents'/'login' capability, its `term` frames are dropped, and no `term-event` reaches it,
// because holding a hosted agent (Claude Code, Codex) is holding this computer. A token-holder (the dev server's page, the desktop app,
// a peer) is trusted as before.

import http from 'node:http';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { WebSocketServer } from 'ws';

/**
 * Close codes Studio shows to the user. DENIED: the user said no (or took the permission back). UNAPPROVED:
 * nobody answered, or this host cannot ask (a dev host has no one to ask: it takes token-holders only).
 */
export const CLOSE = { BAD_TOKEN: 4401, DENIED: 4403, UNAPPROVED: 4406, NO_HELLO: 4408, REPLACED: 4409 };

/** The Studio link's version. 2: editors without the token, approved by the user; grants; `ask`. */
export const PROTOCOL = 2;

/** How long a tokenless editor waits for the user's answer before it is told nobody answered. */
const APPROVAL_TIMEOUT_MS = 120_000;

/** What only a link with the terminal is offered: the hosted agents, their conversations, and signing them in. */
const TERMINAL_CAPABILITIES = new Set(['terminal', 'sessions', 'agents', 'login']);

/** The longest a call may run in all, however much progress it reports (a large download, a long bake). */
export const MAX_CALL_MS = 30 * 60_000;

/**
 * What a call's progress frame says, as the agent is told it: `message` (what Studio is doing), `progress` and
 * `total` (bytes, probes...) when it counts something.
 * @typedef {{ message?: string, progress?: number, total?: number }} CallProgress
 */

/** The fields of a progress frame worth passing on, checked: a frame is Studio's word, not to be trusted blindly. @param {any} msg @returns {CallProgress} */
export function progressOf(msg) {
    /** @type {CallProgress} */
    const out = {};
    if (typeof msg?.message === 'string' && msg.message) out.message = msg.message.slice(0, 200);
    if (typeof msg?.progress === 'number' && Number.isFinite(msg.progress)) out.progress = msg.progress;
    if (typeof msg?.total === 'number' && Number.isFinite(msg.total) && msg.total > 0) out.total = msg.total;
    return out;
}

/**
 * Why a call was given up on. A call that went quiet after reporting progress may still be working (a model's import
 * after its download), and Studio was not told to stop, so what it does may still land.
 * @param {string} method @param {number} timeoutMs @param {boolean} progressed @param {boolean} capped
 */
export function timeoutText(method, timeoutMs, progressed, capped) {
    const s = Math.round(timeoutMs / 1000);
    const still = 'Studio was not told to stop, so it may still finish: check before running it again '
        + '(asset_list shows an import that landed, logs_read what went wrong).';
    if (capped) return `"${method}" ran past ${Math.round(MAX_CALL_MS / 60000)} minutes in all and was given up on here. ${still}`;
    if (progressed) return `Studio stopped reporting progress on "${method}" for ${s} s. ${still}`;
    return `Studio did not answer "${method}" within ${s} s. `
        + 'It may be busy (a long import or bake), or its tab may be hidden and throttled. ' + still;
}

export class BridgeError extends Error {
    /** @param {string} code @param {string} message */
    constructor(code, message) { super(message); this.code = code; }
}

/**
 * Is `origin` a page this server will take commands from? Local http origins (the Vite dev server on any
 * port, a worktree's second editor) and the packaged desktop app's `app://studio`. A missing Origin is a
 * non-browser client (a test, a script): it still needs the token, so it is let through.
 * @param {string | undefined} origin
 * @param {readonly string[]} extra exact origins added through CLEO_MCP_ALLOWED_ORIGINS
 */
export function isAllowedOrigin(origin, extra = []) {
    if (!origin) return true;
    if (extra.includes(origin)) return true;
    if (origin === 'app://studio') return true;
    let url;
    try { url = new URL(origin); } catch { return false; }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    return url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]';
}

/**
 * May a Studio at `origin` say hello WITHOUT the token, to be allowed by the user? Only an exact origin the
 * companion was built to ask about (its web Studio), or a loopback http(s) page. Never a missing Origin: a
 * non-browser client has the discovery file, so it has the token.
 * @param {string | undefined} origin
 * @param {readonly string[]} askable
 */
export function isAskableOrigin(origin, askable = []) {
    if (!origin || origin === 'app://studio') return false;
    if (askable.includes(origin)) return true;
    let url;
    try { url = new URL(origin); } catch { return false; }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    return url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]';
}

/**
 * @typedef {{ via: 'token' | 'approval', terminal: boolean }} Grant
 * @typedef {{ allow: boolean | null, terminal?: boolean, reason?: string }} Answer
 *   allow: true (welcome), false (the user said no), null (no answer: dismissed, timed out, nobody to ask)
 * @typedef {(req: { origin: string, client: any, want: string[], ask: 'connect' | 'terminal', signal: AbortSignal })
 *   => Promise<Answer>} Authorize
 */

/**
 * Does the Host header name this server on a loopback address? A DNS-rebound page reaches 127.0.0.1 under
 * the attacker's own hostname, which is what this rejects.
 * @param {string | undefined} host
 * @param {number} port
 */
export function isLoopbackHost(host, port) {
    if (!host) return false;
    return host === `127.0.0.1:${port}` || host === `localhost:${port}` || host === `[::1]:${port}`;
}

/** @param {string} a @param {string} b */
function sameToken(a, b) {
    const x = Buffer.from(String(a)), y = Buffer.from(String(b));
    return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export class EditorBridge extends EventEmitter {
    /**
     * @param {{ port: number, token: string, allowedOrigins?: string[], serverInfo?: {name: string, version: string},
     *           log?: (msg: string) => void, helloTimeoutMs?: number, capabilities?: string[],
     *           askableOrigins?: string[], authorize?: Authorize, strictPort?: boolean, approvalTimeoutMs?: number }} opts
     *   `authorize` lets editors without the token in, once the user allows them (see the header); without it they
     *   are refused. `strictPort`: the port or nothing (the companion's editors look for it there).
     */
    constructor(opts) {
        super();
        this.requestedPort = opts.port;
        this.token = opts.token;
        this.allowedOrigins = opts.allowedOrigins ?? [];
        this.askableOrigins = opts.askableOrigins ?? [];
        this.authorize = opts.authorize ?? null;
        this.strictPort = !!opts.strictPort;
        this.approvalTimeoutMs = opts.approvalTimeoutMs ?? APPROVAL_TIMEOUT_MS;
        this.serverInfo = opts.serverInfo ?? { name: 'cleo-mcp', version: '0.0.0' };
        this.log = opts.log ?? (() => {});
        this.helloTimeoutMs = opts.helloTimeoutMs ?? 5000;
        /** What this end offers Studio beyond tool calls: 'terminal' in the agent host. */
        this.capabilities = opts.capabilities ?? [];
        /** @type {number} */
        this.port = 0;
        /** @type {import('ws').WebSocket | null} */
        this.socket = null;
        /** What the connected editor said about itself (project, version, origin). */
        this.client = /** @type {any} */ (null);
        /** What the connected editor may do. @type {Grant | null} */
        this.grant = null;
        /** An `ask` from Studio being put to the user. */
        this.asking = false;
        this.nextId = 1;
        /** @type {Map<number, {resolve: (v: any) => void, reject: (e: Error) => void, timer: NodeJS.Timeout, method: string, progress?: (msg: any) => void}>} */
        this.pending = new Map();
        /** Connected peer processes (see the header). */
        /** @type {Set<import('ws').WebSocket>} */
        this.peers = new Set();
        this.http = http.createServer((req, res) => {
            // Nothing but the WebSocket lives here. Say what this is, without any project data.
            res.writeHead(426, { 'Content-Type': 'text/plain' }).end('Cleo MCP editor bridge: WebSocket only.\n');
        });
        this.wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 * 1024 });
        this.http.on('upgrade', (req, socket, head) => this._upgrade(req, socket, head));
    }

    /** Listen on the requested port, or on any free one if it is taken. Resolves to the port in use. */
    async start() {
        const listen = (/** @type {number} */ port) => new Promise((resolve, reject) => {
            const onError = (/** @type {any} */ err) => { this.http.off('listening', onListening); reject(err); };
            const onListening = () => { this.http.off('error', onError); resolve(undefined); };
            this.http.once('error', onError);
            this.http.once('listening', onListening);
            this.http.listen(port, '127.0.0.1');
        });
        try {
            await listen(this.requestedPort);
        } catch (err) {
            if (/** @type {any} */ (err).code !== 'EADDRINUSE' || this.strictPort) throw err;
            this.log(`port ${this.requestedPort} is in use; taking a free one`);
            await listen(0);
        }
        this.port = /** @type {import('node:net').AddressInfo} */ (this.http.address()).port;
        return this.port;
    }

    async close() {
        this._failPending(new BridgeError('closed', 'The MCP server is shutting down.'));
        this.socket?.close(1001, 'server shutting down');
        for (const p of this.peers) p.close(1001, 'host shutting down');
        // And any socket still saying hello or waiting for the user's answer.
        for (const ws of this.wss.clients) if (ws !== this.socket && !this.peers.has(ws)) ws.terminate();
        this.wss.close();
        await new Promise(resolve => this.http.close(() => resolve(undefined)));
    }

    get connected() { return !!this.socket && this.socket.readyState === 1 && !!this.client; }

    /**
     * Wait up to `ms` for a Studio. Used right after start-up, when Studio's discovery poll has not
     * found the new server yet.
     * @param {number} ms
     */
    waitForEditor(ms) {
        if (this.connected) return Promise.resolve(true);
        return new Promise(resolve => {
            const timer = setTimeout(() => { this.off('connected', onConnected); resolve(false); }, ms);
            const onConnected = () => { clearTimeout(timer); resolve(true); };
            this.once('connected', onConnected);
        });
    }

    /**
     * Run `method` in Studio and resolve with what it returns. `signal` cancels it: the call rejects
     * at once and Studio is told to stop the work (a play run stops, a queued change never starts).
     * `timeoutMs` is how long it may go without a sign of life: each progress frame Studio sends for it starts that
     * wait again (and is handed to `onProgress`), up to `maxMs` in all (see the header's TIMEOUTS).
     * @param {string} method
     * @param {unknown} params
     * @param {{ timeoutMs?: number, maxMs?: number, waitForEditorMs?: number, signal?: AbortSignal,
     *           onProgress?: (p: CallProgress) => void }} [opts]
     */
    async call(method, params, opts = {}) {
        if (opts.signal?.aborted) throw new BridgeError('cancelled', `"${method}" was cancelled.`);
        if (!this.connected && !(await this.waitForEditor(opts.waitForEditorMs ?? 4000))) {
            throw new BridgeError('not_connected', notConnected());
        }
        const socket = /** @type {import('ws').WebSocket} */ (this.socket);
        const id = this.nextId++;
        const timeoutMs = opts.timeoutMs ?? 30000;
        const maxMs = Math.max(timeoutMs, opts.maxMs ?? MAX_CALL_MS);
        const startedAt = Date.now();
        const signal = opts.signal;
        return new Promise((resolve, reject) => {
            const onAbort = () => {
                const entry = this.pending.get(id);
                if (!entry) return;
                this.pending.delete(id);
                clearTimeout(entry.timer);
                if (socket.readyState === 1) socket.send(JSON.stringify({ type: 'cancel', id }));
                reject(new BridgeError('cancelled', `"${method}" was cancelled; Studio was told to stop it.`));
            };
            const settle = (/** @type {(v: any) => void} */ fn) => (/** @type {any} */ v) => { signal?.removeEventListener('abort', onAbort); fn(v); };
            let progressed = false;
            /** Give up after `ms` more without a sign of life; `capped`: the wait is the call's last. */
            const arm = (/** @type {number} */ ms, /** @type {boolean} */ capped) => setTimeout(() => {
                this.pending.delete(id);
                signal?.removeEventListener('abort', onAbort);
                reject(new BridgeError('timeout', timeoutText(method, timeoutMs, progressed, capped)));
            }, ms);
            const entry = {
                resolve: settle(resolve), reject: settle(reject), timer: arm(timeoutMs, timeoutMs >= maxMs), method,
                progress: (/** @type {any} */ msg) => {
                    progressed = true;
                    clearTimeout(entry.timer);
                    const left = maxMs - (Date.now() - startedAt);
                    entry.timer = arm(Math.max(0, Math.min(timeoutMs, left)), left <= timeoutMs);
                    try { opts.onProgress?.(progressOf(msg)); } catch { /* a listener's failure is not the call's */ }
                },
            };
            this.pending.set(id, entry);
            signal?.addEventListener('abort', onAbort, { once: true });
            socket.send(JSON.stringify({ type: 'call', id, method, params: params ?? {} }));
        });
    }

    /** @param {import('node:http').IncomingMessage} req @param {import('node:stream').Duplex} socket @param {Buffer} head */
    _upgrade(req, socket, head) {
        const origin = req.headers.origin;
        const admitted = isAllowedOrigin(origin, this.allowedOrigins) || this._askable(origin);
        if (!isLoopbackHost(req.headers.host, this.port) || !admitted) {
            this.log(`refused a connection (host ${req.headers.host}, origin ${origin ?? 'none'})`);
            socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
            return;
        }
        this.wss.handleUpgrade(req, socket, head, ws => this._accept(ws, origin));
    }

    /** May a tokenless editor at `origin` be put to the user? Only with someone to ask. @param {string | undefined} origin */
    _askable(origin) {
        return !!this.authorize && isAskableOrigin(origin, this.askableOrigins);
    }

    /** @param {import('ws').WebSocket} ws @param {string | undefined} origin */
    _accept(ws, origin) {
        /** 'hello' until the first frame; 'pending' while the user is asked; then 'editor' or 'peer'. */
        let phase = 'hello';
        const helloTimer = setTimeout(() => { if (phase === 'hello') ws.close(CLOSE.NO_HELLO, 'no hello'); }, this.helloTimeoutMs);

        ws.on('message', raw => {
            let msg;
            try { msg = JSON.parse(String(raw)); } catch { return; }
            // Nothing counts before the user's answer; a peer's frames are its own handler's (_acceptPeer).
            if (phase === 'pending' || phase === 'peer') return;
            if (phase === 'hello') {
                clearTimeout(helloTimer);
                const token = typeof msg?.token === 'string' ? msg.token : '';
                if (msg?.type !== 'hello') { ws.close(CLOSE.BAD_TOKEN, 'bad token'); return; }
                if (token) {
                    if (!sameToken(token, this.token)) { ws.close(CLOSE.BAD_TOKEN, 'bad token'); return; }
                    if (msg.role === 'peer') { phase = 'peer'; this._acceptPeer(ws, msg); return; }
                    phase = 'editor';
                    this._welcomeEditor(ws, msg, origin, { via: 'token', terminal: true });
                    return;
                }
                // No token: a Studio the user must allow (the Cleo Companion), never a peer.
                if (msg.role === 'peer' || !this._askable(origin)) { ws.close(CLOSE.BAD_TOKEN, 'bad token'); return; }
                phase = 'pending';
                void this._approve(ws, msg, /** @type {string} */ (origin)).then(grant => {
                    if (!grant) return;
                    phase = 'editor';
                    this._welcomeEditor(ws, msg, origin, grant);
                });
                return;
            }
            if (msg?.type === 'result') {
                const entry = this.pending.get(msg.id);
                if (!entry) return;
                this.pending.delete(msg.id);
                clearTimeout(entry.timer);
                if (msg.ok) entry.resolve(msg.result);
                else entry.reject(new BridgeError(msg.error?.code ?? 'editor_error', msg.error?.message ?? 'Studio reported an error.'));
            } else if (msg?.type === 'progress') {
                // Only the editor's own calls: an old socket's frames are not this link's.
                if (this.socket === ws) this.pending.get(msg.id)?.progress?.(msg);
            } else if (msg?.type === 'status') {
                // The origin stays the header's: a Studio cannot rename itself into another site's grant.
                if (this.socket === ws) this.client = { ...this.client, ...(msg.client ?? {}), origin: this.client?.origin };
            } else if (msg?.type === 'term') {
                // Only Studio drives the hosted terminal (peers never get here), and only one allowed to.
                if (this.socket === ws && this.grant?.terminal) this.emit('term', msg);
            } else if (msg?.type === 'ask') {
                if (this.socket === ws) void this._ask(ws, msg);
            }
        });

        ws.on('close', () => {
            clearTimeout(helloTimer);
            if (this.socket !== ws) return;
            this.socket = null;
            this.client = null;
            this.grant = null;
            this._failPending(new BridgeError('disconnected',
                'Studio disconnected during the call (a reload or a project switch reloads the page). '
                + 'Call editor_status to see when it is back.'));
            this.log('editor disconnected');
            this.emit('disconnected');
        });
        ws.on('error', err => this.log(`socket error: ${err.message}`));
    }

    /**
     * Send a frame to the connected editor; false when there is none. The hosted terminal's events go only to a
     * link allowed the terminal: they are the agents' screens and their saved conversations.
     * @param {any} frame
     */
    sendToEditor(frame) {
        if (!this.socket || this.socket.readyState !== 1 || !this.client) return false;
        if (frame?.type === 'term-event' && !this.grant?.terminal) return false;
        this.socket.send(JSON.stringify(frame));
        return true;
    }

    /** What a link with `grant` is offered: without the terminal, nothing of it. @param {Grant} grant */
    capabilitiesFor(grant) {
        return grant.terminal ? this.capabilities : this.capabilities.filter(c => !TERMINAL_CAPABILITIES.has(c));
    }

    /**
     * The user changed what `origin` may do (the companion's tray): the live link follows at once. `grant` null
     * takes it away (the link closes); `terminal` false stops sending it the terminal ('terminal-revoked').
     * Token links are not the user's to grant here, so they never change.
     * @param {string} origin @param {{ terminal: boolean } | null} grant
     */
    regrant(origin, grant) {
        const ws = this.socket;
        if (!ws || this.grant?.via !== 'approval' || this.client?.origin !== origin) return;
        if (!grant) { ws.close(CLOSE.DENIED, 'revoked'); return; }
        const had = this.grant.terminal;
        this.grant = { via: 'approval', terminal: !!grant.terminal };
        ws.send(JSON.stringify({ type: 'grant', grant: this.grant, capabilities: this.capabilitiesFor(this.grant) }));
        this.log(`${origin} may ${this.grant.terminal ? 'now' : 'no longer'} use the terminal`);
        if (had && !this.grant.terminal) this.emit('terminal-revoked', origin);
    }

    /**
     * Make `ws` Studio. One at a time, the newest wins: a reload or a second tab replaces the old socket,
     * whose calls in flight fail rather than land in a page the user has left.
     * @param {import('ws').WebSocket} ws @param {any} hello @param {string | undefined} origin @param {Grant} grant
     */
    _welcomeEditor(ws, hello, origin, grant) {
        if (this.socket && this.socket !== ws) {
            this._failPending(new BridgeError('replaced', 'Another editor connected; the call was cancelled.'));
            this.socket.close(CLOSE.REPLACED, 'replaced by a newer editor connection');
        }
        this.socket = ws;
        this.grant = grant;
        this.client = { ...(hello.client ?? {}), origin: origin ?? hello.client?.origin };
        ws.send(JSON.stringify({ type: 'welcome', server: this.serverInfo, protocol: PROTOCOL, capabilities: this.capabilitiesFor(grant), grant }));
        this.log(`editor connected (${grant.via === 'token' ? 'token' : `allowed by the user${grant.terminal ? ', with the terminal' : ''}`}): ${describeClient(this.client)}`);
        this.emit('connected', this.client);
    }

    /**
     * Put a tokenless editor to the user. Resolves to its grant, or null once the socket was closed with why.
     * The Origin header decides, never the hello's `client.origin`.
     * @param {import('ws').WebSocket} ws @param {any} hello @param {string} origin
     * @returns {Promise<Grant | null>}
     */
    async _approve(ws, hello, origin) {
        const client = { ...(hello.client ?? {}), origin };
        const want = Array.isArray(hello.want) ? hello.want.map(String) : [];
        const answer = await this._put(ws, { origin, client, want, ask: 'connect' });
        if (ws.readyState !== 1) return null;
        if (answer.allow === true) return { via: 'approval', terminal: !!answer.terminal };
        if (answer.allow === false) ws.close(CLOSE.DENIED, 'denied');
        else ws.close(CLOSE.UNAPPROVED, (answer.reason ?? 'unanswered').slice(0, 100));
        return null;
    }

    /**
     * Studio (allowed, without the terminal) asks for the terminal: the Claude panel opened. One question at
     * a time; the answer comes back as a `grant` frame, `refused` when it is still no.
     * @param {import('ws').WebSocket} ws @param {any} msg
     */
    async _ask(ws, msg) {
        const want = Array.isArray(msg.want) ? msg.want.map(String) : [];
        if (!want.includes('terminal') || this.grant?.via !== 'approval' || this.grant.terminal || this.asking) return;
        this.asking = true;
        try {
            const answer = await this._put(ws, { origin: this.client.origin, client: this.client, want, ask: 'terminal' });
            if (this.socket !== ws || !this.grant) return;
            if (answer.allow === true && answer.terminal) this.grant = { via: 'approval', terminal: true };
            ws.send(JSON.stringify({ type: 'grant', grant: this.grant, capabilities: this.capabilitiesFor(this.grant), refused: !this.grant.terminal }));
        } finally {
            this.asking = false;
        }
    }

    /**
     * Ask `authorize`, telling the Studio it waits ('pending'). Gives up when the socket closes or nobody answers
     * in time.
     * @param {import('ws').WebSocket} ws @param {{ origin: string, client: any, want: string[], ask: 'connect' | 'terminal' }} req
     * @returns {Promise<Answer>}
     */
    async _put(ws, req) {
        if (!this.authorize) return { allow: null, reason: 'no-approver' };
        const controller = new AbortController();
        const onClose = () => controller.abort();
        ws.once('close', onClose);
        const timer = setTimeout(() => controller.abort(), this.approvalTimeoutMs);
        if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'pending', for: req.ask === 'connect' ? 'approval' : 'terminal' }));
        this.log(`asking the user about ${req.origin} (${req.ask})`);
        // Settled by the first of the answer and the end of the wait: an approver that never answers holds nothing.
        /** @type {Promise<Answer>} */
        const gaveUp = new Promise(resolve => controller.signal.addEventListener('abort', () => resolve({ allow: null, reason: 'unanswered' }), { once: true }));
        try {
            const answer = await Promise.race([this.authorize({ ...req, signal: controller.signal }), gaveUp]);
            return controller.signal.aborted ? { allow: null, reason: 'unanswered' } : (answer ?? { allow: null });
        } catch (err) {
            return { allow: null, reason: String(/** @type {any} */ (err)?.message ?? err) };
        } finally {
            clearTimeout(timer);
            ws.off('close', onClose);
        }
    }

    /** @param {import('ws').WebSocket} ws @param {any} hello */
    _acceptPeer(ws, hello) {
        this.peers.add(ws);
        ws.send(JSON.stringify({ type: 'welcome', server: this.serverInfo, role: 'host' }));
        this.log(`peer connected: ${hello.client?.name ?? 'unnamed'} (${this.peers.size} now)`);
        this.emit('peer-connected');
        /** This peer's calls still running, by ITS id: a cancel from it aborts the one it names. */
        /** @type {Map<number, AbortController>} */
        const running = new Map();
        ws.on('message', raw => {
            let msg;
            try { msg = JSON.parse(String(raw)); } catch { return; }
            if (msg?.type === 'cancel' && typeof msg.id === 'number') { running.get(msg.id)?.abort(); return; }
            if (msg?.type !== 'call' || typeof msg.id !== 'number') return;
            const reply = (/** @type {object} */ body) => { if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'result', id: msg.id, ...body })); };
            const controller = new AbortController();
            running.set(msg.id, controller);
            // Studio's progress, on to the peer under ITS id: its own wait starts again with it.
            const onProgress = (/** @type {CallProgress} */ p) => { if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'progress', id: msg.id, ...p })); };
            this.call(String(msg.method), msg.params, {
                timeoutMs: msg.timeoutMs, maxMs: msg.maxMs, waitForEditorMs: msg.waitForEditorMs, signal: controller.signal, onProgress,
            })
                .then(result => reply({ ok: true, result }),
                    err => reply({ ok: false, error: { code: err?.code ?? 'editor_error', message: err?.message ?? String(err) } }))
                .finally(() => running.delete(msg.id));
        });
        ws.on('close', () => {
            // The peer's session is gone: what it was waiting for no longer has anyone to report to.
            for (const c of running.values()) c.abort();
            running.clear();
            this.peers.delete(ws);
            this.log(`peer disconnected (${this.peers.size} left)`);
            this.emit('peer-disconnected');
        });
        ws.on('error', err => this.log(`peer socket error: ${err.message}`));
    }

    /** @param {Error} err */
    _failPending(err) {
        for (const [, entry] of this.pending) { clearTimeout(entry.timer); entry.reject(err); }
        this.pending.clear();
    }
}

/** @param {any} c */
export function describeClient(c) {
    if (!c) return 'none';
    const project = c.project?.name ? `project "${c.project.name}"` : 'no project open';
    return `${c.app ?? 'editor'} ${c.version ?? ''} at ${c.origin ?? '?'}, ${project}`.replace(/\s+/g, ' ');
}

/** What an agent is told when no editor is linked: how to link one, for the way this host runs. */
function notConnected() {
    const chip = 'Its "Agent" chip in the menu bar shows a green dot once linked. If the chip says "Agent off", '
        + 'click it and choose Connect (or Retry).';
    if (process.env.CLEO_COMPANION === '1') {
        return 'No Cleo Studio is connected to the Cleo Companion. Open the Cleo Studio (in the browser or the '
            + 'desktop app) with a project whose MCP server addon is on (Project > Addons), and connect it from its '
            + `"Agent" chip; the first time, the companion asks whether to allow it. ${chip}`;
    }
    return 'No Cleo Studio is connected to this MCP server. Start Studio '
        + '(`npm run studio:dev` from the engine root, or `npm run desktop:dev`) and open a project with the MCP server '
        + `addon on (Project > Addons): Studio links to agents while that addon is on. ${chip}`;
}
