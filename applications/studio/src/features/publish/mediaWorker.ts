// A web build's media worker (a service worker, `cleo-media.js` beside index.html), written by a publish whose
// application plays videos. A <video> needs a URL of a file of its own to play and seek; a web build keeps its videos
// inside game.bin, or inside the pack files beside it, so the worker answers each request for
// `cleo-media/<length>/<name>?parts=<url>@<offset>-<length>,…&type=…` with the bytes the video asks for, read by Range
// from the parts it lies in (one stretch of one file, or a run across several pack files) and joined. The player
// registers it (player/videoSources.ts) the first time a video plays, and reads a video whole into memory where it
// cannot (a page not served over HTTPS or localhost, a browser without service workers).
//
// Plain JavaScript, not a module: it is the worker's source as it ships.

import { MEDIA_PATH, MEDIA_WORKER_FILE } from '../../player/mediaWorkerFile'

export { MEDIA_WORKER_FILE }

export const MEDIA_WORKER_SOURCE = `// Cleo's media worker: plays a video packed in game.bin or its packs as a file of its own (Studio features/publish/mediaWorker.ts).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
// A page opened before this worker took over (a reload that skipped it) asks to be taken.
self.addEventListener('message', (e) => { if (e.data === 'cleo-media:claim') e.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  const m = /\\/${MEDIA_PATH}\\/(\\d+)\\/[^/]*$/.exec(url.pathname);
  if (!m || url.origin !== self.location.origin) return;
  e.respondWith(video(e.request, url, Number(m[1])));
});
// The parts the video lies in: [{ url, o, l }], in order, each on this origin.
function partsOf(url) {
  const out = [];
  for (const item of (url.searchParams.get('parts') || '').split(',')) {
    const m = /^(.+)@(\\d+)-(\\d+)$/.exec(item);
    if (!m) return null;
    const at = new URL(decodeURIComponent(m[1]), self.registration.scope);
    if (at.origin !== self.location.origin) return null;
    out.push({ url: at.href, o: Number(m[2]), l: Number(m[3]) });
  }
  return out.length ? out : null;
}
async function video(request, url, l) {
  const parts = partsOf(url);
  if (!parts) return new Response('Forbidden', { status: 403 });
  const type = /^[\\w.+-]+\\/[\\w.+-]+$/.test(url.searchParams.get('type') || '') ? url.searchParams.get('type') : 'application/octet-stream';
  let start = 0, end = l - 1, ranged = false;
  const r = /^\\s*bytes\\s*=\\s*(\\d*)\\s*-\\s*(\\d*)\\s*$/i.exec(request.headers.get('range') || '');
  if (r && (r[1] !== '' || r[2] !== '')) {
    ranged = true;
    if (r[1] === '') start = Math.max(0, l - Number(r[2]));
    else { start = Number(r[1]); if (r[2] !== '') end = Math.min(l - 1, Number(r[2])); }
    if (start >= l || start > end) return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + l } });
  }
  // The pieces of [start, end] in each part, in order.
  const pieces = [];
  let at = 0;
  for (const p of parts) {
    const from = Math.max(start, at), to = Math.min(end, at + p.l - 1);
    if (from <= to) pieces.push({ url: p.url, from: p.o + from - at, to: p.o + to - at });
    at += p.l;
  }
  const first = await fetch(pieces[0].url, { headers: { Range: 'bytes=' + pieces[0].from + '-' + pieces[0].to } });
  if (first.status !== 206) return new Response('The video cannot be read by range here', { status: 502 });
  const body = pieces.length === 1 ? first.body : new ReadableStream({
    async start(controller) {
      try {
        for (let i = 0; i < pieces.length; i++) {
          const res = i === 0 ? first : await fetch(pieces[i].url, { headers: { Range: 'bytes=' + pieces[i].from + '-' + pieces[i].to } });
          if (res.status !== 206) throw new Error('A part of the video cannot be read by range here');
          const reader = res.body.getReader();
          for (;;) { const { done, value } = await reader.read(); if (done) break; controller.enqueue(value); }
        }
        controller.close();
      } catch (err) { controller.error(err); }
    },
  });
  const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': String(end - start + 1) };
  if (ranged) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + l;
  return new Response(body, { status: ranged ? 206 : 200, headers });
}
`
