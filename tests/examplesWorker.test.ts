import { describe, it, expect, vi, afterEach } from 'vitest';
// @ts-ignore -- a plain .mjs Worker, no declarations
import worker from '../tools/ci/examples-worker/worker.mjs';

/**
 * The Worker (tools/ci/examples-worker) is the only way web Studio's gallery can read the `examples` release:
 * GitHub's downloads send no Access-Control-Allow-Origin. A missing header is a gallery that silently lists
 * nothing; an open proxy is someone else's bandwidth on this account.
 */

const ENV = { REPO: 'owner/repo', TAG: 'examples', COMPANION_TAG: 'companion' };
const call = (path: string, method = 'GET') => worker.fetch(new Request(`https://w.example${path}`, { method }), ENV);

afterEach(() => { vi.unstubAllGlobals(); });

function upstream(status: number, body = 'bytes', headers: Record<string, string> = {}) {
  const fetch = vi.fn(async () => new Response(status === 200 ? body : null, { status, headers }));
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

describe('the examples Worker', () => {
  it('passes a file through from the release with CORS headers', async () => {
    const fetch = upstream(200, 'zipbytes', { 'Content-Length': '8', 'Content-Type': 'application/octet-stream' });
    const res = await call('/valley-abcdef01.zip');
    expect(fetch).toHaveBeenCalledWith('https://github.com/owner/repo/releases/download/examples/valley-abcdef01.zip', expect.objectContaining({ redirect: 'follow' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(res.headers.get('Content-Type')).toBe('application/zip');
    expect(res.headers.get('Content-Length')).toBe('8');
    expect(await res.text()).toBe('zipbytes');
  });

  it('never caches the index for long, and caches content-named files for good', async () => {
    upstream(200, '{}');
    expect((await call('/index.json')).headers.get('Cache-Control')).toBe('no-cache');
    upstream(200, 'png');
    expect((await call('/valley-abcdef01.png')).headers.get('Cache-Control')).toContain('immutable');
  });

  it('serves the prefabs release under /prefabs/, packs cached for good and the index never for long', async () => {
    const fetch = upstream(200, 'pack', { 'Content-Length': '4' });
    const res = await call('/prefabs/first-person-1.0.0-abcdef01.cleoprefab');
    expect(fetch).toHaveBeenCalledWith('https://github.com/owner/repo/releases/download/prefabs/first-person-1.0.0-abcdef01.cleoprefab', expect.objectContaining({ redirect: 'follow' }));
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(res.headers.get('Content-Type')).toBe('application/zip');
    expect(res.headers.get('Cache-Control')).toContain('immutable');
    upstream(200, '{}');
    expect((await call('/prefabs/index.json')).headers.get('Cache-Control')).toBe('no-cache');
    const refused = upstream(200);
    for (const bad of ['/prefabs/', '/prefabs/../x.cleoprefab', '/prefabs/a/b.cleoprefab', '/prefabs/x.zip', '/prefabs/x.exe'])
      expect((await call(bad)).status, bad).toBe(404);
    expect(refused).not.toHaveBeenCalled();
  });

  it('serves only release-asset names of the shapes the gallery reads', async () => {
    const fetch = upstream(200);
    for (const bad of ['/', '/../secrets', '/a/b.zip', '/x.exe', '/%2e%2e%2fx.zip', '/.hidden.zip', '/%E0%A4%A.zip'])
      expect((await call(bad)).status, bad).toBe(404);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('answers a preflight, and refuses anything but GET, HEAD and OPTIONS', async () => {
    upstream(200);
    const pre = await call('/index.json', 'OPTIONS');
    expect(pre.status).toBe(204);
    expect(pre.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect((await call('/index.json', 'POST')).status).toBe(405);
  });

  it("passes on a missing file as a 404, and the release's failures as a 502, both with CORS", async () => {
    upstream(404);
    const missing = await call('/gone-00000000.zip');
    expect(missing.status).toBe(404);
    expect(missing.headers.get('Access-Control-Allow-Origin')).toBe('*');
    upstream(500);
    expect((await call('/index.json')).status).toBe(502);
  });
});

describe('the Cleo Companion through the Worker', () => {
  const INDEX = { version: 1, companion: { version: '1.2.5', files: [
    { os: 'windows', arch: 'x64', name: 'Cleo-Companion-Setup-1.2.5.exe', bytes: 1, sha256: 'a' },
    { os: 'linux', arch: 'x64', name: 'Cleo-Companion-1.2.5-x86_64.AppImage', bytes: 1, sha256: 'b' },
  ] } };

  it('passes its index through from the companion release, never cached for long', async () => {
    const fetch = upstream(200, JSON.stringify(INDEX));
    const res = await call('/companion/index.json');
    expect(fetch).toHaveBeenCalledWith('https://github.com/owner/repo/releases/download/companion/index.json', expect.objectContaining({ redirect: 'follow' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(res.headers.get('Cache-Control')).toBe('no-cache');
  });

  it("redirects a platform's download to the installer the index names, without streaming it", async () => {
    upstream(200, JSON.stringify(INDEX));
    const win = await call('/companion/download/windows');
    expect(win.status).toBe(302);
    expect(win.headers.get('Location')).toBe('https://github.com/owner/repo/releases/download/companion/Cleo-Companion-Setup-1.2.5.exe');
    upstream(200, JSON.stringify(INDEX));
    expect((await call('/companion/download/linux')).headers.get('Location')).toMatch(/x86_64\.AppImage$/);
  });

  it('serves no other companion path, and never an installer by name at the root or under companion/', async () => {
    const fetch = upstream(200, JSON.stringify(INDEX));
    for (const bad of ['/companion/download/mac', '/companion/download/windows/x', '/companion/Cleo-Companion-Setup-1.2.5.exe', '/companion/', '/x.exe', '/companion%2f..%2fsecrets'])
      expect((await call(bad)).status, bad).toBe(404);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('says so when there is no release, or no installer for the platform, yet', async () => {
    upstream(404);
    expect((await call('/companion/download/windows')).status).toBe(404);
    upstream(200, JSON.stringify({ version: 1, companion: { version: '1', files: [INDEX.companion.files[0]] } }));
    expect((await call('/companion/download/linux')).status).toBe(404);
    upstream(200, JSON.stringify({ version: 1, companion: { version: '1', files: [{ os: 'windows', name: '../../x.exe' }] } }));
    expect((await call('/companion/download/windows')).status).toBe(404);
  });
});
