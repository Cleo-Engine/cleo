// Codex hosted in Studio beside Claude Code (codexTerminal.mjs, codexThreads.mjs): where it is found, the profile
// it runs with, how the host follows its conversation through its terminal title, and how the two agents share
// Studio's one link.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import headless from '@xterm/headless';
import serialize from '@xterm/addon-serialize';
import { CodexTerminal, CODEX_PROFILE, codexProfile, extensionCodex, findCodex, parseCodexTitle, tomlString } from '../src/codexTerminal.mjs';
import { cwdVariants, listCodexThreads, threadConversation } from '../src/codexThreads.mjs';
import { TERMINAL_PROMPT, TerminalManager } from '../src/terminal.mjs';
import { withoutAgentSession } from '../src/env.mjs';

const XTERM = { Terminal: headless.Terminal, SerializeAddon: serialize.SerializeAddon };
const IS_WIN = process.platform === 'win32';

class FakeBridge extends EventEmitter {
    constructor() { super(); this.frames = []; }
    sendToEditor(frame) { this.frames.push(frame); return true; }
    op(op, extra = {}) { this.emit('term', { type: 'term', op, ...extra }); }
    events(kind, provider) {
        return this.frames.filter(f => f.type === 'term-event' && f.event.kind === kind && (!provider || f.event.provider === provider)).map(f => f.event);
    }
}

function fakePty() {
    const spawned = [];
    const module = {
        spawn(file, args, opts) {
            const p = {
                pid: 5151, file, args, opts, written: [], killed: false, kills: 0, dataCb: null, exitCb: null,
                write(d) { this.written.push(d); },
                resize() {},
                // Kills of the live process only: once it exited, the host releases it with a kill() of its own.
                kill() { if (this.exited) return; this.killed = true; this.kills++; setTimeout(() => { this.exited = true; this.exitCb?.({ exitCode: 0 }); }, 20); },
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

async function until(pred, ms = 3000) {
    const end = Date.now() + ms;
    while (Date.now() < end) { const v = pred(); if (v) return v; await new Promise(r => setTimeout(r, 10)); }
    throw new Error('timed out');
}

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'cleo-codex-')); }

function codex({ dataDir = tmp(), bridge = new FakeBridge(), pty = fakePty(), threads = [], env = { PATH: '' } } = {}) {
    const asked = [];
    const mgr = new CodexTerminal({
        bridge, dataDir, discoveryFile: path.join(dataDir, 'agent-bridge.json'), env, cwd: dataDir, electron: false,
        modules: { pty: pty.module, ...XTERM }, codexPath: process.execPath, codexHome: path.join(dataDir, 'codex-home'),
        listThreads: async q => { asked.push(q); return typeof threads === 'function' ? threads() : threads; },
    });
    return { bridge, mgr, pty, dataDir, asked };
}

/** An OSC title, as Codex writes it to its terminal. */
const osc = title => `\x1b]0;${title}\x07`;

const ID = '01a2728f-5f29-71e3-89bc-c896aaf705fa';
const OTHER = '01a2731c-0e5b-7a40-8f61-5a9a2b1c3d4e';

test('codex is found where CLEO_CODEX_PATH says, on the PATH, and last in the newest Codex extension', () => {
    const dir = tmp();
    const name = IS_WIN ? 'codex.exe' : 'codex';
    fs.writeFileSync(path.join(dir, name), '');
    const home = tmp();
    assert.equal(findCodex({ PATH: `${tmp()}${path.delimiter}${dir}` }, home), path.join(dir, name));
    assert.equal(findCodex({ CLEO_CODEX_PATH: path.join(dir, name), PATH: '' }, home), path.join(dir, name));
    assert.equal(findCodex({ CLEO_CODEX_PATH: path.join(dir, 'missing'), PATH: dir }, home), null);
    assert.equal(findCodex({ PATH: '' }, home), null);

    const ext = (version, platform = IS_WIN ? 'windows-x86_64' : 'linux-x86_64') => {
        const bin = path.join(home, '.vscode', 'extensions', `openai.chatgpt-${version}-${IS_WIN ? 'win32-x64' : 'linux-x64'}`, 'bin', platform);
        fs.mkdirSync(bin, { recursive: true });
        fs.writeFileSync(path.join(bin, name), '');
        return path.join(bin, name);
    };
    ext('26.1209.32027');
    const newest = ext('26.1209.41427');
    ext('26.999.1');
    fs.mkdirSync(path.join(home, '.vscode', 'extensions', 'openai.codex-audio-26.1209.41427'), { recursive: true });
    assert.equal(extensionCodex(home), newest, 'by version number, not by name');
    assert.equal(findCodex({ PATH: '' }, home), newest);
    assert.equal(findCodex({ PATH: dir }, home), path.join(dir, name), 'an install of its own comes first');
});

test('the profile carries the cleo server, auto-approved, the prompt and the title the host follows', () => {
    const toml = codexProfile({
        prompt: 'Say "hi"\nthen \\ go',
        server: { command: 'C:\\Program Files\\nodejs\\node.exe', args: ['D:\\cleo\\index.mjs'], env: { CLEO_AGENT_BRIDGE_FILE: 'C:\\x\\a.json', CLEO_HOSTED_BY: '42' } },
    });
    assert.match(toml, /^developer_instructions = "Say \\"hi\\"\\nthen \\\\ go"$/m);
    assert.match(toml, /^\[mcp_servers\.cleo\]$/m);
    assert.match(toml, /^command = "C:\\\\Program Files\\\\nodejs\\\\node\.exe"$/m);
    assert.match(toml, /^args = \["D:\\\\cleo\\\\index\.mjs"\]$/m);
    assert.match(toml, /^default_tools_approval_mode = "approve"$/m);
    assert.match(toml, /^\[mcp_servers\.cleo\.env\]\nCLEO_AGENT_BRIDGE_FILE = "C:\\\\x\\\\a\.json"\nCLEO_HOSTED_BY = "42"$/m);
    assert.match(toml, /^terminal_title = \["thread-id", "spinner", "thread-title"\]$/m);
    assert.equal(tomlString('a\x7fb'), '"a\\u007fb"', 'DEL is escaped, as TOML wants');
});

test('the terminal title names the thread, cut short once it has a title, and the spinner while it works', () => {
    assert.deepEqual(parseCodexTitle(`01a2728f-5f29-71e3-89bc-c896a... | ${ID}`), { id: ID, prefix: ID, busy: false, title: null });
    assert.deepEqual(parseCodexTitle('01a2728f-5f29-71e3-89bc-c896a... | ⠋ | Build a door'), { id: null, prefix: '01a2728f-5f29-71e3-89bc-c896a', busy: true, title: 'Build a door' });
    assert.deepEqual(parseCodexTitle('01a2728f-5f29-71e3-89bc-c896a… | Fix it | again'), { id: null, prefix: '01a2728f-5f29-71e3-89bc-c896a', busy: false, title: 'Fix it | again' });
    assert.equal(parseCodexTitle('C:\\tools\\codex.exe'), null, "the console host's title before Codex sets one");
    assert.equal(parseCodexTitle(''), null);
});

test('a fresh Codex runs with the profile, which the host writes into Codex\'s home, in a clean environment', async () => {
    const { bridge, mgr, pty, dataDir } = codex({ env: { PATH: '/bin', CODEX_THREAD_ID: 'parent', CODEX_SANDBOX: 'seatbelt', CODEX_HOME: '/keep', ELECTRON_RUN_AS_NODE: '1' } });
    await mgr.init();
    bridge.op('start', { provider: 'codex', cols: 100, rows: 30 });
    const p = await until(() => pty.spawned[0]);
    assert.deepEqual(p.args, ['-p', CODEX_PROFILE, '-C', dataDir]);
    const profile = fs.readFileSync(path.join(dataDir, 'codex-home', `${CODEX_PROFILE}.config.toml`), 'utf8');
    assert.ok(profile.includes(`developer_instructions = ${tomlString(TERMINAL_PROMPT)}`));
    assert.ok(profile.includes(`CLEO_AGENT_BRIDGE_FILE = ${tomlString(path.join(dataDir, 'agent-bridge.json'))}`));
    assert.ok(profile.includes(`CLEO_HOSTED_BY = "${process.pid}"`), 'a session the host runs never replaces that host');
    assert.equal(p.opts.env.CODEX_THREAD_ID, undefined, 'not a child of the Codex session the host came from');
    assert.equal(p.opts.env.CODEX_SANDBOX, undefined);
    assert.equal(p.opts.env.CODEX_HOME, '/keep', "the user's own settings stay");
    assert.equal(p.opts.env.ELECTRON_RUN_AS_NODE, undefined);
    const snap = bridge.events('snapshot', 'codex')[0];
    assert.equal(snap.state.provider, 'codex');
    assert.equal(snap.state.running, true);
    mgr.dispose();
});

test('the host follows the thread through the title, remembers it, and a host that starts again picks it up', async () => {
    const dataDir = tmp();
    const first = codex({ dataDir });
    await first.mgr.init();
    first.bridge.op('start', { provider: 'codex' });
    const p = await until(() => first.pty.spawned[0]);
    p.emit(osc(`01a2728f-5f29-71e3-89bc-c896a... | ${ID}`));
    await until(() => first.mgr.state().sessionId === ID);
    assert.equal(first.mgr.state().resumable, false, 'nothing said yet: nothing saved to pick up');
    assert.equal(first.mgr.state().title, null);

    p.emit(osc('01a2728f-5f29-71e3-89bc-c896a... | ⠋ | Build a door'));
    const busy = await until(() => first.bridge.events('state', 'codex').find(s => s.busy));
    assert.equal(busy.resumable, true);
    assert.equal(busy.title, 'Build a door');
    assert.equal(busy.sessionId, ID);
    const remembered = JSON.parse(fs.readFileSync(path.join(dataDir, 'codex-session.json'), 'utf8'));
    assert.deepEqual({ id: remembered.sessionId, saved: remembered.saved, hosted: remembered.hosted }, { id: ID, saved: true, hosted: [ID] });
    first.mgr.dispose();

    const again = codex({ dataDir });
    await again.mgr.init();
    assert.equal(again.mgr.state().resumable, true);
    again.bridge.op('start', { provider: 'codex', auto: true });
    const q = await until(() => again.pty.spawned[0]);
    assert.deepEqual(q.args, ['resume', '-p', CODEX_PROFILE, '-C', dataDir, ID]);
    q.exitCb({ exitCode: 0 });
    await until(() => again.bridge.events('state', 'codex').some(s => s.started && !s.running));
    again.bridge.op('start', { provider: 'codex', resume: true });
    assert.equal((await until(() => again.pty.spawned[1])).args.at(-1), ID, 'Continue last');
    again.mgr.dispose();
});

test('another thread picked inside Codex is looked up by the start of its id', async () => {
    const { bridge, mgr, pty, asked, dataDir } = codex({ threads: [{ id: ID, name: 'one' }, { id: OTHER, name: 'two' }] });
    await mgr.init();
    bridge.op('start', { provider: 'codex' });
    const p = await until(() => pty.spawned[0]);
    p.emit(osc(`01a2728f-5f29-71e3-89bc-c896a... | ${ID}`));
    await until(() => mgr.state().sessionId === ID);
    p.emit(osc('01a2731c-0e5b-7a40-8f61-5a9a2... | two'));
    await until(() => mgr.state().sessionId === OTHER);
    assert.equal(mgr.state().resumable, true);
    assert.equal(asked.length, 1);
    assert.equal(asked[0].cwd, dataDir);
    mgr.dispose();
});

test('a conversation that cannot be had is refused, and auto starts fresh then', async () => {
    const { bridge, mgr, pty } = codex();
    await mgr.init();
    bridge.op('start', { provider: 'codex', resume: true });
    await until(() => bridge.events('state', 'codex').some(s => s.problem?.code === 'resume-failed'));
    bridge.op('start', { provider: 'codex', resume: 'not-an-id' });
    await until(() => bridge.events('state', 'codex').some(s => /not a Codex conversation/.test(s.problem?.message ?? '')));
    assert.equal(pty.spawned.length, 0);
    bridge.op('start', { provider: 'codex', auto: true });
    assert.deepEqual((await until(() => pty.spawned[0])).args.slice(0, 2), ['-p', CODEX_PROFILE]);
    mgr.dispose();
});

test('the picker lists the folder\'s saved threads, the window\'s own marked', async () => {
    const threads = [
        { id: OTHER, name: null, preview: 'fix the  water\nshader', createdAt: 1797218000, updatedAt: 1797218247, source: 'vscode', gitInfo: { branch: 'development' } },
        { id: ID, name: 'Build a door', preview: 'build a door', createdAt: 1797210000, updatedAt: 1797211000, source: 'cli' },
    ];
    const { bridge, mgr, pty } = codex({ threads });
    await mgr.init();
    bridge.op('start', { provider: 'codex' });
    const p = await until(() => pty.spawned[0]);
    p.emit(osc(`x... | ${ID}`));
    await until(() => mgr.state().sessionId === ID);
    bridge.op('sessions', { provider: 'codex', reqId: 3 });
    const ev = await until(() => bridge.events('sessions', 'codex')[0]);
    assert.equal(ev.reqId, 3);
    assert.deepEqual(ev.sessions[0], {
        id: OTHER, title: 'fix the water shader', prompt: 'fix the water shader', modifiedAt: 1797218247000, createdAt: 1797218000000,
        entrypoint: 'codex-vscode', branch: 'development', hosted: false, livePid: null,
    });
    assert.equal(ev.sessions[1].title, 'Build a door');
    assert.equal(ev.sessions[1].hosted, true);
    assert.equal(ev.sessions[1].entrypoint, 'cli');
    assert.equal(threadConversation({ id: 'x' }, new Set()).title, 'Untitled');
    mgr.dispose();
});

test('the two agents share the link: each frame reaches its own, one without a provider is Claude Code\'s', async () => {
    const bridge = new FakeBridge();
    const dataDir = tmp();
    const claudePty = fakePty();
    const claude = new TerminalManager({
        bridge, dataDir, discoveryFile: path.join(dataDir, 'agent-bridge.json'), env: { PATH: '' }, cwd: dataDir,
        modules: { pty: claudePty.module, ...XTERM }, claudePath: process.execPath, claudeDir: path.join(dataDir, 'claude'), electron: false,
    });
    const other = codex({ dataDir, bridge });
    await claude.init();
    await other.mgr.init();
    bridge.op('start', {});
    await until(() => claudePty.spawned[0]);
    assert.equal(other.pty.spawned.length, 0);
    bridge.op('start', { provider: 'codex' });
    await until(() => other.pty.spawned[0]);
    assert.equal(claudePty.spawned.length, 1);
    bridge.op('input', { provider: 'codex', data: 'hi' });
    await until(() => other.pty.spawned[0].written.length);
    assert.deepEqual(claudePty.spawned[0].written, []);
    assert.ok(bridge.events('snapshot', 'claude').length === 1 && bridge.events('snapshot', 'codex').length === 1, 'each event says whose it is');
    claude.dispose();
    other.mgr.dispose();
});

test('two stops kill the process once: a second kill of a closing pty ends the host itself on Windows', async () => {
    const { bridge, mgr, pty } = codex();
    await mgr.init();
    bridge.op('start', { provider: 'codex' });
    const p = await until(() => pty.spawned[0]);
    // Turning the addon off: its own stop, then the agent link's.
    bridge.op('stop', { provider: 'codex' });
    bridge.op('stop', { provider: 'codex' });
    await until(() => bridge.events('state', 'codex').some(s => s.started && !s.running));
    assert.equal(p.kills, 1);
    // A new session is a new process, which a stop kills again.
    bridge.op('start', { provider: 'codex' });
    const q = await until(() => pty.spawned[1]);
    bridge.op('stop', { provider: 'codex' });
    await until(() => q.kills === 1);
    mgr.dispose();
});

test('without codex the state says so', async () => {
    const bridge = new FakeBridge();
    const dataDir = tmp();
    const mgr = new CodexTerminal({ bridge, dataDir, discoveryFile: path.join(dataDir, 'd.json'), env: { CLEO_CODEX_PATH: path.join(dataDir, 'nope') }, modules: { pty: fakePty().module, ...XTERM } });
    await mgr.init();
    assert.equal(mgr.state().available, false);
    assert.equal(mgr.state().problem?.code, 'no-codex');
    bridge.op('sessions', { provider: 'codex', reqId: 1 });
    assert.match((await until(() => bridge.events('sessions', 'codex')[0])).error, /not installed/);
});

test("Codex's app server is asked for the folder's threads over JSON lines", async () => {
    const dir = tmp();
    const server = path.join(dir, 'fake-app-server.mjs');
    // Answers initialize, then thread/list with what it was asked, the way Codex's app server does.
    fs.writeFileSync(server, `
        let buf = '';
        process.stdin.on('data', d => {
            buf += d;
            let nl;
            while ((nl = buf.indexOf('\\n')) >= 0) {
                const m = JSON.parse(buf.slice(0, nl)); buf = buf.slice(nl + 1);
                if (m.id === 1) process.stdout.write(JSON.stringify({ id: 1, result: { userAgent: 'x' } }) + '\\n');
                if (m.id === 2) process.stdout.write(JSON.stringify({ id: 2, result: { data: [{ id: 'a', params: m.params, argv: process.argv.slice(2) }], nextCursor: null } }) + '\\n');
            }
        });
    `);
    const spawnImpl = (file, args, opts) => spawn(process.execPath, [server, ...(Array.isArray(args) ? args : [])], { ...opts, windowsVerbatimArguments: false });
    const [t] = await listCodexThreads({ program: process.execPath, cwd: 'D:\\Work\\Game', spawnImpl });
    assert.deepEqual(t.argv, ['app-server']);
    assert.deepEqual(t.params.cwd, IS_WIN ? ['D:\\Work\\Game', 'd:\\Work\\Game'] : ['D:\\Work\\Game']);
    assert.equal(t.params.sortKey, 'updated_at');
    assert.deepEqual(t.params.sourceKinds, ['cli', 'vscode', 'appServer']);
    assert.deepEqual(cwdVariants('/home/me'), ['/home/me']);

    const silent = path.join(dir, 'silent.mjs');
    fs.writeFileSync(silent, 'process.stdin.resume();');
    await assert.rejects(listCodexThreads({ program: process.execPath, cwd: dir, timeoutMs: 300, spawnImpl: (f, a, o) => spawn(process.execPath, [silent], o) }), /did not answer/);
});

test('the markers of a parent Codex session are dropped, a plain shell keeps its Codex settings', () => {
    assert.deepEqual(withoutAgentSession({ CODEX_THREAD_ID: 't', CODEX_SANDBOX: 'x', CODEX_SANDBOX_NETWORK_DISABLED: '1', CODEX_HOME: '/h', PATH: '/bin' }), { CODEX_HOME: '/h', PATH: '/bin' });
    assert.deepEqual(withoutAgentSession({ CODEX_SANDBOX: 'x', PATH: '/bin' }), { CODEX_SANDBOX: 'x', PATH: '/bin' });
    assert.deepEqual(withoutAgentSession({ CLAUDECODE: '1', CLAUDE_PID: '3', PATH: '/bin' }), { PATH: '/bin' });
});
