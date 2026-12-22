import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createRequire } from 'module';

/**
 * The app:// scheme of a published desktop application (app-kit/desktop/appProtocol.js), which Publish copies
 * next to the application's main.js. The player reads data.bin through it a byte range at a time
 * (applications/studio/src/player/dataBinSource.ts), so it must answer Range requests the way an HTTP server does:
 * 206 with Content-Range for a range, 200 with the whole file for none (or one it cannot honour), 416 past the end.
 * A wrong answer here is not loud: the player falls back to reading the whole file, which is exactly the memory
 * this exists to save.
 */

const ROOT = join(__dirname, '..');
const DESKTOP = join(ROOT, 'applications', 'app-kit', 'desktop');
const require = createRequire(import.meta.url);
const gp = require(join(DESKTOP, 'appProtocol.js'));
const templates = require(join(DESKTOP, 'appTemplates.js'));

let dir: string;
let bin: string;
let bytes: Uint8Array;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'cleo-game-protocol-'));
  // Past one read chunk (1 MiB) and not a multiple of it, so a range crosses chunk boundaries.
  bytes = new Uint8Array((3 << 20) + 7);
  for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31 + 7) & 0xff;
  bin = join(dir, 'data.bin');
  writeFileSync(bin, bytes);
  writeFileSync(join(dir, 'index.html'), '<!doctype html>');
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const body = async (res: Response) => new Uint8Array(await res.arrayBuffer());
/** Byte equality without a deep compare, which takes seconds over megabytes. */
const same = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.length), Buffer.from(b.buffer, b.byteOffset, b.length)) === 0;

describe('parseRange', () => {
  const size = 100;
  it.each([
    [undefined, null],
    [null, null],
    ['', null],
    ['bytes=0-9', { start: 0, end: 9 }],
    ['bytes=10-', { start: 10, end: 99 }],
    ['bytes=-5', { start: 95, end: 99 }],
    ['bytes=-500', { start: 0, end: 99 }],
    ['bytes=90-500', { start: 90, end: 99 }],
    ['BYTES = 1 - 2', { start: 1, end: 2 }],
    ['bytes=100-', 'unsatisfiable'],
    ['bytes=-0', 'unsatisfiable'],
    ['bytes=9-3', null],          // invalid: ignored, so the whole file
    ['bytes=0-1,5-6', null],      // several ranges: the whole file
    ['items=0-1', null],          // another unit
    ['bytes=-', null],
  ])('%s', (header, expected) => {
    expect(gp.parseRange(header, size)).toEqual(expected);
  });

  it('has nothing to give of an empty file', () => {
    expect(gp.parseRange('bytes=0-0', 0)).toBe('unsatisfiable');
    expect(gp.parseRange('bytes=-1', 0)).toBe('unsatisfiable');
  });
});

describe('resolveAppPath', () => {
  it('maps the root to index.html and stays inside the folder', () => {
    expect(gp.resolveAppPath(dir, '/')).toBe(join(dir, 'index.html'));
    expect(gp.resolveAppPath(dir, '/chunks/a.js')).toBe(join(dir, 'chunks', 'a.js'));
    expect(gp.resolveAppPath(dir, '/../secret')).toBeNull();
    expect(gp.resolveAppPath(dir, '/%2e%2e/secret')).toBeNull();
    expect(gp.resolveAppPath(dir, '/%E0%A4%A')).toBeNull();
  });
});

describe('dataBinPath', () => {
  it('is the folder\'s own data.bin, or the unpacked one beside an installed game\'s app.asar', () => {
    expect(gp.dataBinPath(dir)).toBe(join(dir, 'data.bin'));
    const asar = join(dir, 'app.asar');
    expect(gp.dataBinPath(asar)).toBeNull();
    mkdirSync(asar + '.unpacked', { recursive: true });
    writeFileSync(join(asar + '.unpacked', 'data.bin'), 'x');
    expect(gp.dataBinPath(asar)).toBe(join(asar + '.unpacked', 'data.bin'));
  });
});

describe('serveDataBin', () => {
  it('answers no range with the whole file', async () => {
    const res = await gp.serveDataBin(bin, null);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-length')).toBe(String(bytes.length));
    expect(res.headers.get('accept-ranges')).toBe('bytes');
    expect(res.headers.get('cross-origin-opener-policy')).toBe('same-origin');
    expect(res.headers.get('cross-origin-embedder-policy')).toBe('credentialless');
    expect(same(await body(res), bytes)).toBe(true);
  });

  it('answers a range with 206 and exactly those bytes, across read chunks', async () => {
    const start = (1 << 20) - 3, end = (2 << 20) + 11;
    const res = await gp.serveDataBin(bin, `bytes=${start}-${end}`);
    expect(res.status).toBe(206);
    expect(res.headers.get('content-range')).toBe(`bytes ${start}-${end}/${bytes.length}`);
    expect(res.headers.get('content-length')).toBe(String(end - start + 1));
    expect(same(await body(res), bytes.subarray(start, end + 1))).toBe(true);
  });

  it('answers a suffix and an open range', async () => {
    const tail = await gp.serveDataBin(bin, 'bytes=-16');
    expect(tail.status).toBe(206);
    expect(await body(tail)).toEqual(bytes.subarray(bytes.length - 16));
    const rest = await gp.serveDataBin(bin, `bytes=${bytes.length - 3}-`);
    expect(await body(rest)).toEqual(bytes.subarray(bytes.length - 3));
  });

  it('answers past the end with 416 and the size', async () => {
    const res = await gp.serveDataBin(bin, `bytes=${bytes.length}-`);
    expect(res.status).toBe(416);
    expect(res.headers.get('content-range')).toBe(`bytes */${bytes.length}`);
  });

  it('answers a missing file with 404', async () => {
    expect((await gp.serveDataBin(join(dir, 'nope.bin'), null)).status).toBe(404);
  });
});

describe('serveApp', () => {
  /** The handler serveApp installs, with net.fetch faked: it records what it was asked for. */
  function handler(root: string) {
    let handle: (req: Request) => Promise<Response> = async () => new Response(null, { status: 500 });
    const fetched: string[] = [];
    gp.serveApp({
      protocol: { handle: (_scheme: string, fn: typeof handle) => { handle = fn; } },
      net: { fetch: async (url: string) => { fetched.push(url); return new Response('file', { headers: { 'Content-Type': 'text/html' } }); } },
    }, root);
    return { request: (path: string, headers?: Record<string, string>) => handle(new Request('app://app' + path, { headers })), fetched };
  }

  it('reads data.bin from disk, honouring Range, and everything else through net.fetch', async () => {
    const h = handler(dir);
    const ranged = await h.request('/data.bin', { Range: 'bytes=4-7' });
    expect(ranged.status).toBe(206);
    expect(await body(ranged)).toEqual(bytes.subarray(4, 8));
    const page = await h.request('/');
    expect(page.status).toBe(200);
    expect(page.headers.get('cross-origin-opener-policy')).toBe('same-origin');
    expect(h.fetched).toHaveLength(1);
    expect(h.fetched[0]).toMatch(/index\.html$/);
  });

  it('reads pack files from disk by range, and nothing else under packs/', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cleo-game-packs-'));
    try {
      mkdirSync(join(root, 'packs'));
      const pack = new Uint8Array(64).map((_, i) => i);
      writeFileSync(join(root, 'packs', '0123456789abcdef0123.bin'), pack);
      writeFileSync(join(root, 'packs', 'notes.txt'), 'x');
      const h = handler(root);
      const ranged = await h.request('/packs/0123456789abcdef0123.bin', { Range: 'bytes=10-13' });
      expect(ranged.status).toBe(206);
      expect([...await body(ranged)]).toEqual([10, 11, 12, 13]);
      // Not a pack's name: an ordinary file, through net.fetch, as before.
      await h.request('/packs/notes.txt');
      expect(h.fetched).toHaveLength(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('serves a video cut across two packs as one file, with ranges over the cut', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cleo-game-media-'));
    try {
      mkdirSync(join(root, 'packs'));
      writeFileSync(join(root, 'packs', 'aaaaaaaaaaaaaaaaaaaa.bin'), new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]));
      writeFileSync(join(root, 'packs', 'bbbbbbbbbbbbbbbbbbbb.bin'), new Uint8Array([8, 9, 10, 11]));
      const h = handler(root);
      const part = (file: string, o: number, l: number) => `${encodeURIComponent(`app://app/packs/${file}.bin`)}@${o}-${l}`;
      const url = `/cleo-media/10/clip.mp4?parts=${part('aaaaaaaaaaaaaaaaaaaa', 2, 6)},${part('bbbbbbbbbbbbbbbbbbbb', 0, 4)}&type=video%2Fmp4`;
      const res = await h.request(url, { Range: 'bytes=4-7' });
      expect(res.status).toBe(206);
      expect(res.headers.get('content-range')).toBe('bytes 4-7/10');
      expect(res.headers.get('content-type')).toBe('video/mp4');
      expect([...await body(res)]).toEqual([6, 7, 8, 9]);
      const whole = await h.request(url);
      expect([...await body(whole)]).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
      // A part outside the application's data is refused.
      const other = `/cleo-media/4/x.mp4?parts=${encodeURIComponent('app://app/index.html')}@0-4`;
      expect((await h.request(other)).status).toBe(403);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('answers 404 for a missing file and 403 outside the folder', async () => {
    const h = handler(dir);
    expect((await h.request('/missing.js')).status).toBe(404);
    expect((await h.request('/..%2fsecret')).status).toBe(403);
    expect(h.fetched).toHaveLength(0);
  });
});

describe('the desktop game folder', () => {
  it('sandboxes the page with one preload (its save files), and serves app:// through appProtocol.js', () => {
    expect(templates.APP_MAIN_JS).toContain("require('./appProtocol')");
    // The only preload is the save bridge; the application data still comes over app://.
    expect(templates.APP_MAIN_JS).toContain("preload: path.join(__dirname, 'appPreload.js')");
    expect(templates.APP_MAIN_JS).toMatch(/sandbox:\s*true/);
    expect(templates.APP_MAIN_JS).toMatch(/nodeIntegration:\s*false/);
    expect(templates.APP_PROTOCOL_JS).toBe(readFileSync(join(DESKTOP, 'appProtocol.js'), 'utf-8'));
    expect(templates.APP_PRELOAD_JS).toBe(readFileSync(join(DESKTOP, 'appPreload.js'), 'utf-8'));
  });

  it('is written by Publish with appProtocol.js, data.bin unpacked beside app.asar, and ships in Studio', () => {
    const main = readFileSync(join(DESKTOP, 'main.js'), 'utf-8');
    expect(main).toContain('writeDesktopShell(stage');
    expect(main).toMatch(/asarUnpack:\s*\['data\.bin', 'packs\/\*\*'\]/);
    const pkg = JSON.parse(readFileSync(join(DESKTOP, 'package.json'), 'utf-8'));
    // appTemplates.js reads all three when it loads, so a packaged Studio without one cannot publish at all.
    for (const file of ['appProtocol.js', 'appSaves.js', 'appPreload.js']) expect(pkg.build.files).toContain(file);
  });

  it('writes the shell: main.js and the files it requires, and window.json with the data folder', () => {
    const out = mkdtempSync(join(tmpdir(), 'cleo-game-shell-'));
    try {
      templates.writeDesktopShell(out, { window: { title: 'Keep', width: 800, height: 600 }, savesFolder: 'Hollow Keep' });
      expect(readFileSync(join(out, 'main.js'), 'utf-8')).toBe(templates.APP_MAIN_JS);
      for (const file of ['appProtocol.js', 'appSaves.js', 'appPreload.js'])
        expect(readFileSync(join(out, file), 'utf-8')).toBe(readFileSync(join(DESKTOP, file), 'utf-8'));
      const win = JSON.parse(readFileSync(join(out, 'window.json'), 'utf-8'));
      expect(win).toMatchObject({ title: 'Keep', width: 800, height: 600, resizable: true, savesFolder: 'Hollow Keep' });
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});

/**
 * Who a published desktop application is (Options ▸ Project ▸ Publishing: version, app id, icon). An
 * installer only upgrades an install with the same app id, so the one an application has must reach electron-builder
 * unchanged, and a project from before it had one must keep the id its installers were always given. None of this fails
 * loudly: a wrong id installs a second copy of the application beside the first.
 */
describe('the desktop game identity', () => {
  it('derives the app id an older project\'s installers had from its name, as the shell always did', () => {
    expect(templates.appIdFor('My Game!')).toBe('com.cleo.game.mygame');
    expect(templates.appIdFor('Hollow Keep 2')).toBe('com.cleo.game.hollowkeep2');
    // Nothing left of the name: an id that is still one (the shell used to build `com.cleo.game.` here).
    expect(templates.appIdFor('')).toBe('com.cleo.game.cleogame');
    expect(templates.isAppId(templates.appIdFor('東京'))).toBe(true);
  });

  it('accepts only reverse-DNS app ids and semver versions', () => {
    for (const ok of ['com.studio.game', 'com.cleo.game.keep.a1b2c3', 'io.x-y.z']) expect(templates.isAppId(ok), ok).toBe(true);
    for (const bad of ['', 'game', 'com.', '.com.x', '1com.x', 'com..x', 'com.x/y', 'a'.repeat(130) + '.x']) expect(templates.isAppId(bad), bad).toBe(false);
    for (const ok of ['1.0.0', '0.3.12', '2.1.0-beta.1']) expect(templates.isAppVersion(ok), ok).toBe(true);
    for (const bad of ['', '1.0', 'v1.0.0', '01.0.0', '1.0.0+build', '1.0.0-']) expect(templates.isAppVersion(bad), bad).toBe(false);
  });

  it('puts the game\'s version in its package, and 1.0.0 for one that is not a version', () => {
    expect(JSON.parse(templates.appPackageJson('Keep', '31.7.7', '2.3.0')).version).toBe('2.3.0');
    expect(JSON.parse(templates.appPackageJson('Keep', '31.7.7')).version).toBe('1.0.0');
    expect(JSON.parse(templates.appPackageJson('Keep', '31.7.7', 'soon')).version).toBe('1.0.0');
  });

  it('writes the app id and version into window.json, and the shell groups its taskbar button and shows its icon by them', () => {
    const out = mkdtempSync(join(tmpdir(), 'cleo-game-identity-'));
    try {
      templates.writeDesktopShell(out, { window: { title: 'Keep' }, appId: 'com.studio.keep', version: '1.4.0' });
      expect(JSON.parse(readFileSync(join(out, 'window.json'), 'utf-8'))).toMatchObject({ appId: 'com.studio.keep', version: '1.4.0' });
      templates.writeDesktopShell(out, { window: { title: 'Keep' }, appId: 'not an id', version: 'x' });
      const win = JSON.parse(readFileSync(join(out, 'window.json'), 'utf-8'));
      expect(win.appId).toBeUndefined();
      expect(win.version).toBeUndefined();
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
    expect(templates.APP_MAIN_JS).toContain('app.setAppUserModelId(appId)');
    expect(templates.APP_MAIN_JS).toMatch(/icon: windowIcon\(\)/);
    expect(templates.APP_MAIN_JS).toContain("process.platform === 'win32' ? 'icon.ico' : 'icon.png'");
  });

  it('Publish builds the installer under that app id, with the icon, and keeps its update files', () => {
    const main = readFileSync(join(DESKTOP, 'main.js'), 'utf-8');
    expect(main).toMatch(/const appId = isAppId\(options && options\.appId\) \? options\.appId : appIdFor\(name\);/);
    expect(main).toMatch(/config: \{\s*appId,/);
    expect(main).toContain('appPackageJson(name, electronVersion, appVersion)');
    expect(main).toContain("publish: 'never'");
    expect(main).toContain("publish: [{ provider: 'generic', url: `https://updates.invalid/${appId}/` }]");
    expect(main).toContain('installerIcon: winIcon');
    // The update files stay beside the installer (they used to be filtered out with the builder's logs).
    expect(main).not.toMatch(/!\/\\.\(blockmap\|ya\?ml\)\$\/i\.test/);
    expect(main).toContain('isInstallerArtifact(f.name)');
  });
});

describe('map tiles on this computer', () => {
  const url = (file: string) => '/cleo-disk/' + file.replace(/\\/g, '/').replace(/^\/+/, '').split('/').map((p, i) => (i === 0 && /^[a-z]:$/i.test(p) ? p : encodeURIComponent(p))).join('/');

  it('serves a tile of a folder outside the application, spaces in its path and all', async () => {
    const folder = join(dir, 'my maps', '3', '1');
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, '2.png'), 'tile');
    const res: Response = await gp.serveDiskTile(url(join(folder, '2.png')));
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/png');
    expect(await res.text()).toBe('tile');
    expect((await gp.serveDiskTile(url(join(folder, '3.png')))).status).toBe(404);
  });

  it('serves nothing else on the disk', async () => {
    writeFileSync(join(dir, 'secret.png'), 'x');
    for (const path of [
      url(join(dir, 'secret.png')), url(join(dir, 'data.bin')), url(join(dir, '3', '1', '2.txt')),
      '/cleo-disk/C:/a/3/1/../secret.png', '/cleo-disk/C:/a/3/1/%2e%2e/%2e%2e/x.png', '/cleo-disk/C:/a%2F3/1/2/x.png',
      '/cleo-disk//server/share/3/1/2.png', '/cleo-disk/C:/a%00/3/1/2.png', '/cleo-disk/', '/index.html',
      // A backslash is part of a name off Windows, so it reaches no other folder there.
      ...(process.platform === 'win32' ? ['/cleo-disk/C:/a%5C..%5C/3/1/2.png', '/cleo-disk/%5C%5Cserver/share/3/1/2.png'] : []),
    ]) expect([path, (await gp.serveDiskTile(path)).status]).toEqual([path, 403]);
    // A path through a parent folder is the numbered tile it leads to, and never anything else.
    expect(gp.diskTile('/cleo-disk/C:/a/../3/1/2.png').file.replace(/\\/g, '/')).toMatch(/C:\/3\/1\/2\.png$/);
  });
});
