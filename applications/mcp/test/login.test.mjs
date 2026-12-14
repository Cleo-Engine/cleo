// Signing the hosted agents in (agentLogin.mjs, terminal.mjs): what their status commands say, what their login
// commands print (the sign-in page, a code prompt), and how a sign-in runs for Studio's sign-in screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import headless from '@xterm/headless';
import serialize from '@xterm/addon-serialize';
import { LoginRun, asksForCode, cleanTerminalText, lastLine, parseClaudeAuth, parseCodexAuth, signInUrl } from '../src/agentLogin.mjs';
import { TerminalManager } from '../src/terminal.mjs';
import { CodexTerminal } from '../src/codexTerminal.mjs';

const XTERM = { Terminal: headless.Terminal, SerializeAddon: serialize.SerializeAddon };

class FakeBridge extends EventEmitter {
    constructor() { super(); this.frames = []; }
    sendToEditor(frame) { this.frames.push(frame); return true; }
    op(op, extra = {}) { this.emit('term', { type: 'term', op, ...extra }); }
    events(kind) { return this.frames.filter(f => f.type === 'term-event' && f.event.kind === kind).map(f => f.event); }
    last() { const s = this.events('state'); return s[s.length - 1]; }
}

/** A node-pty stand-in: what it was asked to run, what was typed into it, and how often it was killed. */
function fakePty() {
    const spawned = [];
    const module = {
        spawn(file, args, opts) {
            const p = {
                pid: 5151, file, args, opts, written: [], kills: 0, dataCb: null, exitCb: null,
                write(d) { this.written.push(d); },
                resize() {},
                // The host frees an exited pty with one more kill() (terminal.mjs releaseExited): not counted.
                kill() { if (this.exited) return; this.kills++; setTimeout(() => this.exit(1), 0); },
                exit(exitCode) { if (this.exited) return; this.exited = true; this.exitCb?.({ exitCode }); },
                onData(cb) { this.dataCb = cb; },
                onExit(cb) { this.exitCb = cb; },
                emit(d) { this.dataCb?.(d); },
            };
            spawned.push(p);
            return p;
        },
    };
    return { spawned, module };
}

async function until(pred, ms = 5000) {
    const end = Date.now() + ms;
    while (Date.now() < end) { const v = pred(); if (v) return v; await new Promise(r => setTimeout(r, 10)); }
    throw new Error('timed out');
}

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cleo-login-'));

/**
 * Claude Code hosted with a fake pty, its status command a node one-liner printing `status` (the program is node
 * itself, so the check really runs).
 */
function claude(status = { loggedIn: false, authMethod: 'none', apiProvider: 'firstParty' }) {
    const bridge = new FakeBridge();
    const pty = fakePty();
    const dataDir = tmp();
    class Fake extends TerminalManager {
        authCommand() { return ['-e', `console.log(${JSON.stringify(JSON.stringify(status))})`]; }
    }
    const mgr = new Fake({
        bridge, dataDir, discoveryFile: path.join(dataDir, 'agent-bridge.json'), env: { PATH: process.env.PATH ?? '' }, cwd: dataDir,
        modules: { pty: pty.module, ...XTERM }, claudePath: process.execPath, claudeDir: path.join(dataDir, 'claude'),
    });
    return { bridge, mgr, pty };
}

// --- what the status commands say ----------------------------------------------------------------------------

test("Claude Code's status: signed in with its method and account, signed out, another model provider, and nonsense", () => {
    const real = JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', email: 'dev@example.com', subscriptionType: 'max' }, null, 2);
    assert.deepEqual(parseClaudeAuth(real), { state: 'signed-in', method: 'Claude subscription', account: 'dev@example.com' });
    assert.deepEqual(parseClaudeAuth(JSON.stringify({ loggedIn: true, authMethod: 'console' })), { state: 'signed-in', method: 'Anthropic Console', account: null });
    assert.deepEqual(parseClaudeAuth(JSON.stringify({ loggedIn: false, apiProvider: 'firstParty' })), { state: 'signed-out' });
    assert.equal(parseClaudeAuth(JSON.stringify({ loggedIn: false, apiProvider: 'other-cloud' })).state, 'signed-in', 'another provider needs no sign-in');
    assert.equal(parseClaudeAuth(`A warning first\n${JSON.stringify({ loggedIn: false })}\n`).state, 'signed-out');
    for (const junk of ['', 'error: unknown command "auth"', '{ not json', '{"loggedIn":"yes"}']) assert.equal(parseClaudeAuth(junk).state, 'unknown', junk);
});

test("Codex's status: its exit code and what it prints", () => {
    assert.deepEqual(parseCodexAuth('Logged in using ChatGPT\n', 0), { state: 'signed-in', method: 'ChatGPT', account: null });
    assert.equal(parseCodexAuth('Logged in using an API key - sk-proj-***ABCD\n', 0).method, 'API key');
    assert.deepEqual(parseCodexAuth('\nNot logged in\n', 1), { state: 'signed-out' });
    assert.equal(parseCodexAuth('error: unexpected argument', 2).state, 'unknown');
    assert.equal(parseCodexAuth('', null).state, 'unknown', 'killed or timed out');
});

// --- what the login commands print ---------------------------------------------------------------------------

test('the sign-in page is found in what a login prints: a hyperlink, a redraw, and never the local callback', () => {
    const claudeUrl = 'https://claude.ai/oauth/authorize?code=true&client_id=abc&response_type=code&redirect_uri=http%3A%2F%2Flocalhost%3A54545%2Fcallback&state=xyz';
    const hyperlinked = `\x1b[2J\x1b[1;1HOpening browser to sign in\x1b[3;1HBrowser didn't open? Use the URL below to sign in\x1b[5;1H`
        + `\x1b]8;;${claudeUrl}\x07${claudeUrl.slice(0, 40)}\x1b]8;;\x07\x1b[7;1H\x1b[1mPaste code here if prompted >\x1b[0m `;
    const text = cleanTerminalText(hyperlinked);
    assert.equal(signInUrl(text), claudeUrl);
    assert.equal(asksForCode(text), true);
    assert.ok(!/\x1b/.test(text), 'no escape left');
    assert.ok(text.split('\n').some(l => l.startsWith("Browser didn't open?")), 'a cursor jump is a line break');

    const codexUrl = 'https://auth.openai.com/oauth/authorize?response_type=code&client_id=app_X&redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fauth%2Fcallback&scope=openid';
    const codex = `Starting local login server on http://localhost:1455.\r\nIf your browser did not open, navigate to this URL to authenticate:\r\n\r\n${codexUrl}.\r\n`;
    assert.equal(signInUrl(cleanTerminalText(codex)), codexUrl, 'the local server is skipped and the full stop trimmed');
    assert.equal(asksForCode(cleanTerminalText(codex)), false);
    assert.equal(signInUrl('nothing yet'), null);
    assert.equal(signInUrl('http://localhost:1455/auth/callback https://example.org/help'), 'https://example.org/help', 'another address, for want of a known one');
});

test("a failed login's last line says why", () => {
    assert.equal(lastLine(cleanTerminalText('Opening browser...\r\n\x1b[31mError: Login timed out\x1b[0m\r\n\r\n')), 'Error: Login timed out');
    assert.equal(lastLine(''), '');
    assert.equal(lastLine('x'.repeat(400)).length, 300);
});

test('a login run reports the page and the code prompt once each, types a clean code, and is killed once', async () => {
    const pty = fakePty();
    const changes = [];
    const exits = [];
    const released = [];
    const run = new LoginRun({
        pty: pty.module, file: 'claude', args: ['auth', 'login'], cwd: '/w', env: { A: '1' }, release: p => released.push(p),
        onChange: r => changes.push({ url: r.url, needsCode: r.needsCode }), onExit: (code, r) => exits.push({ code, cancelled: r.cancelled }),
    });
    const p = pty.spawned[0];
    assert.ok(p.opts.cols >= 1000, 'wide enough that the address is never wrapped');
    p.emit('Opening browser...\r\n');
    assert.equal(changes.length, 0, 'nothing to say yet');
    p.emit('https://claude.ai/oauth/authorize?x=1\r\n');
    p.emit('more text\r\n');
    p.emit('Paste code here if prompted > ');
    assert.deepEqual(changes, [{ url: 'https://claude.ai/oauth/authorize?x=1', needsCode: false }, { url: 'https://claude.ai/oauth/authorize?x=1', needsCode: true }]);
    run.submitCode('  abc#def\x1b[A\x03  ');
    run.submitCode('   ');
    assert.deepEqual(p.written, ['abc#def[A\r'], 'control characters dropped, an empty code not sent');
    run.cancel();
    run.cancel();
    await until(() => exits.length);
    assert.equal(p.kills, 1, 'killed once');
    assert.deepEqual(exits, [{ code: 1, cancelled: true }]);
    assert.deepEqual(released, [p]);
    run.submitCode('late');
    assert.equal(p.written.length, 1, 'nothing typed into a run that ended');
});

// --- the host -------------------------------------------------------------------------------------------------

test('the state says whether the agent is signed in, from its own status command', async () => {
    const out = claude({ loggedIn: false, apiProvider: 'firstParty' });
    await out.mgr.init();
    assert.equal(out.mgr.state().auth.state, 'checking', 'checking until it answers');
    await until(() => out.bridge.events('state').some(s => s.auth?.state === 'signed-out'));
    assert.equal(out.mgr.state().login, null);
    out.mgr.dispose();

    const inside = claude({ loggedIn: true, authMethod: 'claude.ai', email: 'a@b.c' });
    await inside.mgr.init();
    const st = await until(() => inside.bridge.events('state').find(s => s.auth?.state === 'signed-in'));
    assert.deepEqual(st.auth, { state: 'signed-in', method: 'Claude subscription', account: 'a@b.c' });
    inside.mgr.dispose();
});

test("a sign-in runs the agent's own login, follows it, and checks again once it is done", async () => {
    const { bridge, mgr, pty } = claude();
    await mgr.init();
    await until(() => mgr.auth.state === 'signed-out');
    bridge.op('login', { method: 'console' });
    const p = await until(() => pty.spawned[0]);
    assert.deepEqual(p.args, ['auth', 'login', '--console']);
    assert.deepEqual(bridge.last().login, { method: 'console', url: null, needsCode: false, error: null, running: true });

    bridge.op('start', { cols: 80, rows: 24 });
    bridge.op('login', { method: 'claudeai' });
    await new Promise(r => setTimeout(r, 30));
    assert.equal(pty.spawned.length, 1, 'no session and no second sign-in while one runs');

    p.emit('Use the URL below to sign in\r\nhttps://platform.claude.com/oauth/authorize?a=b\r\nPaste code here if prompted > ');
    const waiting = await until(() => bridge.events('state').find(s => s.login?.url));
    assert.equal(waiting.login.url, 'https://platform.claude.com/oauth/authorize?a=b');
    assert.equal(waiting.login.needsCode, true);
    bridge.op('login-code', { code: 'the-code' });
    assert.deepEqual(p.written, ['the-code\r']);

    const checksBefore = mgr.authCheck;
    p.exit(0);
    await until(() => mgr.authCheck > checksBefore);
    assert.equal(mgr.state().login, null, 'done: nothing left of it');
    mgr.dispose();
});

test('a failed sign-in says why, Check again puts it away, and an unknown method is refused', async () => {
    const { bridge, mgr, pty } = claude();
    await mgr.init();
    bridge.op('login', { method: 'claudeai' });
    const p = await until(() => pty.spawned[0]);
    assert.deepEqual(p.args, ['auth', 'login', '--claudeai']);
    p.emit('Opening browser...\r\n\x1b[31mOAuth error: access denied\x1b[0m\r\n');
    p.exit(1);
    const failed = await until(() => bridge.events('state').find(s => s.login?.error));
    assert.deepEqual(failed.login, { method: 'claudeai', url: null, needsCode: false, running: false, error: 'OAuth error: access denied' });

    bridge.op('auth');
    await until(() => mgr.state().login === null);

    bridge.op('login', { method: 'sso-of-some-kind' });
    const refused = await until(() => bridge.events('state').find(s => s.login?.method === 'sso-of-some-kind'));
    assert.match(refused.login.error, /has no "sso-of-some-kind" sign-in/);
    assert.equal(pty.spawned.length, 1);
    mgr.dispose();
});

test("the sign-in screen's quiet checks see a sign-in made elsewhere, and change nothing on screen until then", async () => {
    const dir = tmp();
    const statusFile = path.join(dir, 'status.json');
    const write = (/** @type {object} */ s) => fs.writeFileSync(statusFile, JSON.stringify(s));
    write({ loggedIn: false, apiProvider: 'firstParty' });
    const bridge = new FakeBridge();
    const pty = fakePty();
    class Fake extends TerminalManager {
        authCommand() { return ['-e', `process.stdout.write(require('fs').readFileSync(${JSON.stringify(statusFile)}, 'utf8'))`]; }
    }
    const mgr = new Fake({
        bridge, dataDir: dir, discoveryFile: path.join(dir, 'agent-bridge.json'), env: { PATH: process.env.PATH ?? '' }, cwd: dir,
        modules: { pty: pty.module, ...XTERM }, claudePath: process.execPath, claudeDir: path.join(dir, 'claude'),
    });
    await mgr.init();
    await until(() => mgr.auth.state === 'signed-out' && !mgr.authRunning);

    // Still signed out: one check for two asks, and nothing sent.
    const states = bridge.events('state').length;
    const checks = mgr.authCheck;
    bridge.op('auth', { quiet: true });
    bridge.op('auth', { quiet: true });
    assert.equal(mgr.authCheck, checks + 1, 'never two checks at once');
    await until(() => !mgr.authRunning);
    assert.equal(bridge.events('state').length, states, 'an answer that changes nothing is not sent');

    // A failed sign-in stays on screen through them.
    bridge.op('login', { method: 'claudeai' });
    const p = await until(() => pty.spawned[0]);
    p.emit('OAuth error: access denied\r\n');
    p.exit(1);
    await until(() => mgr.state().login?.error && !mgr.authRunning);
    bridge.op('auth', { quiet: true });
    await until(() => !mgr.authRunning);
    assert.equal(mgr.state().login?.error, 'OAuth error: access denied');

    // Signed in elsewhere: the next one says so, without a `checking` on the way.
    const from = bridge.events('state').length;
    write({ loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', email: 'a@b.c' });
    bridge.op('auth', { quiet: true });
    const st = await until(() => bridge.events('state').slice(from).find(s => s.auth?.state === 'signed-in'));
    assert.deepEqual(st.auth, { state: 'signed-in', method: 'Claude subscription', account: 'a@b.c' });
    assert.ok(!bridge.events('state').slice(from).some(s => s.auth?.state === 'checking'), 'never shown as checking');
    mgr.dispose();
});

test('Cancel ends the sign-in; a running session is never signed in over; another agent\'s frames are not its own', async () => {
    const { bridge, mgr, pty } = claude();
    await mgr.init();
    bridge.op('login', { method: 'claudeai' });
    const p = await until(() => pty.spawned[0]);
    bridge.op('login-cancel');
    bridge.op('login-cancel');
    await until(() => mgr.state().login === null && !mgr.loginRun);
    assert.equal(p.kills, 1);

    bridge.op('login', { method: 'claudeai', provider: 'codex' });
    await new Promise(r => setTimeout(r, 30));
    assert.equal(pty.spawned.length, 1, "Codex's sign-in is not Claude Code's");

    bridge.op('start', { cols: 80, rows: 24 });
    await until(() => pty.spawned[1]);
    bridge.op('login', { method: 'claudeai' });
    await new Promise(r => setTimeout(r, 30));
    assert.equal(pty.spawned.length, 2, 'no sign-in while a session runs');
    assert.equal(mgr.state().login, null);
    mgr.dispose();
});

test('Codex signs in with ChatGPT through `codex login`, and its status command is `codex login status`', () => {
    const dataDir = tmp();
    const codex = new CodexTerminal({ bridge: new FakeBridge(), dataDir, discoveryFile: path.join(dataDir, 'd.json'), env: {}, modules: { pty: fakePty().module, ...XTERM } });
    assert.deepEqual(codex.authCommand(), ['login', 'status']);
    assert.deepEqual(codex.loginArgs('chatgpt'), ['login']);
    assert.equal(codex.loginArgs('apiKey'), null, 'no API key through Studio');
    assert.equal(codex.parseAuth('', 'Not logged in', 1).state, 'signed-out');
    codex.dispose();
});
