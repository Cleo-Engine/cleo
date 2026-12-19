// A web build's media worker (a service worker, `cleo-media.js` beside index.html), written by a publish whose
// application plays videos. A <video> needs a URL of a file of its own to play and seek; a web build keeps its videos
// inside game.bin, so the worker answers each request for `cleo-media/<offset>-<length>/<name>?bin=…&type=…` with
// that part of game.bin, read by Range as the video asks for it. The player registers it (player/videoSources.ts) the
// first time a video plays, and reads a video whole into memory where it cannot (a page not served over HTTPS or
// localhost, a browser without service workers).
//
// Plain JavaScript, not a module: it is the worker's source as it ships.

import { MEDIA_PATH, MEDIA_WORKER_FILE } from '../../player/mediaWorkerFile'

export { MEDIA_WORKER_FILE }

export const MEDIA_WORKER_SOURCE = `// Cleo's media worker: plays a video packed in game.bin as a file of its own (Studio features/publish/mediaWorker.ts).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
// A page opened before this worker took over (a reload that skipped it) asks to be taken.
self.addEventListener('message', (e) => { if (e.data === 'cleo-media:claim') e.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  const m = /\\/${MEDIA_PATH}\\/(\\d+)-(\\d+)\\/[^/]*$/.exec(url.pathname);
  if (!m || url.origin !== self.location.origin) return;
  e.respondWith(part(e.request, url, Number(m[1]), Number(m[2])));
});
async function part(request, url, o, l) {
  const bin = new URL(url.searchParams.get('bin') || 'game.bin', self.registration.scope);
  if (bin.origin !== self.location.origin) return new Response('Forbidden', { status: 403 });
  const type = /^[\\w.+-]+\\/[\\w.+-]+$/.test(url.searchParams.get('type') || '') ? url.searchParams.get('type') : 'application/octet-stream';
  let start = 0, end = l - 1, ranged = false;
  const r = /^\\s*bytes\\s*=\\s*(\\d*)\\s*-\\s*(\\d*)\\s*$/i.exec(request.headers.get('range') || '');
  if (r && (r[1] !== '' || r[2] !== '')) {
    ranged = true;
    if (r[1] === '') start = Math.max(0, l - Number(r[2]));
    else { start = Number(r[1]); if (r[2] !== '') end = Math.min(l - 1, Number(r[2])); }
    if (start >= l || start > end) return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + l } });
  }
  const res = await fetch(bin, { headers: { Range: 'bytes=' + (o + start) + '-' + (o + end) } });
  if (res.status !== 206) return new Response('game.bin cannot be read by range here', { status: 502 });
  const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': String(end - start + 1) };
  if (ranged) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + l;
  return new Response(res.body, { status: ranged ? 206 : 200, headers });
}
`
