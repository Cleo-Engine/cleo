#!/usr/bin/env node
// Looks at a Volume Scan in a published application: makes a synthetic CT phantom with its organs as masks, takes it
// through the volume import's own steps (tools/volumeScanSmoke/pack.ts), opens it in Electron, and for each view (each
// way of drawing it) saves a picture and reports the frame time, how much of the picture it covers, the colour at its
// centre, and what a pick at the centre finds.
//
//   node tools/volumeScanSmoke.mjs [voxels a side = 160] [outDir]     (run `npm run build:player` first)
//   SMOKE_BACKEND=webgl2|webgpu   the graphics API to run on (default: the engine's)
//
// Exits 1 if the scan did not load, a view drew nothing, or the checks below fail.
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { closeSync, existsSync, mkdirSync, openSync, readSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const [size = '160', outArg] = process.argv.slice(2);
const out = path.resolve(outArg ?? path.join(tmpdir(), 'cleo-volume-smoke'));
const backend = process.env.SMOKE_BACKEND ?? '';
const electron = (() => {
  try { return createRequire(path.join(root, 'applications/app-kit/desktop/package.json'))('electron'); }
  catch { return null; }
})();
if (!electron || !existsSync(electron)) { console.error(`No Electron (${electron ?? 'not installed'}): run npm install in applications/app-kit/desktop.`); process.exit(1); }

const viteNode = path.join(root, 'node_modules/.bin', process.platform === 'win32' ? 'vite-node.cmd' : 'vite-node');
const packed = spawnSync(viteNode, ['--config', 'applications/studio/vitest.config.ts', 'tools/volumeScanSmoke/pack.ts', out, size, backend],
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
  const length = statSync(file).size, range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
  const headers = { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  if (!range) { res.writeHead(200, { ...headers, 'Content-Length': length }).end(readFileSync(file)); return; }
  const start = Number(range[1]), end = Math.min(length - 1, range[2] ? Number(range[2]) : length - 1);
  const bytes = Buffer.alloc(end - start + 1), fd = openSync(file, 'r');
  readSync(fd, bytes, 0, bytes.length, start);
  closeSync(fd);
  res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${length}`, 'Content-Length': bytes.length }).end(bytes);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));

// The phantom is 0.3 m a side at the origin, its face toward +Z.
const FRONT = { position: [0, 0, 0.75], target: [0, 0, 0] };
const VIEWS = [
  { name: 'tissue-exact', ...FRONT, preset: 'ctSoftTissue' },
  { name: 'tissue-scene', ...FRONT, preset: 'ctSoftTissue', volume: { colours: 'scene' } },
  { name: 'bone-exact', position: [0.45, 0.25, 0.55], target: [0, 0, 0], preset: 'ctBone' },
  { name: 'lungs', ...FRONT, preset: 'ctLungs' },
  { name: 'brightest', ...FRONT, preset: 'brightest' },
  { name: 'surface', position: [0.45, 0.25, 0.55], target: [0, 0, 0], preset: 'ctBoneSurface' },
  { name: 'surface-scene', position: [0.45, 0.25, 0.55], target: [0, 0, 0], preset: 'ctBoneSurface', volume: { colours: 'scene' } },
  { name: 'organs', ...FRONT, preset: 'ctSoftTissue', volume: { labelOpacity: 1, unlabelledShown: false, labelLooks: { 1: { shown: false } } } },
  { name: 'slices', position: [0.5, 0.35, 0.5], target: [0, 0, 0], volume: { volumeShown: false, axialShown: true, sagittalShown: true, coronalShown: true } },
  { name: 'clipped', position: [0.45, 0.25, 0.55], target: [0, 0, 0], preset: 'ctBoneSurface', volume: { cropEnabled: true, cropMin: [-0.2, -0.2, -0.2], cropMax: [0.2, 0.2, 0] } },
  { name: 'inside', position: [0, 0.02, 0.05], target: [0, 0, -1], preset: 'ctBone' },
];
if (process.env.SMOKE_VIEWS) { const only = process.env.SMOKE_VIEWS.split(','); for (let i = VIEWS.length - 1; i >= 0; i--) if (!only.includes(VIEWS[i].name)) VIEWS.splice(i, 1); }
const shots = path.join(out, `shots-${backend || 'default'}`);
mkdirSync(shots, { recursive: true });
const shell = path.join(out, 'shell');
mkdirSync(shell, { recursive: true });
writeFileSync(path.join(shell, 'package.json'), JSON.stringify({ name: 'cleo-volume-smoke', version: '0.0.0', main: 'main.js' }));
writeFileSync(path.join(shell, 'main.js'), `const { app, BrowserWindow } = require('electron'); const fs = require('fs'), path = require('path');
const VIEWS = ${JSON.stringify(VIEWS)}, SHOTS = ${JSON.stringify(shots)}; const report = { views: [], log: [] };
const done = () => { fs.writeFileSync(${JSON.stringify(path.join(out, 'report.json'))}, JSON.stringify(report)); app.exit(0); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
app.on('child-process-gone', (e, d) => { report.log.push('child gone: ' + JSON.stringify(d)); });
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1024, height: 640, useContentSize: true, webPreferences: { backgroundThrottling: false } });
  const run = code => win.webContents.executeJavaScript(code);
  const seen = new Set();
  win.webContents.on('console-message', e => {
    const text = String(e.message).slice(0, 600);
    if ((e.level !== 'error' && e.level !== 'warning' && !/WebGL|GL_|VolumeScans/.test(text)) || seen.has(text) || /Electron Security|powerPreference|READ-usage buffer/.test(text)) return;
    seen.add(text);
    if (report.log.length < 40) report.log.push(e.level + ': ' + text);
  });
  win.webContents.on('render-process-gone', (e, d) => { report.log.push('renderer gone: ' + JSON.stringify(d)); done(); });
  await win.loadURL('http://127.0.0.1:${server.address().port}/');
  const t0 = Date.now();
  while (Date.now() - t0 < 180000) {
    const s = JSON.parse(await run('JSON.stringify({ stats: window.VOL_STATS ?? null, error: document.getElementById("cleo-error")?.textContent ?? null })'));
    if (s.error) { report.error = s.error; return done(); }
    if (s.stats && (s.stats.complete || s.stats.status === 'error' || s.stats.status === 'missing')) break;
    await sleep(250);
  }
  report.loadS = (Date.now() - t0) / 1000;
  for (const view of VIEWS) {
    await run('window.VOL_VIEW = ' + JSON.stringify(view) + '; void 0');
    await sleep(1200);
    const frames = JSON.parse(await run('new Promise(res => { const t = []; let last = performance.now(); const f = now => { t.push(now - last); last = now; t.length < 60 ? requestAnimationFrame(f) : res(JSON.stringify(t.slice(1))); }; requestAnimationFrame(f); })'));
    frames.sort((a, b) => a - b);
    const stats = JSON.parse(await run('JSON.stringify(window.VOL_STATS)'));
    const image = await win.webContents.capturePage();
    fs.writeFileSync(path.join(SHOTS, view.name + '.png'), image.toPNG());
    // How much of the picture differs from the background (its corner), and the colour at its centre (BGRA bytes).
    const { width, height } = image.getSize(), px = image.toBitmap();
    const at = (x, y) => { const o = (y * width + x) * 4; return [px[o + 2], px[o + 1], px[o]]; };
    const bg = at(2, 2);
    let covered = 0, total = 0;
    for (let y = 0; y < height; y += 4) for (let x = 0; x < width; x += 4) {
      const c = at(x, y); total++;
      if (Math.abs(c[0] - bg[0]) + Math.abs(c[1] - bg[1]) + Math.abs(c[2] - bg[2]) > 24) covered++;
    }
    report.views.push({ name: view.name, frameMs: +frames[frames.length >> 1].toFixed(1), worstMs: +frames[frames.length - 1].toFixed(1),
      covered: +(covered / total).toFixed(3), centre: at(width >> 1, height >> 1), ...stats });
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
console.log(`loaded in ${report.loadS.toFixed(1)} s`);
for (const v of report.views)
  console.log(`${v.name.padEnd(14)} ${String(v.frameMs).padStart(5)} ms (worst ${v.worstMs})  covers ${(v.covered * 100).toFixed(1)} %  centre rgb(${v.centre.join(', ')})  pick ${v.pick ? `${v.pick.value}${v.pick.label ? ' ' + v.pick.label : ''} at t ${v.pick.t.toFixed(3)}` : 'nothing'}`);
if (report.log.length) console.log('log:\n' + report.log.join('\n'));
const by = name => report.views.find(v => v.name === name);
const differ = (a, b) => a && b && Math.abs(a.centre[0] - b.centre[0]) + Math.abs(a.centre[1] - b.centre[1]) + Math.abs(a.centre[2] - b.centre[2]) > 6;
const VIEW_NAMES = VIEWS.map(v => v.name);
const checks = [
  ['the scan loaded', report.views.every(v => v.status === 'ready' && v.complete), report.views.map(v => [v.status, v.message])],
  ['every view drew', report.views.every(v => v.covered > 0.01), report.views.map(v => [v.name, v.covered])],
  ['Exact and scene colours differ', !VIEW_NAMES.includes('tissue-scene') || differ(by('tissue-exact'), by('tissue-scene')), [by('tissue-exact')?.centre, by('tissue-scene')?.centre]],
  // By the pick through the middle: the bone the surface view meets first is in the half the clip box cuts away.
  ['the clip box cut the surface away', !VIEW_NAMES.includes('clipped') || (!!by('surface').pick && (!by('clipped').pick || by('clipped').pick.t > by('surface').pick.t + 0.01)), [by('surface')?.pick, by('clipped')?.pick]],
  ['a pick through the middle names an organ', !VIEW_NAMES.includes('organs') || !!by('organs').pick?.label, by('organs')?.pick],
  ['a pick on the bone surface reads bone', !VIEW_NAMES.includes('surface') || (by('surface').pick?.value ?? 0) > 250, by('surface')?.pick],
];
let failed = 0;
for (const [name, ok, value] of checks) { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ' ' + JSON.stringify(value)}`); }
console.log(`Pictures in ${shots}`);
process.exit(failed ? 1 : 0);
