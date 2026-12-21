#!/usr/bin/env node
// Smoke test for EMBEDDING a published application (Options ▸ Project ▸ Publishing ▸ Embedding; Studio's src/player/embed/):
// writes a tiny web application published with embedding on and a page that embeds it (tools/embedSmoke/pack.ts), serves the
// two from two origins, opens the page in Electron and reads what the page could do with the game through
// cleo-embed.js: the handshake, finding, reading and writing nodes, the camera, picking, events both ways, a
// capture, a refusal and hiding a node.
//
//   node tools/embedSmoke.mjs [outDir]          (run `npm run build:player` first)
//
// Exits 1 if any check failed.
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const out = path.resolve(process.argv[2] ?? path.join(tmpdir(), 'cleo-embed-smoke'));
const electron = (() => {
  try { return createRequire(path.join(root, 'applications/app-kit/desktop/package.json'))('electron'); }
  catch { return null; }
})();
if (!electron || !existsSync(electron)) { console.error(`No Electron (${electron ?? 'not installed'}): run npm install in applications/app-kit/desktop.`); process.exit(1); }

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.ttf': 'font/ttf', '.bin': 'application/octet-stream' };

/** A static server for `dir` on a free loopback port. Honours Range, as the player reads data.bin a part at a time. */
function serve(dir, host = '127.0.0.1') {
  const server = createServer((req, res) => {
    const file = path.join(dir, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html');
    if (!file.startsWith(dir) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404).end(); return; }
    const bytes = readFileSync(file);
    const type = TYPES[path.extname(file)] ?? 'application/octet-stream';
    const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
    const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
    if (range) {
      const start = Number(range[1]), end = range[2] ? Number(range[2]) : bytes.length - 1;
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${bytes.length}`, 'Content-Length': end - start + 1 });
      res.end(bytes.subarray(start, end + 1));
      return;
    }
    res.writeHead(200, { ...headers, 'Content-Length': bytes.length }).end(bytes);
  });
  return new Promise(resolve => server.listen(0, host, () => resolve({ server, port: server.address().port })));
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function evaluate(port, origin, expression, type = 'page') {
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = targets.find(t => t.type === type && t.url.startsWith(origin));
  if (!page) return undefined;
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  const reply = new Promise(res => { ws.onmessage = e => res(JSON.parse(String(e.data))); });
  ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
  const msg = await reply;
  ws.close();
  return msg?.result?.result?.value;
}

// 1. Two origins on two sites (127.0.0.1 and localhost), as a dashboard and the game it embeds would be: the game's
// frame then runs in a process of its own, as it does for a real page, and shows up as a DevTools target.
mkdirSync(out, { recursive: true });
const gameServer = await serve(path.join(out, 'app'));
const pageServer = await serve(path.join(out, 'page'), 'localhost');
const dataUrl = `http://127.0.0.1:${gameServer.port}/`;
const pageOrigin = `http://localhost:${pageServer.port}`;

// 2. Write them (TypeScript, through vite-node with Studio's aliases).
const viteNode = path.join(root, 'node_modules/.bin', process.platform === 'win32' ? 'vite-node.cmd' : 'vite-node');
// SMOKE_BACKEND=webgpu|webgl2: the graphics API the game is published to run on (default: the engine's).
const backend = process.env.SMOKE_BACKEND ?? '';
const packed = spawnSync(viteNode, ['--config', 'applications/studio/vitest.config.ts', 'tools/embedSmoke/pack.ts', out, dataUrl, pageOrigin, backend],
  { cwd: root, stdio: ['ignore', 'pipe', 'inherit'], shell: process.platform === 'win32' });
if (packed.status !== 0) { console.error(String(packed.stdout)); process.exit(packed.status ?? 1); }

// 3. Open the page in Electron and wait for its report.
const shell = path.join(out, 'shell');
mkdirSync(shell, { recursive: true });
writeFileSync(path.join(shell, 'package.json'), JSON.stringify({ name: 'cleo-embed-smoke', version: '0.0.0', main: 'main.js' }));
// The page's and the game's warnings and errors, each once, into console.log: printed when a check fails.
const consoleLog = path.join(out, 'console.log');
writeFileSync(consoleLog, '');
writeFileSync(path.join(shell, 'main.js'), `const { app, BrowserWindow } = require('electron');
const { appendFileSync } = require('fs');
app.whenReady().then(() => {
  const win = new BrowserWindow({ width: 700, height: 420, webPreferences: { backgroundThrottling: false } });
  const seen = new Set();
  win.webContents.on('console-message', e => {
    const text = String(e.message).slice(0, 600);
    if ((e.level !== 'error' && e.level !== 'warning' && !/WebGL|GL_/.test(text)) || seen.has(text) || seen.size > 60) return;
    seen.add(text);
    appendFileSync(${JSON.stringify(consoleLog)}, e.level + ': ' + text + '\\n');
  });
  win.loadURL(${JSON.stringify(pageOrigin + '/index.html')});
});
app.on('window-all-closed', () => app.quit());
`);
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const debugPort = 9480;
const child = spawn(electron, [shell, `--remote-debugging-port=${debugPort}`, `--user-data-dir=${path.join(out, 'profile')}`,
  '--disable-features=CalculateNativeWinOcclusion'], { env, stdio: 'ignore' });

let report = null;
let appState = null;
try {
  const deadline = Date.now() + 240_000;
  while (Date.now() < deadline && !report) {
    await sleep(500);
    try {
      const value = await evaluate(debugPort, pageOrigin, 'JSON.stringify(window.EMBED_RESULT ?? null)');
      if (value && value !== 'null') report = JSON.parse(value);
    } catch { /* DevTools not up yet */ }
  }
  // The game's side, when the page did not get far: did it boot, and did it fail?
  if (!report || report.error) {
    try {
      appState = await evaluate(debugPort, dataUrl, `JSON.stringify({ firstFrame: window.CLEO_FIRST_FRAME_MS ?? null, error: document.getElementById('cleo-error')?.textContent ?? null, loading: document.querySelector('#cleo-loading .cleo-screen-stage')?.textContent ?? null, framed: window.parent !== window })`, 'iframe');
    } catch (e) { appState = 'unreadable: ' + e.message; }
    if (appState === undefined) {
      try { appState = { targets: (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).map(t => `${t.type} ${t.url}`) }; }
      catch (e) { appState = 'no targets: ' + e.message; }
    }
  }
} finally {
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else child.kill('SIGKILL');
  gameServer.server.close();
  pageServer.server.close();
}

if (!report) { console.error('FAIL the page never reported (timed out)', appState); process.exit(1); }
if (report.error) { console.error(`FAIL ${report.error}`); console.error(JSON.stringify(report.steps, null, 2)); console.error('game:', JSON.stringify(appState, null, 2)); process.exit(1); }

// 4. Check each step.
const s = report.steps;
const checks = [
  ['handshake', s.ready?.scene === 'Main' && s.ready?.scenes?.join() === 'Main,Site' && s.ready?.contract >= 97, s.ready],
  ['find by group', s.find?.length === 1 && s.find[0].path === 'Box', s.find],
  ['set then get', JSON.stringify(s.get?.position) === '[0,0.5,0]' && s.get?.name === 'Box', s.get],
  ['camera', s.camera?.node?.name === 'Camera' && s.camera.position?.join() === '0,1.5,5', s.camera],
  ['pick hits the box', s.pick?.node?.name === 'Box' && s.pick.distance > 3 && s.pick.distance < 5, s.pick],
  ['pick misses the corner', s.pickMiss === null, s.pickMiss],
  ['events both ways', s.pong?.got?.n === 7 && s.pong.from === 'relay', s.pong],
  ['capture', s.capture?.width > 0 && s.capture.bytes > 100, s.capture],
  ['refusal', /No node 'Nowhere'/.test(s.refusal ?? ''), s.refusal],
  ['hidden node not picked', s.hidden === null, s.hidden],
  ['live data moves the box', JSON.stringify(s.data?.position) === '[0,2,0]', s.data],
  ['element model parts', s.elements?.length === 2 && s.elements[1].globalId === 'B', s.elements],
  ['pick names the element', s.elementPick?.node === 'Plant' && s.elementPick.element?.type === 'IfcPump', s.elementPick],
  // Grey before; green over red and blue after (lit and tone-mapped, so not pure green).
  ['an element\'s colour is drawn', !!s.elementColor && Math.abs(s.elementColor.before[0] - s.elementColor.before[1]) < 8
    && s.elementColor.after[1] > s.elementColor.after[0] + 30 && s.elementColor.after[1] > s.elementColor.after[2] + 30, s.elementColor],
  ['a hidden element is not picked', s.elementHidden !== 'B', s.elementHidden],
  // The cloud's points are blue (20, 60, 255) and unlit, and the capture's splats the same: both must come out the
  // same colour, whatever the exposure and the tone mapping make of it.
  ['a point cloud is picked', s.scanPick?.node === 'Scan' && s.scanPick.scanPoint?.classification === 6, s.scanPick],
  ['its points are drawn', !!s.scanColour && s.scanColour[2] > s.scanColour[0] + 60 && s.scanColour[2] > s.scanColour[1] + 40, s.scanColour],
  ['splats are drawn alike', !!s.splatColour && !!s.scanColour && [0, 1, 2].every(i => Math.abs(s.splatColour[i] - s.scanColour[i]) <= 12), [s.scanColour, s.splatColour]],
  ['a splat is picked', s.splatPick?.node?.name === 'Capture', s.splatPick],
];
let failed = 0;
for (const [name, ok, value] of checks) {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name.padEnd(24)} ${ok ? '' : JSON.stringify(value)}`);
}
if (failed) {
  const log = readFileSync(consoleLog, 'utf8').trim();
  if (log) console.log('log:\n' + log);
}
process.exit(failed ? 1 : 0);
