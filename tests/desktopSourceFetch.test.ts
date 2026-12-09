import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

/**
 * The desktop app's fetches for addons from servers a page cannot read (applications/app-kit/desktop/sourceFetch.js):
 * https only, on the hosts the addons declared only, never a private address (checked on every redirect hop), the
 * token kept off other hosts, a size cap, and the body streamed back as events. Node's fetch and DNS are faked here.
 */

const { createSourceFetch, isPublicAddress } = createRequire(import.meta.url)('../applications/app-kit/desktop/sourceFetch.js');

type Event = { id: string; type: 'chunk' | 'end' | 'error'; data?: Uint8Array; message?: string };
const publicDns = async () => [{ address: '93.184.216.34', family: 4 }];

/** A fake fetch answering from `routes` (url -> status, location, body), recording what it was asked. */
function fakeFetch(routes: Record<string, { status?: number; location?: string; body?: Uint8Array }>) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const fn = async (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => {
    calls.push({ url, headers: { ...init.headers } });
    const r = routes[url];
    if (!r) throw new Error(`no route ${url}`);
    const headers = new Headers();
    if (r.location) headers.set('location', r.location);
    if (r.body) headers.set('content-length', String(r.body.byteLength));
    const body = r.body ? new ReadableStream<Uint8Array>({
      start(c) { const half = r.body!.byteLength >> 1; c.enqueue(r.body!.slice(0, half)); c.enqueue(r.body!.slice(half)); c.close(); },
    }) : null;
    return new Response(body, { status: r.status ?? 200, headers });
  };
  return { fn, calls };
}

/** Run a request to the end, collecting its events. */
async function run(fetcher: ReturnType<typeof createSourceFetch>, id: string, url: string, headers?: Record<string, string>) {
  const events: Event[] = [];
  let done!: () => void;
  const finished = new Promise<void>(r => { done = r; });
  const head = await fetcher.start(id, url, headers, (e: Event) => { events.push(e); if (e.type !== 'chunk') done(); });
  await finished;
  const bytes = events.filter(e => e.type === 'chunk').reduce((n, e) => n + e.data!.byteLength, 0);
  return { head, events, bytes };
}

describe('the desktop source fetch', () => {
  it('fetches a declared https host, following its redirect to another declared host, and streams the body', async () => {
    const zip = new Uint8Array(3000).map((_, i) => i & 255);
    const { fn, calls } = fakeFetch({
      'https://ambientcg.com/get?file=A_1K-JPG.zip': { status: 302, location: 'https://acg-download.struffelproductions.com/file/A_1K-JPG.zip' },
      'https://acg-download.struffelproductions.com/file/A_1K-JPG.zip': { body: zip },
    });
    const fetcher = createSourceFetch({ fetchFn: fn, lookup: publicDns, userAgent: 'CleoEngine/test' });
    fetcher.allow(['ambientcg.com', 'acg-download.struffelproductions.com']);
    const { head, events, bytes } = await run(fetcher, 'r1', 'https://ambientcg.com/get?file=A_1K-JPG.zip');
    expect(head.status).toBe(200);
    expect(head.headers['content-length']).toBe('3000');
    expect(bytes).toBe(3000);
    expect(events.at(-1)?.type).toBe('end');
    expect(calls.map(c => c.url)).toEqual([
      'https://ambientcg.com/get?file=A_1K-JPG.zip', 'https://acg-download.struffelproductions.com/file/A_1K-JPG.zip',
    ]);
    expect(calls[0].headers['User-Agent']).toBe('CleoEngine/test');
  });

  it('refuses http, undeclared hosts, addresses and local names', async () => {
    const fetcher = createSourceFetch({ fetchFn: fakeFetch({}).fn, lookup: publicDns });
    fetcher.allow(['ambientcg.com']);
    const start = (url: string) => fetcher.start('x', url, {}, () => {});
    await expect(start('http://ambientcg.com/api')).rejects.toThrow(/https/);
    await expect(start('https://example.com/api')).rejects.toThrow(/not a host an addon declared/);
    await expect(start('https://127.0.0.1/api')).rejects.toThrow(/Not a public host/);
    await expect(start('https://user:pw@ambientcg.com/api')).rejects.toThrow(/credentials/);
    expect(() => fetcher.allow(['localhost'])).toThrow();
    expect(() => fetcher.allow(['10.0.0.1'])).toThrow();
    expect(() => fetcher.allow(['*.evil.com'])).toThrow();
  });

  it('refuses a declared host that resolves to a private address, and a redirect that leaves the declared hosts', async () => {
    const privateDns = async () => [{ address: '192.168.1.20', family: 4 }];
    const fetcher = createSourceFetch({ fetchFn: fakeFetch({}).fn, lookup: privateDns });
    fetcher.allow(['ambientcg.com']);
    await expect(fetcher.start('p', 'https://ambientcg.com/api', {}, () => {})).rejects.toThrow(/public address/);

    const { fn } = fakeFetch({ 'https://ambientcg.com/get': { status: 302, location: 'https://evil.example.org/steal' } });
    const redirecting = createSourceFetch({ fetchFn: fn, lookup: publicDns });
    redirecting.allow(['ambientcg.com']);
    await expect(redirecting.start('q', 'https://ambientcg.com/get', {}, () => {})).rejects.toThrow(/not a host an addon declared/);
  });

  it('passes only a few headers, and never carries a token to another host', async () => {
    const { fn, calls } = fakeFetch({
      'https://ambientcg.com/get': { status: 302, location: 'https://cdn.ambientcg.com/f.zip' },
      'https://cdn.ambientcg.com/f.zip': { body: new Uint8Array(10) },
    });
    const fetcher = createSourceFetch({ fetchFn: fn, lookup: publicDns });
    fetcher.allow(['ambientcg.com']);
    await run(fetcher, 'h1', 'https://ambientcg.com/get', { Authorization: 'Bearer t', Cookie: 'c=1', 'X-Whatever': '1' });
    expect(calls[0].headers).toMatchObject({ Authorization: 'Bearer t' });
    expect(calls[0].headers).not.toHaveProperty('Cookie');
    expect(calls[0].headers).not.toHaveProperty('X-Whatever');
    expect(calls[1].headers).not.toHaveProperty('Authorization');
  });

  it('stops a download past the size cap', async () => {
    const { fn } = fakeFetch({ 'https://ambientcg.com/big': { body: new Uint8Array(5000) } });
    const fetcher = createSourceFetch({ fetchFn: fn, lookup: publicDns, maxBytes: 4000 });
    fetcher.allow(['ambientcg.com']);
    const { events } = await run(fetcher, 'big', 'https://ambientcg.com/big');
    expect(events.at(-1)).toMatchObject({ type: 'error' });
  });

  it('answers a request cancelled before its headers as aborted, not as an error (nothing to log)', async () => {
    let release!: () => void;
    const fn = (_url: string, init: { signal: AbortSignal }) => new Promise<Response>((_, reject) => {
      release = () => reject(new DOMException('Aborted', 'AbortError'));
      init.signal.addEventListener('abort', () => release());
    });
    const fetcher = createSourceFetch({ fetchFn: fn, lookup: publicDns });
    fetcher.allow(['ambientcg.com']);
    const head = fetcher.start('typed-over', 'https://ambientcg.com/api/v3/assets?q=b', {}, () => {});
    await new Promise(r => setTimeout(r, 0));
    fetcher.abort('typed-over');
    await expect(head).resolves.toEqual({ aborted: true });
  });

  it('knows public addresses from private ones', () => {
    for (const ip of ['93.184.216.34', '1.1.1.1', '2606:4700:4700::1111']) expect(isPublicAddress(ip), ip).toBe(true);
    for (const ip of ['10.1.2.3', '127.0.0.1', '169.254.1.1', '172.20.0.1', '192.168.0.1', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:192.168.1.1', 'not-an-ip'])
      expect(isPublicAddress(ip), ip).toBe(false);
  });
});
