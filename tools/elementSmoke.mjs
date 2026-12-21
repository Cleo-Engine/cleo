#!/usr/bin/env node
// Element Models at scale on a real GPU (docs/design/element-models-at-scale.md): publishes several synthetic
// buildings as Element Model nodes, each coloured by a Data Binding from a live source fed at a set rate
// (tools/elementSmoke/pack.ts), opens the application in Electron, and for each view (a shading model, ghosts, a heat
// map streaming or not) saves a picture and reports the frame time and the draw calls.
//
//   node tools/elementSmoke.mjs [buildings = 8] [elements = 50000] [outDir]     (run `npm run build:player` first)
//   SMOKE_BACKEND=webgl2|webgpu   the graphics API to run on (default: the engine's)
//   SMOKE_RATE=<records a second> how fast the live source is fed while a heat map shows (default 5000)
//   SMOKE_VIEWS=a,b               only those views
//   SMOKE_SEGMENTS=<n>            a synthetic box's faces cut into n x n quads: 4 (150 vertices a box, as an IFC
//                                 element has about) by default, 1 for the 24-vertex box measured before
//   SMOKE_MODEL=<files>           real models instead of synthetic buildings, side by side: .cleoelements, .model (a
//                                 project folder's asset, an example's) or .ifc files, or folders of them, comma-separated
//                                 (tools/elementSmoke/models.ts); the streamed view streams the first of them
//
// Besides the frames, it reports what the models take: their batches' GPU buffers (ElementModelNode.gpuBytes), the
// page's JavaScript heap and the renderer process's memory once they are shown, what a project folder saves for each
// real model and what the published application ships (data.bin).
//
// The last view streams a building from an element file (by range, progressively) through a Data Binding, and an IFC
// file through the IFC reader part, and reports how soon the first batch showed and how much was read.
//
// Exits 1 if the application failed, a view drew nothing, or the buildings never loaded.
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { closeSync, existsSync, mkdirSync, openSync, readSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const [buildings = '8', elements = '50000', outArg] = process.argv.slice(2);
const out = path.resolve(outArg ?? path.join(tmpdir(), 'cleo-element-smoke'));
const backend = process.env.SMOKE_BACKEND ?? '';
const rate = Number(process.env.SMOKE_RATE ?? 5000);
const electron = process.env.SMOKE_ELECTRON ?? (() => {
  try { return createRequire(path.join(root, 'applications/app-kit/desktop/package.json'))('electron'); }
  catch { return null; }
})();
if (!electron || !existsSync(electron)) { console.error(`No Electron (${electron ?? 'not installed'}): run npm install in applications/app-kit/desktop.`); process.exit(1); }

const viteNode = path.join(root, 'node_modules/.bin', process.platform === 'win32' ? 'vite-node.cmd' : 'vite-node');
const packed = spawnSync(viteNode, ['--config', 'applications/studio/vitest.config.ts', 'tools/elementSmoke/pack.ts', out, buildings, elements, backend],
  { cwd: root, stdio: ['ignore', 'pipe', 'inherit'], shell: process.platform === 'win32', maxBuffer: 1 << 26, env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=8192' } });
const made = /^MADE (.*)$/m.exec(String(packed.stdout));
if (packed.status !== 0 || !made) { console.error(String(packed.stdout)); process.exit(packed.status || 1); }
const madeInfo = JSON.parse(made[1]);
console.log(JSON.stringify(madeInfo));

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.ttf': 'font/ttf' };
const app = path.join(out, 'app');
const server = createServer((req, res) => {
  const file = path.join(app, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html');
  if (!file.startsWith(app) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404).end(); return; }
  // Ranges read as asked, as a real host does (the streamed element file is read a batch at a time).
  const size = statSync(file).size, range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
  const headers = { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  if (!range) { bytesServed += size; res.writeHead(200, { ...headers, 'Content-Length': size }).end(readFileSync(file)); return; }
  const start = Number(range[1]), end = Math.min(size - 1, range[2] ? Number(range[2]) : size - 1);
  const bytes = Buffer.alloc(end - start + 1), fd = openSync(file, 'r');
  readSync(fd, bytes, 0, bytes.length, start);
  closeSync(fd);
  if (file.includes('content')) { contentServed += bytes.length; contentRequests++; }
  res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': bytes.length }).end(bytes);
});
let bytesServed = 0, contentServed = 0, contentRequests = 0;
await new Promise(r => server.listen(0, '127.0.0.1', r));

// Synthetic buildings stand in a row along X, 140 m apart, each 120 m a side; real models' cameras frame their box.
const span = (Number(buildings) - 1) * 140;
const centre = b => [0, 1, 2].map(a => (b.min[a] + b.max[a]) / 2);
const size = b => Math.max(...[0, 1, 2].map(a => b.max[a] - b.min[a]), 1);
const real = !!process.env.SMOKE_MODEL;
// From the front and above, far enough for the box's width to fill most of the 60-degree view.
const framing = b => { const c = centre(b), s = size(b); return { position: [c[0], c[1] + s * 0.45, c[2] + s * 0.75], target: c }; };
const far = real ? framing(madeInfo.bounds) : { position: [0, 90 + span * 0.25, 160 + span * 0.6], target: [0, 20, 0] };
const near = real
  ? (b => { const c = centre(b), s = size(b); return { position: [c[0] - s * 0.1, c[1] + s * 0.12, b.max[2] + s * 0.15], target: [c[0] - s * 0.2, c[1], c[2]] }; })(madeInfo.firstBounds)
  : { position: [-span / 2 + 40, 30, 110], target: [-span / 2, 15, 0] };
const streamView = real ? framing(madeInfo.streamBounds) : { position: [0, 120, -180], target: [0, 20, -400] };
const VIEWS = [
  { name: 'shaded', ...far },
  { name: 'heat', ...far, heat: true },
  { name: 'heat-near', ...near, heat: true },
  { name: 'edges', ...far, heat: true, shading: 'edges' },
  { name: 'flat', ...far, heat: true, shading: 'flat' },
  { name: 'xray', ...far, heat: true, shading: 'xray' },
  { name: 'ghosts', ...far, heat: true, ghosts: true },
  // A building streamed from an element file by a Data Binding (progressive), 400 m behind the row, and an IFC file.
  { name: 'stream', ...streamView, stream: true },
];
if (process.env.SMOKE_VIEWS) { const only = process.env.SMOKE_VIEWS.split(','); for (let i = VIEWS.length - 1; i >= 0; i--) if (!only.includes(VIEWS[i].name)) VIEWS.splice(i, 1); }
const shots = path.join(out, `shots-${backend || 'default'}`);
mkdirSync(shots, { recursive: true });
const shell = path.join(out, 'shell');
mkdirSync(shell, { recursive: true });
writeFileSync(path.join(shell, 'package.json'), JSON.stringify({ name: 'cleo-element-smoke', version: '0.0.0', main: 'main.js' }));
writeFileSync(path.join(shell, 'main.js'), `const { app, BrowserWindow } = require('electron'); const fs = require('fs'), path = require('path');
const VIEWS = ${JSON.stringify(VIEWS)}, SHOTS = ${JSON.stringify(shots)}; const report = { views: [], log: [] };
const done = () => { fs.writeFileSync(${JSON.stringify(path.join(out, 'report.json'))}, JSON.stringify(report)); app.exit(0); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
app.on('child-process-gone', (e, d) => { report.log.push('child gone: ' + JSON.stringify(d)); });
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1280, height: 720, useContentSize: true, webPreferences: { backgroundThrottling: false } });
  const run = code => win.webContents.executeJavaScript(code);
  const seen = new Set();
  win.webContents.on('console-message', e => {
    const text = String(e.message).slice(0, 600);
    if ((e.level !== 'error' && e.level !== 'warning' && !/WebGL|GL_/.test(text)) || seen.has(text) || /Electron Security|powerPreference|READ-usage buffer/.test(text)) return;
    seen.add(text);
    if (report.log.length < 40) report.log.push(e.level + ': ' + text);
  });
  win.webContents.on('render-process-gone', (e, d) => { report.log.push('renderer gone: ' + JSON.stringify(d)); done(); });
  await win.loadURL('http://127.0.0.1:${server.address().port}/');
  await run('window.ELEMENT_RATE = ${rate}; void 0');
  const t0 = Date.now();
  while (Date.now() - t0 < 300000) {
    const s = JSON.parse(await run('JSON.stringify({ stats: window.ELEMENT_STATS ?? null, error: document.getElementById("cleo-error")?.textContent ?? null })'));
    fs.appendFileSync(${JSON.stringify(path.join(out, 'progress.txt'))}, ((Date.now() - t0) / 1000).toFixed(1) + ' ' + JSON.stringify(s) + '\\n');
    if (s.error) { report.error = s.error; return done(); }
    if (s.stats && s.stats.ready) break;
    await sleep(500);
  }
  report.startS = (Date.now() - t0) / 1000;
  // The renderer process's memory with the models shown (everything the page holds, the JavaScript heap's included).
  const pid = win.webContents.getOSProcessId();
  const metric = app.getAppMetrics().find(m => m.pid === pid);
  report.rendererMB = metric ? Math.round((metric.memory.privateBytes ?? metric.memory.workingSetSize) / 1024) : null;
  for (const view of VIEWS) {
    await run('window.ELEMENT_VIEW = ' + JSON.stringify(view) + '; void 0');
    if (view.stream) {
      const at = Date.now();
      while (Date.now() - at < 120000) {
        const st = JSON.parse(await run('JSON.stringify(window.ELEMENT_STREAM ?? null)'));
        if (st && (st.phase === 'ready' || st.phase === 'failed') && st.ifc && (st.ifc.phase === 'ready' || st.ifc.phase === 'failed')) break;
        await sleep(100);
      }
    }
    await sleep(2500);
    const frames = JSON.parse(await run('new Promise(res => { const t = []; let last = performance.now(); const f = now => { t.push(now - last); last = now; t.length < 120 ? requestAnimationFrame(f) : res(JSON.stringify(t.slice(1))); }; requestAnimationFrame(f); })'));
    frames.sort((a, b) => a - b);
    const stats = JSON.parse(await run('JSON.stringify({ ...window.ELEMENT_STATS, stream: window.ELEMENT_STREAM ?? null })'));
    const image = await win.webContents.capturePage();
    fs.writeFileSync(path.join(SHOTS, view.name + '.png'), image.toPNG());
    report.views.push({ name: view.name, frameMs: +frames[frames.length >> 1].toFixed(1), p95Ms: +frames[Math.floor(frames.length * 0.95)].toFixed(1), ...stats });
  }
  done();
});
setTimeout(() => { report.error = 'timed out'; done(); }, 900000);
`);
writeFileSync(path.join(out, 'report.json'), 'null');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(electron, [shell, `--user-data-dir=${path.join(out, 'profile')}`, '--disable-features=CalculateNativeWinOcclusion'], { env, stdio: 'ignore' });
await new Promise(r => child.on('exit', r));
server.close();

const report = JSON.parse(readFileSync(path.join(out, 'report.json'), 'utf8'));
if (!report || report.error || report.views.length < VIEWS.length) { console.error('FAIL', report?.error ?? (report ? `the application stopped after ${report.views.length} of ${VIEWS.length} views` : 'no report'), '\n' + (report?.log ?? []).join('\n')); process.exit(1); }
console.log(`started in ${report.startS.toFixed(1)} s; ${madeInfo.buildings} x ${madeInfo.elements} elements, ${madeInfo.batches} batches, ${(madeInfo.vertices / 1e6).toFixed(1)}M vertices, ${(madeInfo.triangles / 1e6).toFixed(1)}M triangles, ${madeInfo.programs} shader programs; feed ${rate} records/s while a heat map shows`);
if (real) for (const m of madeInfo.models) console.log(`  ${m.name}: ${m.elements} elements, ${m.fileMB} MB file, ${m.savedMB} MB as a project folder saves it`);
const shaded = report.views.find(v => v.name === 'shaded') ?? report.views[0];
console.log(`memory: ${shaded?.gpuMB} MB of GPU buffers (vertices, indices, element states), JavaScript heap ${shaded?.heapMB} MB, renderer process ${report.rendererMB} MB; published, the application ships ${madeInfo.shippedMB} MB`);
const streamed = report.views.find(v => v.name === 'stream')?.stream;
if (streamed) console.log(`stream: ${streamed.phase}${streamed.message ? ' (' + streamed.message + ')' : ''}, ${streamed.elements} elements in ${streamed.batches} batches, first batch after ${streamed.firstBatchMs?.toFixed(0)} ms, whole after ${streamed.readyMs?.toFixed(0)} ms; ${contentRequests} range reads, ${(contentServed / 1e6).toFixed(1)} MB of ${madeInfo.streamedMB} MB; IFC ${streamed.ifc?.phase}${streamed.ifc?.message ? ' (' + streamed.ifc.message + ')' : ''}, ${streamed.ifc?.elements} elements`);
for (const v of report.views)
  console.log(`${v.name.padEnd(10)} ${String(v.frameMs).padStart(6)} ms (p95 ${v.p95Ms})  ${v.draws} draws (${v.shadowDraws} shadow), ${v.culled} culled, render CPU ${(+v.cpuMs).toFixed(1)} ms, ~${v.coloured} sampled elements coloured${v.error ? ' ERROR ' + v.error : ''}`);
if (report.log.length) console.log('log:\n' + report.log.join('\n'));
writeFileSync(path.join(out, `summary-${backend || 'default'}.json`), JSON.stringify({ made: madeInfo, rate, ...report }, null, 1));
const failed = report.views.filter(v => !(v.draws > 0));
for (const v of failed) console.log(`FAIL ${v.name} drew nothing`);
if (streamed && streamed.phase !== 'ready') { failed.push(streamed); console.log('FAIL the streamed building did not load'); }
if (streamed && streamed.ifc?.phase !== 'ready') { failed.push(streamed); console.log('FAIL the IFC file did not load'); }
console.log(`Pictures in ${shots}`);
process.exit(failed.length ? 1 : 0);
