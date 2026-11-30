// The Cleo Companion's own logic, without Electron: the remembered answers and their questions, the tray, what it
// registers with the system, and how it keeps the agent host running. tools/e2e.mjs runs the real app.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { Approvals, questionFor } = require('../approvals');
const { menuTemplate, statusLine, tooltip } = require('../trayMenu');
const { desktopEntry, launchKind } = require('../osIntegration');
const { HostProcess, EXIT_HOST_RUNNING, EXIT_PORT_IN_USE } = require('../hostProcess');
const paths = require('../paths');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cleo-companion-'));
const WEB = 'https://editor.cleo.example';
const client = { app: 'cleo-studio', version: '1.2.4', project: { name: 'Valley' } };

test('the question names the site and the project, and offers Claude Code as its own checkbox', () => {
  const q = questionFor({ origin: WEB, client, want: ['terminal'], ask: 'connect' });
  assert.match(q.message, /editor\.cleo\.example/);
  assert.match(q.detail, /"Valley"/);
  assert.match(q.checkboxLabel, /Claude Code/);
  assert.equal(q.checkboxChecked, true);
  assert.equal(questionFor({ origin: WEB, client, want: [], ask: 'connect' }).checkboxChecked, false);
  const t = questionFor({ origin: WEB, client, want: ['terminal'], ask: 'terminal' });
  assert.match(t.message, /run Claude Code/);
  assert.equal(t.checkboxLabel, null);
});

test('an allowed editor is remembered with what was checked; a known one is not asked again', async () => {
  const file = path.join(tmp(), 'approvals.json');
  let asked = 0;
  const a = new Approvals({ file, showMessageBox: async () => { asked++; return { response: 0, checkboxChecked: false }; } });
  assert.deepEqual(await a.decide({ origin: WEB, client, want: ['terminal'], ask: 'connect' }), { allow: true, terminal: false });
  assert.deepEqual(await a.decide({ origin: WEB, client, want: ['terminal'], ask: 'connect' }), { allow: true, terminal: false });
  assert.equal(asked, 1);
  // Asking for the terminal later puts the question again, and a yes adds it.
  assert.deepEqual(await a.decide({ origin: WEB, client, want: ['terminal'], ask: 'terminal' }), { allow: true, terminal: true });
  assert.equal(asked, 2);
  const again = new Approvals({ file });
  assert.deepEqual(again.list().map(g => [g.origin, g.terminal]), [[WEB, true]]);
  again.remove(WEB);
  assert.deepEqual(new Approvals({ file }).list(), []);
});

test('a no is not remembered, two tabs share one question, and a closed question answers nothing', async () => {
  const file = path.join(tmp(), 'approvals.json');
  let asked = 0;
  /** @type {(v: any) => void} */
  let answer = () => {};
  const a = new Approvals({ file, showMessageBox: (opts) => { asked++; return new Promise(r => { answer = r; opts.signal?.addEventListener('abort', () => r({ response: 1, checkboxChecked: false })); }); } });
  const one = a.decide({ origin: WEB, client, want: [], ask: 'connect' });
  const two = a.decide({ origin: WEB, client, want: [], ask: 'connect' });
  answer({ response: 1, checkboxChecked: false });
  assert.deepEqual(await one, { allow: false, terminal: false });
  assert.deepEqual(await two, { allow: false, terminal: false });
  assert.equal(asked, 1);
  assert.equal(fs.existsSync(file), false, 'nothing saved for a no');
  const controller = new AbortController();
  const three = a.decide({ origin: WEB, client, want: [], ask: 'connect' }, controller.signal);
  controller.abort();
  assert.deepEqual(await three, { allow: null, terminal: false });
});

test('a test run answers by itself', async () => {
  const a = new Approvals({ file: path.join(tmp(), 'a.json'), testAnswer: 'allow,terminal' });
  assert.deepEqual(await a.decide({ origin: WEB, client, want: [], ask: 'connect' }), { allow: true, terminal: true });
  const d = new Approvals({ file: path.join(tmp(), 'd.json'), testAnswer: 'deny' });
  assert.deepEqual(await d.decide({ origin: WEB, client, want: [], ask: 'connect' }), { allow: false, terminal: false });
});

test('the tray says how the host is, who is linked, and lists the allowed Studios with their switches', () => {
  /** @type {string[]} */
  const did = [];
  const actions = new Proxy({}, { get: (_t, name) => (...args) => did.push(`${String(name)}:${args.join(',')}`) });
  const status = { editor: { origin: WEB, project: 'Valley', via: 'approval', terminal: true }, peers: 1, terminal: { available: true, running: true, busy: true, title: 'Fix water' } };
  const items = menuTemplate({ version: '1.2.4', host: 'ready', port: 47616, status, allowed: [{ origin: WEB, terminal: true }], atLogin: true, update: null }, /** @type {any} */ (actions));
  const labels = items.map(i => i.label).filter(Boolean);
  assert.ok(labels.includes('Ready on port 47616'));
  assert.ok(labels.includes('Editor: editor.cleo.example, "Valley"'));
  assert.ok(labels.includes('Claude Code: working (Fix water)'));
  assert.ok(labels.includes('1 agent connected'));
  const allowed = items.find(i => i.label === 'Allowed Studios');
  const sub = allowed.submenu[0].submenu;
  sub.find(i => i.label === 'Can run Claude Code').click();
  sub.find(i => i.label === 'Remove').click();
  items.find(i => i.label === 'Start at login').click();
  assert.deepEqual(did, [`setTerminal:${WEB},false`, `remove:${WEB}`, 'setAtLogin:false']);
  // From the repository it cannot change the login item; a downloaded update offers the restart.
  const dev = menuTemplate({ version: '1', host: 'port-busy', port: 47616, status: null, allowed: [], atLogin: null, update: '1.2.5' }, /** @type {any} */ (actions));
  assert.equal(dev.some(i => i.label === 'Start at login'), false);
  assert.ok(dev.some(i => i.label === 'Restart to update to 1.2.5'));
  assert.equal(statusLine({ host: 'port-busy', port: 47616 }), 'Port 47616 is taken by another program');
  assert.match(tooltip({ host: 'ready', port: 47616, status }), /Ready on port 47616 · editor\.cleo\.example/);
});

test('the Linux link entry starts the AppImage with the link; launches tell a link from a login start', () => {
  const link = desktopEntry({ exe: '/home/u/Apps/Cleo Companion.AppImage', handlesLink: true });
  assert.match(link, /^Exec="\/home\/u\/Apps\/Cleo Companion\.AppImage" %u$/m);
  assert.match(link, /^MimeType=x-scheme-handler\/cleo-companion;$/m);
  assert.match(desktopEntry({ exe: '/a/b', args: '--background' }), /^Exec="\/a\/b" --background$/m);
  assert.equal(launchKind(['exe', 'cleo-companion://start']), 'link');
  assert.equal(launchKind(['exe', '--background']), 'background');
  assert.equal(launchKind(['exe']), 'user');
});

test('the askable origins come from the build and the environment', () => {
  const res = tmp();
  fs.writeFileSync(path.join(res, 'config.json'), JSON.stringify({ askableOrigins: [WEB] }));
  assert.deepEqual(paths.askableOrigins({ packaged: true, resourcesPath: res, env: { CLEO_MCP_ASKABLE_ORIGINS: 'http://127.0.0.1:4199, ' } }), [WEB, 'http://127.0.0.1:4199']);
  assert.deepEqual(paths.askableOrigins({ packaged: true, resourcesPath: tmp(), env: {} }), []);
  assert.equal(paths.files({ CLEO_COMPANION_DIR: '/x' }).discovery, path.join('/x', 'agent-bridge.json'));
});

/** A utility process that does what it is told. */
function fakeFork() {
  /** @type {any[]} */
  const children = [];
  const fork = () => {
    const c = /** @type {any} */ (new EventEmitter());
    c.pid = 1000 + children.length;
    c.sent = [];
    c.postMessage = (/** @type {any} */ m) => c.sent.push(m);
    c.kill = () => c.emit('exit', 1);
    children.push(c);
    return c;
  };
  return { fork, children };
}

test('the host is restarted when it crashes, waits when the port is taken, and takes over from a leftover of ours', () => {
  const { fork, children } = fakeFork();
  /** @type {[() => void, number][]} */
  const timers = [];
  /** @type {number[]} */
  const killed = [];
  const h = new HostProcess({ fork, entry: '/mcp/src/host.mjs', env: {}, discoveryFile: path.join(tmp(), 'none.json'), log: () => {}, setTimer: /** @type {any} */ ((fn, ms) => { timers.push([fn, ms]); return timers.length; }), killPid: pid => killed.push(pid) });
  h.start();
  children[0].emit('message', { type: 'ready', port: 47616, version: '0.7.0' });
  assert.equal(h.state, 'ready');
  assert.equal(h.port, 47616);

  children[0].emit('exit', 1);
  assert.equal(h.state, 'restarting');
  assert.equal(timers.at(-1)[1], 1000);
  timers.at(-1)[0]();
  assert.equal(children.length, 2);

  children[1].emit('message', { type: 'fatal', code: 'port-in-use', message: 'Port 47616 is taken by another program.' });
  children[1].emit('exit', EXIT_PORT_IN_USE);
  assert.equal(h.state, 'port-busy');
  assert.equal(timers.at(-1)[1], 60_000);
  timers.at(-1)[0]();

  children[2].emit('message', { type: 'fatal', code: 'host-running', pid: 4242, message: 'Another agent host (process 4242) is running.' });
  children[2].emit('exit', EXIT_HOST_RUNNING);
  assert.deepEqual(killed, [4242]);
  assert.equal(h.state, 'restarting');
});

test('stopping asks the host to shut down and does not restart it', async () => {
  const { fork, children } = fakeFork();
  const h = new HostProcess({ fork, entry: '/mcp/src/host.mjs', env: {}, discoveryFile: '/none', log: () => {} });
  h.start();
  const stopped = h.stop();
  assert.deepEqual(children[0].sent, [{ type: 'shutdown' }]);
  children[0].emit('exit', 0);
  await stopped;
  assert.equal(h.state, 'stopped');
  assert.equal(children.length, 1);
});
