#!/usr/bin/env node
// Looks at point clouds and Gaussian splats at full size: makes a synthetic survey and a synthetic capture, takes them
// through the import's own steps into a published application (tools/scanSmoke/pack.ts), opens it in Electron, and for
// each view saves a picture and reports the frame time, what streamed in, and how much of game.bin was read.
//
//   node tools/scanSmoke.mjs [points, millions = 8] [splats, thousands = 400] [outDir]     (run `npm run build:player` first)
//   SMOKE_BACKEND=webgl2|webgpu   the graphics API to run on (default: the engine's)
//   SMOKE_SPLAT_SORT=worker       sort the splats in the worker even where the GPU could (to compare the two)
//
// Exits 1 if a scan did not load, drew nothing, went over its point budget, or the whole of game.bin was read.
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { closeSync, existsSync, mkdirSync, openSync, readSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const [points = '8', splats = '400', outArg] = process.argv.slice(2);
const out = path.resolve(outArg ?? path.join(tmpdir(), 'cleo-scan-smoke'));
const backend = process.env.SMOKE_BACKEND ?? '';
const electron = (() => {
  try { return createRequire(path.join(root, 'applications/app-kit/desktop/package.json'))('electron'); }
  catch { return null; }
})();
if (!electron || !existsSync(electron)) { console.error(`No Electron (${electron ?? 'not installed'}): run npm install in applications/app-kit/desktop.`); process.exit(1); }

const viteNode = path.join(root, 'node_modules/.bin', process.platform === 'win32' ? 'vite-node.cmd' : 'vite-node');
const packed = spawnSync(viteNode, ['--config', 'applications/studio/vitest.config.ts', 'tools/scanSmoke/pack.ts', out, points, splats, backend],
  { cwd: root, stdio: ['ignore', 'pipe', 'inherit'], shell: process.platform === 'win32', maxBuffer: 1 << 26, env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=8192' } });
const made = /^MADE (.*)$/m.exec(String(packed.stdout));
if (packed.status !== 0 || !made) { console.error(String(packed.stdout)); process.exit(packed.status || 1); }
console.log(JSON.stringify(JSON.parse(made[1]), null, 1));

// A static server that reads only the range asked for, as a real host does.
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.ttf': 'font/ttf' };
const game = path.join(out, 'game');
const server = createServer((req, res) => {
  const file = path.join(game, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html');
  if (!file.startsWith(game) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404).end(); return; }
  const size = statSync(file).size, range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
  const headers = { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  if (!range) { res.writeHead(200, { ...headers, 'Content-Length': size }).end(readFileSync(file)); return; }
  const start = Number(range[1]), end = Math.min(size - 1, range[2] ? Number(range[2]) : size - 1);
  const bytes = Buffer.alloc(end - start + 1), fd = openSync(file, 'r');
  readSync(fd, bytes, 0, bytes.length, start);
  closeSync(fd);
  res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': bytes.length }).end(bytes);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));

// Site: centred on the origin, Y up, so the survey's corner (0, 0) is at (-150, ., 150). Room: 400 m up.
const VIEWS = [
  { name: 'site-far', position: [0, 170, 260], target: [0, 0, 0] },
  { name: 'site-near', position: [-100, 22, 130], target: [-85, 5, 75] },
  { name: 'site-close', position: [-95, 6, 100], target: [-93, 4, 88] },
  { name: 'site-no-edl', position: [-100, 22, 130], target: [-85, 5, 75], site: { edlStrength: 0 } },
  { name: 'site-height', position: [0, 170, 260], target: [0, 0, 0], site: { edlStrength: 0.4, colorMode: 'elevation' } },
  { name: 'site-class', position: [0, 170, 260], target: [0, 0, 0], site: { colorMode: 'classification', hiddenClasses: [5] } },
  { name: 'room-front', position: [0, 400.4, 4], target: [0, 400, 0] },
  { name: 'room-side', position: [3.6, 401, 1.6], target: [0, 400, 0] },
  { name: 'room-back', position: [-3.6, 401, -1.6], target: [0, 400, 0] },
  // Some way off: the coarser levels where they are small on screen, and the same with every leaf, to compare.
  { name: 'room-mid', position: [0, 403, 16], target: [0, 400, 0], room: { detail: 1 } },
  { name: 'room-mid-full', position: [0, 403, 16], target: [0, 400, 0], room: { detail: 8 } },
  // Up close at a low Detail: a coarse level large on screen, where its flaws would show.
  { name: 'room-front-coarse', position: [0, 400.4, 4], target: [0, 400, 0], room: { detail: 0.1 } },
  // Far enough that the capture is a few dozen pixels: its coarse levels, not its leaves.
  { name: 'room-far', position: [0, 420, 90], target: [0, 400, 0], room: { detail: 1 } },
];
const sort = process.env.SMOKE_SPLAT_SORT ?? '';
// SMOKE_VIEWS=a,b: only those views (for looking at one closely).
if (process.env.SMOKE_VIEWS) { const only = process.env.SMOKE_VIEWS.split(','); for (let i = VIEWS.length - 1; i >= 0; i--) if (!only.includes(VIEWS[i].name)) VIEWS.splice(i, 1); }
const shots = path.join(out, `shots-${backend || 'default'}${sort ? '-' + sort : ''}`);
mkdirSync(shots, { recursive: true });
const shell = path.join(out, 'shell');
mkdirSync(shell, { recursive: true });
writeFileSync(path.join(shell, 'package.json'), JSON.stringify({ name: 'cleo-scan-smoke', version: '0.0.0', main: 'main.js' }));
writeFileSync(path.join(shell, 'main.js'), `const { app, BrowserWindow } = require('electron'); const fs = require('fs'), path = require('path');
const VIEWS = ${JSON.stringify(VIEWS)}, SHOTS = ${JSON.stringify(shots)}; const report = { views: [], log: [] };
const done = () => { fs.writeFileSync(${JSON.stringify(path.join(out, 'report.json'))}, JSON.stringify(report)); app.exit(0); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
app.on('child-process-gone', (e, d) => { report.log.push('child gone: ' + JSON.stringify(d)); });
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1280, height: 720, useContentSize: true, webPreferences: { backgroundThrottling: false } });
  const run = code => win.webContents.executeJavaScript(code);
  // Each warning once; not the shell's own, nor WebGL's note on reading the exposure meter back.
  const seen = new Set();
  win.webContents.on('console-message', e => {
    const text = String(e.message).slice(0, 600);
    if ((e.level !== 'error' && e.level !== 'warning' && !/WebGL|GL_/.test(text)) || seen.has(text) || /Electron Security|powerPreference|READ-usage buffer/.test(text)) return;
    seen.add(text);
    if (report.log.length < 40) report.log.push(e.level + ': ' + text);
  });
  win.webContents.on('render-process-gone', (e, d) => { report.log.push('renderer gone: ' + JSON.stringify(d)); done(); });
  await win.loadURL('http://127.0.0.1:${server.address().port}/');
  await run('window.SCAN_SORT = ' + ${JSON.stringify(JSON.stringify(sort))} + '; void 0');
  const t0 = Date.now();
  while (Date.now() - t0 < 180000) {
    const s = JSON.parse(await run('JSON.stringify({ stats: window.SCAN_STATS ?? null, error: document.getElementById("cleo-error")?.textContent ?? null })'));
    if (s.error) { report.error = s.error; return done(); }
    if (s.stats) break;
    await sleep(500);
  }
  report.startS = (Date.now() - t0) / 1000;
  for (const view of VIEWS) {
    const at = Date.now();
    await run('window.SCAN_VIEW = ' + JSON.stringify(view) + '; void 0');
    // Until everything this view wants has streamed in (and a little longer, for the last uploads and the exposure).
    let settled = 0;
    while (Date.now() - at < 60000 && settled < 4) { await sleep(250); settled = (await run('window.SCAN_STATS.pending')) === 0 ? settled + 1 : 0; }
    const streamS = (Date.now() - at) / 1000;
    await sleep(1500);
    const frames = JSON.parse(await run('new Promise(res => { const t = []; let last = performance.now(); const f = now => { t.push(now - last); last = now; t.length < 90 ? requestAnimationFrame(f) : res(JSON.stringify(t.slice(1))); }; requestAnimationFrame(f); })'));
    frames.sort((a, b) => a - b);
    const stats = JSON.parse(await run('JSON.stringify({ ...window.SCAN_STATS, read: window.CLEO_GAME_SOURCE })'));
    const image = await win.webContents.capturePage();
    fs.writeFileSync(path.join(SHOTS, view.name + '.png'), image.toPNG());
    report.views.push({ name: view.name, streamS, frameMs: +frames[frames.length >> 1].toFixed(1), worstMs: +frames[frames.length - 1].toFixed(1), ...stats });
  }
  done();
});
setTimeout(() => { report.error = 'timed out'; done(); }, 600000);
`);
writeFileSync(path.join(out, 'report.json'), 'null');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(electron, [shell, `--user-data-dir=${path.join(out, 'profile')}`, '--disable-features=CalculateNativeWinOcclusion'], { env, stdio: 'ignore' });
await new Promise(r => child.on('exit', r));
server.close();

const report = JSON.parse(readFileSync(path.join(out, 'report.json'), 'utf8'));
if (!report || report.error || report.views.length < VIEWS.length) { console.error('FAIL', report?.error ?? (report ? `the application stopped after ${report.views.length} of ${VIEWS.length} views` : 'no report'), '\n' + (report?.log ?? []).join('\n')); process.exit(1); }
for (const v of report.views)
  console.log(`${v.name.padEnd(12)} ${String(v.frameMs).padStart(5)} ms (worst ${v.worstMs})  points ${v.drawn} in ${v.nodes} nodes, ${v.loaded} read, settled in ${v.streamS.toFixed(1)} s  splats ${v.splats} in ${v.splatNodes} nodes (${v.splatsLoaded} read, sorted by the ${v.sortedBy}; ${v.reads} reads, ${v.evictions} let go, held ${v.held} of ${v.capacity}, want ${v.want}, keep ${v.keep})  game.bin ${(v.read.bytesRead / 1e6).toFixed(0)} of ${(v.read.size / 1e6).toFixed(0)} MB`);
if (report.log.length) console.log('log:\n' + report.log.join('\n'));
const site = report.views.filter(v => v.name.startsWith('site')), last = report.views.at(-1);
const room = report.views.filter(v => v.name.startsWith('room')), roomNear = room.find(v => v.name === 'room-front'), roomFar = room.find(v => v.name === 'room-far');
const checks = [
  ['both scans loaded', last.status[0] === 'ready' && last.status[1] === 'ready', last.status],
  ['every view drew points, within the budget', site.every(v => v.drawn > 0 && v.drawn <= 2_000_000), site.map(v => v.drawn)],
  ['closer views drew finer nodes', new Set(site.map(v => v.nodes)).size > 1, site.map(v => v.nodes)],
  ['every capture view drew splats', room.every(v => v.splats > 0), room.map(v => v.splats)],
  ['the far view drew a coarser level', Number(splats) < 40 || roomFar.splats < roomNear.splats, [roomNear.splats, roomFar.splats]],
  ['only part of game.bin was read', Number(points) < 4 || last.read.bytesRead < last.read.size * 0.95, last.read],
];
let failed = 0;
for (const [name, ok, value] of checks) { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' ' + JSON.stringify(value)}`); }
console.log(`Pictures in ${shots}`);
process.exit(failed ? 1 : 0);
