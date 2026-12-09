// Fetches for Studio's addons from servers a page cannot read: ones that send no CORS headers (ambientCG's API and
// its download redirect). An addon declares those hosts in its manifest (AddonManifest.network); Studio's
// `AddonContext.fetch` sends requests for them here (applications/studio/src/features/addons/addonFetch.ts), and this
// process fetches them and streams the body back as events, so the page shows the download's progress and can stop
// it.
//
// What it will fetch is narrow on purpose: https only; only the hosts the page registered (and their subdomains);
// never an IP address, a local name or a host that resolves to a private, loopback or link-local address (checked
// again on every redirect hop); no cookies; a size cap. Only a page of the app's own origin may ask.

const dns = require('dns');
const net = require('net');

const MAX_BYTES = 4 * 1024 ** 3;
const MAX_REDIRECTS = 5;
/** Chunks are passed on in pieces of about this size, not the network's small ones: fewer messages. */
const PIECE = 512 * 1024;
const HOST = /^[a-z0-9.-]+\.[a-z]{2,}$/i;
const LOCAL_NAME = /(^|\.)(localhost|local|localdomain|internal|intranet|lan|home|corp|test|invalid)$/i;
/** The request headers a page may set: the rest are this process's (the User-Agent names Cleo). */
const PASSED_HEADERS = new Set(['accept', 'authorization', 'range']);
const ID = /^[\w-]{1,64}$/;

/** Whether `ip` (v4 or v6) is a public address: not private, loopback, link-local, CGNAT, multicast or reserved. */
function isPublicAddress(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT
    if (a === 169 && b === 254) return false; // link-local
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 192 && b === 0) return false; // IETF protocol assignments, TEST-NET-1 nearby
    if (a === 198 && (b === 18 || b === 19)) return false; // benchmarking
    return true;
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v === '::' || v === '::1') return false;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
    if (mapped) return isPublicAddress(mapped[1]);
    if (/^f[cd]/.test(v)) return false; // unique local
    if (/^fe[89ab]/.test(v)) return false; // link-local
    if (/^ff/.test(v)) return false; // multicast
    return true;
  }
  return false;
}

/** Whether `host` is one of `allowed`, or a subdomain of one. */
const onAllowedHost = (host, allowed) => {
  const h = host.toLowerCase();
  for (const a of allowed) if (h === a || h.endsWith(`.${a}`)) return true;
  return false;
};

/**
 * The fetcher. `fetchFn` and `lookup` are Node's own (tests pass stand-ins). `start` answers the response's status
 * and headers; its body follows through `emit` as `{ id, type: 'chunk', data }` events, then `end` or `error`.
 */
function createSourceFetch({ fetchFn = fetch, lookup = dns.promises.lookup, userAgent = 'CleoEngine', maxBytes = MAX_BYTES } = {}) {
  const allowed = new Set();
  const active = new Map();

  /** Refuses `raw` unless it is https, on an allowed host, a public name that resolves only to public addresses. */
  async function check(raw) {
    let url;
    try { url = new URL(raw); } catch { throw new Error('Not a URL'); }
    if (url.protocol !== 'https:') throw new Error('Only https is fetched');
    if (url.username || url.password) throw new Error('No credentials in a URL');
    const host = url.hostname;
    if (net.isIP(host.replace(/^\[|\]$/g, '')) || !HOST.test(host) || LOCAL_NAME.test(host)) throw new Error(`Not a public host: ${host}`);
    if (!onAllowedHost(host, allowed)) throw new Error(`${host} is not a host an addon declared`);
    const addresses = await lookup(host, { all: true });
    if (!addresses.length || !addresses.every(a => isPublicAddress(a.address))) throw new Error(`${host} does not resolve to a public address`);
    return url;
  }

  async function pump(id, body, controller, emit) {
    const reader = body.getReader();
    let total = 0;
    let pending = [];
    let pendingBytes = 0;
    const flush = () => {
      if (!pendingBytes) return;
      const piece = new Uint8Array(pendingBytes);
      let at = 0;
      for (const p of pending) { piece.set(p, at); at += p.byteLength; }
      pending = [];
      pendingBytes = 0;
      emit({ id, type: 'chunk', data: piece });
    };
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) { controller.abort(); throw new Error(`The download is larger than ${Math.round(maxBytes / 1048576)} MB`); }
        pending.push(value);
        pendingBytes += value.byteLength;
        if (pendingBytes >= PIECE) flush();
      }
      flush();
      emit({ id, type: 'end' });
    } catch (e) {
      emit({ id, type: 'error', message: controller.signal.aborted ? 'Aborted' : String((e && e.message) || e) });
    } finally {
      active.delete(id);
    }
  }

  return {
    /** Hosts the page's addons declared: host names (`ambientcg.com`), never patterns or addresses. */
    allow(hosts) {
      if (!Array.isArray(hosts)) throw new Error('Hosts must be a list');
      for (const h of hosts) {
        if (typeof h !== 'string' || !HOST.test(h) || LOCAL_NAME.test(h) || net.isIP(h)) throw new Error(`Not a host: ${h}`);
        allowed.add(h.toLowerCase());
      }
      return [...allowed];
    },

    /**
     * GET `url` (following up to five redirects, each one checked), answering its status and headers, or
     * `{ aborted: true }` when it was cancelled first (a search typed over): that is no error, so nothing is logged.
     */
    async start(id, url, headers, emit) {
      if (typeof id !== 'string' || !ID.test(id)) throw new Error('Not a request id');
      if (active.has(id)) throw new Error('That request is running');
      const controller = new AbortController();
      active.set(id, controller);
      try {
        const sent = { 'User-Agent': userAgent };
        for (const [k, v] of Object.entries(headers || {})) {
          if (PASSED_HEADERS.has(k.toLowerCase()) && typeof v === 'string' && v.length <= 1024) sent[k] = v;
        }
        let current = (await check(url)).href;
        let res;
        for (let hop = 0; ; hop++) {
          res = await fetchFn(current, { redirect: 'manual', signal: controller.signal, headers: sent, credentials: 'omit' });
          const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
          if (!location) break;
          if (hop >= MAX_REDIRECTS) throw new Error('Too many redirects');
          try { await res.body?.cancel(); } catch { /* nothing to read */ }
          current = (await check(new URL(location, current).href)).href;
          // A redirect to another server must not carry the token meant for the first.
          if (new URL(current).host !== new URL(url).host) {
            for (const k of Object.keys(sent)) if (k.toLowerCase() === 'authorization') delete sent[k];
          }
        }
        const head = {
          status: res.status,
          statusText: res.statusText || '',
          headers: Object.fromEntries(['content-type', 'content-length'].flatMap(h => res.headers.get(h) ? [[h, res.headers.get(h)]] : [])),
        };
        if (res.body) void pump(id, res.body, controller, emit);
        else { emit({ id, type: 'end' }); active.delete(id); }
        return head;
      } catch (e) {
        active.delete(id);
        if (controller.signal.aborted) return { aborted: true };
        throw new Error(String((e && e.message) || e));
      }
    },

    abort(id) {
      const c = active.get(id);
      if (c) c.abort();
    },
  };
}

/** Answer Studio's calls. Only a page of the app's own origin (Studio) may ask. */
function registerIpc({ ipcMain, appOrigin, userAgent }) {
  const fetcher = createSourceFetch({ userAgent });
  const fromStudio = (event) => {
    const url = (event && event.senderFrame && event.senderFrame.url) || '';
    try {
      const u = new URL(url);
      return `${u.protocol}//${u.host}` === appOrigin();
    } catch {
      return false;
    }
  };
  const handle = (channel, fn) => ipcMain.handle(channel, (event, ...args) => {
    if (!fromStudio(event)) throw new Error('Source fetches are only for Studio');
    return fn(event, ...args);
  });
  handle('source-fetch:allow', (_event, hosts) => { fetcher.allow(hosts); });
  handle('source-fetch:start', (event, id, url, headers) => fetcher.start(id, url, headers, (message) => {
    if (!event.sender.isDestroyed()) event.sender.send('source-fetch:event', message);
  }));
  handle('source-fetch:abort', (_event, id) => fetcher.abort(id));
}

module.exports = { createSourceFetch, registerIpc, isPublicAddress };
