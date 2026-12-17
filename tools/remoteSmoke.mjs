#!/usr/bin/env node
// Content read from URLs in a published application: makes a small web application whose Point Cloud, Gaussian
// Splats and Model nodes read their content from another origin (tools/remoteSmoke/pack.ts), serves that content
// with CORS and Range at a throttled rate, opens the application in Electron, and reports per node whether it was
// ever drawn before its content was complete, whether those set to show while streaming did draw early, and whether
// each loaded in the end. Saves a picture early in the load and one at the end.
//
//   node tools/remoteSmoke.mjs [outDir]          (run `npm run build:player` first)
//   SMOKE_BACKEND=webgl2|webgpu   the graphics API to run on (default: the engine's)
//   SMOKE_RATE=<bytes a second>   how fast the content server sends (default 4 MB/s)
//   SMOKE_ELECTRON=<path>         the Electron to run (default: applications/app-kit/desktop's)
//
// Exits 1 if a node failed to load, a waiting node drew before its content was complete, or a node set to show while
// streaming never drew early.
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { closeSync, existsSync, mkdirSync, openSync, readSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const out = path.resolve(process.argv[2] ?? path.join(tmpdir(), 'cleo-remote-smoke'));
const backend = process.env.SMOKE_BACKEND ?? '';
const rate = Number(process.env.SMOKE_RATE) || 4e6;
const electron = process.env.SMOKE_ELECTRON ?? (() => {
  try { return createRequire(path.join(root, 'applications/app-kit/desktop/package.json'))('electron'); }
  catch { return null; }
})();
if (!electron || !existsSync(electron)) { console.error(`No Electron (${electron ?? 'not installed'}): run npm install in applications/app-kit/desktop, or set SMOKE_ELECTRON.`); process.exit(1); }

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.ttf': 'font/ttf' };
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** A static server for `dir`: Range read as asked; `cors` lets another origin read it, at `bps` bytes a second. */
function serve(dir, { cors = false, bps = 0 } = {}) {
  const server = createServer(async (req, res) => {
    const headers = cors ? { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Range', 'Access-Control-Expose-Headers': 'Content-Range, Content-Length, ETag' } : {};
    if (req.method === 'OPTIONS') { res.writeHead(204, headers).end(); return; }
    const file = path.join(dir, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html');
    if (!file.startsWith(dir) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404, headers).end(); return; }
    const size = statSync(file).size, range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
    Object.assign(headers, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', ETag: `"${size}"` });
    const start = range ? Number(range[1]) : 0, end = range ? Math.min(size - 1, range[2] ? Number(range[2]) : size - 1) : size - 1;
    res.writeHead(range ? 206 : 200, { ...headers, 'Content-Length': end - start + 1, ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}) });
    const fd = openSync(file, 'r');
    try {
      for (let o = start; o <= end; o += 65536) {
        const bytes = Buffer.alloc(Math.min(65536, end - o + 1));
        readSync(fd, bytes, 0, bytes.length, o);
        if (!res.write(bytes)) await new Promise(r => res.once('drain', r));
        if (bps > 0) await sleep(bytes.length / bps * 1000);
        if (res.destroyed) break;
      }
    } finally { closeSync(fd); res.end(); }
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r(server)));
}

mkdirSync(out, { recursive: true });
const contentServer = await serve(path.join(out, 'content'), { cors: true, bps: rate });
// Another origin than the application's: the content is read across origins, as from a real server.
const contentUrl = `http://localhost:${contentServer.address().port}`;
const viteNode = path.join(root, 'node_modules/.bin/vite-node' + (process.platform === 'win32' ? '.cmd' : ''));
mkdirSync(path.join(out, 'content'), { recursive: true });
const packed = spawnSync(viteNode, ['--config', 'applications/studio/vitest.config.ts', 'tools/remoteSmoke/pack.ts', out, contentUrl, backend],
  { cwd: root, stdio: ['ignore', 'pipe', 'inherit'], shell: process.platform === 'win32', maxBuffer: 1 << 26, env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=8192' } });
const made = /^MADE (.*)$/m.exec(String(packed.stdout));
if (packed.status !== 0 || !made) { console.error(String(packed.stdout)); process.exit(packed.status || 1); }
console.log(JSON.stringify(JSON.parse(made[1])));
const gameServer = await serve(path.join(out, 'game'));

const shots = path.join(out, `shots-${backend || 'default'}`);
mkdirSync(shots, { recursive: true });
const shell = path.join(out, 'shell');
mkdirSync(shell, { recursive: true });
writeFileSync(path.join(shell, 'package.json'), JSON.stringify({ name: 'cleo-remote-smoke', version: '0.0.0', main: 'main.js' }));
writeFileSync(path.join(shell, 'main.js'), `const { app, BrowserWindow } = require('electron'); const fs = require('fs'), path = require('path');
const SHOTS = ${JSON.stringify(shots)}; const report = { log: [] };
const done = () => { fs.writeFileSync(${JSON.stringify(path.join(out, 'report.json'))}, JSON.stringify(report)); app.exit(0); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1280, height: 720, useContentSize: true, webPreferences: { backgroundThrottling: false } });
  const run = code => win.webContents.executeJavaScript(code);
  const seen = new Set();
  win.webContents.on('console-message', e => {
    const text = String(e.message).slice(0, 600);
    if ((e.level !== 'error' && e.level !== 'warning') || seen.has(text) || /Electron Security|powerPreference|READ-usage buffer/.test(text)) return;
    seen.add(text);
    if (report.log.length < 40) report.log.push(e.level + ': ' + text);
  });
  win.webContents.on('render-process-gone', (e, d) => { report.log.push('renderer gone: ' + JSON.stringify(d)); done(); });
  await win.loadURL('http://127.0.0.1:${gameServer.address().port}/');
  const t0 = Date.now();
  let early = false;
  while (Date.now() - t0 < 240000) {
    const s = JSON.parse(await run('JSON.stringify({ stats: window.REMOTE_STATS ?? null, error: document.getElementById("cleo-error")?.textContent ?? null })'));
    if (s.error) { report.error = s.error; return done(); }
    if (s.stats && !early && Date.now() - t0 > 4000) { early = true; fs.writeFileSync(path.join(SHOTS, 'early.png'), (await win.webContents.capturePage()).toPNG()); }
    const nodes = s.stats ? Object.values(s.stats) : [];
    if (nodes.length === 6 && nodes.every(n => n.revealed || n.phase === 'failed')) break;
    await sleep(250);
  }
  report.loadS = (Date.now() - t0) / 1000;
  await sleep(1500);
  fs.writeFileSync(path.join(SHOTS, 'end.png'), (await win.webContents.capturePage()).toPNG());
  await run('window.REMOTE_VIEW = { position: [0, 300, 200], target: [0, -40, -400] }; void 0');
  await sleep(4000);
  fs.writeFileSync(path.join(SHOTS, 'clouds.png'), (await win.webContents.capturePage()).toPNG());
  report.stats = JSON.parse(await run('JSON.stringify(window.REMOTE_STATS)'));
  done();
});
setTimeout(() => { report.error = 'timed out'; done(); }, 400000);
`);
writeFileSync(path.join(out, 'report.json'), 'null');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(electron, [shell, `--user-data-dir=${path.join(out, 'profile')}`, '--disable-features=CalculateNativeWinOcclusion'], { env, stdio: 'ignore' });
await new Promise(r => child.on('exit', r));
contentServer.close();
gameServer.close();

const report = JSON.parse(readFileSync(path.join(out, 'report.json'), 'utf8'));
if (!report || report.error || !report.stats) { console.error('FAIL', report?.error ?? 'no report', '\n' + (report?.log ?? []).join('\n')); process.exit(1); }
console.log(`loaded in ${report.loadS.toFixed(1)} s`);
for (const [id, s] of Object.entries(report.stats))
  console.log(`${id.padEnd(11)} ${s.show ? 'shows while streaming' : 'waits               '}  ${s.revealed ? 'loaded' : 'NOT loaded'} (${s.phase ?? '-'})  drew early: ${s.partialDraw}${s.parts !== undefined ? `  parts ${s.parts}` : ''}${s.message ? '  ' + s.message : ''}`);
if (report.log.length) console.log('log:\n' + report.log.join('\n'));
const stats = Object.values(report.stats);
const checks = [
  ['every node loaded', stats.every(s => s.revealed), stats.map(s => s.revealed)],
  ['no waiting node drew before its content was complete', stats.every(s => s.show || !s.earlyDraw), stats.map(s => s.earlyDraw)],
  ['the raw splats showed a preview before they were built', report.stats.splatsRaw?.partialDraw === true, report.stats.splatsRaw],
  ['each model read both of its parts', report.stats.modelWait?.parts === 2 && report.stats.modelShow?.parts === 2, [report.stats.modelWait?.parts, report.stats.modelShow?.parts]],
];
let failed = 0;
for (const [name, ok, value] of checks) { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' ' + JSON.stringify(value)}`); }
console.log(`Pictures in ${shots}`);
process.exit(failed ? 1 : 0);
