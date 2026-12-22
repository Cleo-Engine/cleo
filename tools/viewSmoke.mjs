#!/usr/bin/env node
// Pictures of the nodes that draw without a model, and of the cameras that draw elsewhere than the screen, on a real
// GPU: publishes the scenes of tools/viewSmoke/scenes.ts (tools/viewSmoke/pack.ts), opens the application in Electron,
// and saves a picture of each, with its draw calls and frame time.
//
//   node tools/viewSmoke.mjs [outDir]             (run `npm run build:player` first)
//   SMOKE_BACKEND=webgl2|webgpu   the graphics API to run on (default: the engine's)
//   SMOKE_VIEWS=a,b               only those scenes
//   SMOKE_NATIVE=1                no display scaling, so a picture's pixels are the application's own, to count them
//
// Exits 1 if the application failed, a script threw, the graphics API complained, or a scene drew nothing.
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const backend = process.env.SMOKE_BACKEND ?? '';
const out = path.resolve(process.argv[2] ?? path.join(tmpdir(), 'cleo-view-smoke'), backend || 'default');
const electron = process.env.SMOKE_ELECTRON ?? (() => {
  try { return createRequire(path.join(root, 'applications/app-kit/desktop/package.json'))('electron'); }
  catch { return null; }
})();
if (!electron || !existsSync(electron)) { console.error(`No Electron (${electron ?? 'not installed'}): run npm install in applications/app-kit/desktop.`); process.exit(1); }

const viteNode = path.join(root, 'node_modules/.bin', process.platform === 'win32' ? 'vite-node.cmd' : 'vite-node');
const packed = spawnSync(viteNode, ['--config', 'applications/studio/vitest.config.ts', 'tools/viewSmoke/pack.ts', out, backend],
  { cwd: root, stdio: ['ignore', 'pipe', 'inherit'], shell: process.platform === 'win32', maxBuffer: 1 << 26 });
const made = /^MADE (.*)$/m.exec(String(packed.stdout));
if (packed.status !== 0 || !made) { console.error(String(packed.stdout)); process.exit(packed.status || 1); }
const { views, programs } = JSON.parse(made[1]);

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.ttf': 'font/ttf' };
const app = path.join(out, 'app');
const server = createServer((req, res) => {
  const file = path.join(app, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html');
  if (!file.startsWith(app) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' }).end(readFileSync(file));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));

const shots = path.join(out, 'shots');
const shell = path.join(out, 'shell');
mkdirSync(shots, { recursive: true });
mkdirSync(shell, { recursive: true });
writeFileSync(path.join(shell, 'package.json'), JSON.stringify({ name: 'cleo-view-smoke', version: '0.0.0', main: 'main.js' }));
writeFileSync(path.join(shell, 'main.js'), `const { app, BrowserWindow } = require('electron'); const fs = require('fs'), path = require('path');
const VIEWS = ${JSON.stringify(views)}; const report = { views: [], log: [] };
const done = () => { fs.writeFileSync(${JSON.stringify(path.join(out, 'report.json'))}, JSON.stringify(report)); app.exit(0); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1280, height: 720, useContentSize: true, webPreferences: { backgroundThrottling: false } });
  const run = code => win.webContents.executeJavaScript(code);
  const seen = new Set();
  win.webContents.on('console-message', e => {
    const text = String(e.message).slice(0, 900);
    if ((e.level !== 'error' && e.level !== 'warning' && !/WebGL|GL_/.test(text)) || seen.has(text) || /Electron Security|powerPreference|READ-usage buffer/.test(text)) return;
    seen.add(text);
    if (report.log.length < 40) report.log.push(e.level + ': ' + text);
  });
  win.webContents.on('render-process-gone', (e, d) => { report.log.push('renderer gone: ' + JSON.stringify(d)); done(); });
  await win.loadURL('http://127.0.0.1:${server.address().port}/');
  for (const view of VIEWS) {
    await run('window.VIEW = ' + JSON.stringify(view.name) + '; void 0');
    const t0 = Date.now();
    let s = null;
    while (Date.now() - t0 < 90000) {
      s = JSON.parse(await run('JSON.stringify({ stats: window.VIEW_STATS ?? null, error: document.getElementById("cleo-error")?.textContent ?? null })'));
      if (s.error) { report.error = s.error; return done(); }
      if (s.stats && s.stats.scene === view.name && s.stats.time > view.settle) break;
      await sleep(100);
    }
    // A CSS pixel each: the pictures compare across screens.
    const image = await win.webContents.capturePage();
    fs.writeFileSync(path.join(${JSON.stringify(shots)}, view.name + '.png'), ${process.env.SMOKE_NATIVE ? 'image' : 'image.resize({ width: 1280 })'}.toPNG());
    report.views.push({ name: view.name, ...(s.stats ?? {}) });
  }
  done();
});
setTimeout(() => { report.error = 'timed out'; done(); }, 300000);
`);
writeFileSync(path.join(out, 'report.json'), 'null');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(electron, [shell, `--user-data-dir=${path.join(out, 'profile')}`, '--disable-features=CalculateNativeWinOcclusion',
  ...(process.env.SMOKE_NATIVE ? ['--force-device-scale-factor=1'] : [])], { env, stdio: 'ignore' });
await new Promise(r => child.on('exit', r));
server.close();

const report = JSON.parse(readFileSync(path.join(out, 'report.json'), 'utf8'));
console.log(`${backend || 'default'}: ${programs.length} shader programs`);
let failed = !report || !!report.error || report.views.length < views.length;
for (const v of report?.views ?? []) {
  const bad = v.error || !(v.draws > 0) || v.scene !== v.name;
  failed ||= !!bad;
  const { name, scene: _scene, time: _time, frames: _frames, draws, cpuMs, error, ...rest } = v;
  console.log(`${bad ? 'FAIL ' : ''}${name.padEnd(12)} ${draws} draws, render CPU ${(+cpuMs).toFixed(1)} ms${Object.keys(rest).length ? ' ' + JSON.stringify(rest) : ''}${error ? ' ' + error : ''}`);
}
if (report?.error) console.log('FAIL', report.error);
if (report?.log.length) console.log('log:\n' + report.log.join('\n'));
if (report?.log.some(l => l.startsWith('error') || /GL_INVALID|validation/i.test(l))) failed = true;
console.log(`Pictures in ${shots}`);
process.exit(failed ? 1 : 0);
