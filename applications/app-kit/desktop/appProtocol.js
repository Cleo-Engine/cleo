// The app:// scheme of a published desktop application. Publish copies this file next to the application's
// main.js (APP_MAIN_JS in appTemplates.js requires it), so it may only require Node and what main.js hands it.
//
// The application is served from its own folder over app://app rather than opened from file://. A page with an
// origin of its own can be cross-origin isolated (the two headers below), which gives it SharedArrayBuffer:
// the physics worker then hands each step back through shared memory, not a message the busy main thread
// only reads between frames. Browser storage (localStorage, IndexedDB) belongs to that origin.
//
// data.bin, and the pack files beside it where data.bin keeps its data in packs (packs/<hash>.bin, layout version
// 3), are served from the file system with byte ranges, so the player reads only the parts it needs when it needs them
// (applications/studio/src/player/dataBinSource.ts) and never holds a whole file. A video packed in them is served as a
// file of its own, with ranges into it: `cleo-media/<length>/<name>?parts=<url>@<offset>-<length>,…&type=<mime>`, the
// stretches of data.bin or of the packs it lies in (a long video is cut across several packs), which is how a <video>
// plays it, seeking as it goes; `data.bin?slice=<offset>-<length>&type=<mime>` is the older form, one stretch of
// data.bin. Every other file goes through net.fetch, which knows each file's type.
//
// Map tiles kept in a folder of this computer, outside the application's own, are served as `cleo-disk/<path>`: a page
// may not read file:// itself. Only pictures numbered as map tiles are (…/<n>/<n>/<n>.png), nothing else on the disk.

const fs = require('fs');
const path = require('path');
const { fileURLToPath, pathToFileURL } = require('url');

const SCHEME = 'app';
const ISOLATION_HEADERS = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless' };
/** Bytes per read while streaming data.bin out. */
const READ_CHUNK = 1 << 20;

/** Before app is ready: the scheme must be standard and secure to be an origin, and fetch-able. */
function registerAppScheme(protocol) {
  protocol.registerSchemesAsPrivileged([
    { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
  ]);
}

/**
 * The one range a `Range` header asks for, of a file of `size` bytes: `{ start, end }` (inclusive),
 * 'unsatisfiable' (answer 416), or null — no header, a malformed one, several ranges or another unit,
 * which are all answered with the whole file, as RFC 9110 allows.
 */
function parseRange(header, size) {
  if (header == null) return null;
  const m = /^\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*$/i.exec(String(header));
  if (!m) return null;
  const [, first, last] = m;
  if (first === '' && last === '') return null;
  if (first === '') {
    // A suffix: the last N bytes.
    const n = Number(last);
    if (n === 0 || size === 0) return 'unsatisfiable';
    return { start: Math.max(0, size - n), end: size - 1 };
  }
  const start = Number(first);
  if (last !== '' && Number(last) < start) return null; // invalid, so ignored
  if (start >= size) return 'unsatisfiable';
  return { start, end: last === '' ? size - 1 : Math.min(Number(last), size - 1) };
}

/** The file an app:// path names inside `root`, or null for one outside it (or a path that cannot be decoded). */
function resolveAppPath(root, pathname) {
  let p;
  try { p = decodeURIComponent(pathname || ''); }
  catch { return null; }
  if (!p || p === '/') p = '/index.html';
  const file = path.join(root, p);
  return file.startsWith(root + path.sep) ? file : null;
}

/** The application's data files, by their path in its folder: data.bin and its pack files. */
const DATA_FILE = /^(?:data\.bin|packs\/[0-9a-f]{20}\.bin)$/;

/**
 * Where a data file (`data.bin`, `packs/<hash>.bin`) is on disk. An installed application's folder is an app.asar
 * archive: its installer unpacks them beside it (electron-builder `asarUnpack`), plain files ranges can be read from.
 * Null when one is still inside the archive (a build without the unpack): it is then served whole, like any file.
 */
function dataFilePath(root, rel) {
  if (!DATA_FILE.test(rel)) return null;
  if (/\.asar$/i.test(root)) {
    const unpacked = path.join(root + '.unpacked', ...rel.split('/'));
    return fs.existsSync(unpacked) ? unpacked : null;
  }
  return path.join(root, ...rel.split('/'));
}

/** Where data.bin is on disk (see dataFilePath). */
function dataBinPath(root) {
  return dataFilePath(root, 'data.bin');
}

/**
 * The parts a `cleo-media` request names (`parts=<url>@<offset>-<length>,…`), each a data file of the application
 * at `origin`: `[{ file, o, l }]` with the file on disk, or null when one is not (another origin, another file).
 */
function parseParts(root, params, origin) {
  const out = [];
  for (const item of (params.get('parts') || '').split(',')) {
    const m = /^(.+)@(\d+)-(\d+)$/.exec(item);
    if (!m) return null;
    let url;
    try { url = new URL(decodeURIComponent(m[1])); } catch { return null; }
    if (url.origin !== origin) return null;
    const file = dataFilePath(root, decodeURIComponent(url.pathname).replace(/^\/+/, ''));
    if (!file) return null;
    out.push({ file, o: Number(m[2]), l: Number(m[3]) });
  }
  return out.length ? out : null;
}

/** A stream of the bytes `[start, end]` of a virtual file made of `parts` laid end to end. */
function partsStream(parts, start, end) {
  const pieces = [];
  let at = 0;
  for (const p of parts) {
    const from = Math.max(start, at), to = Math.min(end, at + p.l - 1);
    if (from <= to) pieces.push({ file: p.file, start: p.o + from - at, length: to - from + 1 });
    at += p.l;
  }
  if (pieces.length === 1) return fileStream(pieces[0].file, pieces[0].start, pieces[0].length);
  let i = 0;
  let reader = null;
  return new ReadableStream({
    async pull(controller) {
      for (;;) {
        if (!reader) {
          if (i >= pieces.length) { controller.close(); return; }
          const piece = pieces[i++];
          reader = fileStream(piece.file, piece.start, piece.length).getReader();
        }
        const { done, value } = await reader.read();
        if (done) { reader = null; continue; }
        controller.enqueue(value);
        return;
      }
    },
    cancel: () => reader && reader.cancel(),
  });
}

/** The answer to a `cleo-media/<length>/<name>` request: the video its parts make up, ranges and all. */
async function serveParts(parts, length, rangeHeader, type) {
  const total = parts.reduce((n, p) => n + p.l, 0);
  if (total !== length) return new Response('Not found', { status: 404, headers: ISOLATION_HEADERS });
  for (const p of parts) {
    let stat;
    try { stat = await fs.promises.stat(p.file); }
    catch { return new Response('Not found', { status: 404, headers: ISOLATION_HEADERS }); }
    if (p.o + p.l > stat.size) return new Response('Not found', { status: 404, headers: ISOLATION_HEADERS });
  }
  const headers = { 'Content-Type': /^[\w.+-]+\/[\w.+-]+$/.test(type || '') ? type : 'application/octet-stream', 'Accept-Ranges': 'bytes', ...ISOLATION_HEADERS };
  const range = parseRange(rangeHeader, length);
  if (range === 'unsatisfiable') {
    return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${length}` } });
  }
  const start = range ? range.start : 0;
  const end = range ? range.end : length - 1;
  headers['Content-Length'] = String(end - start + 1);
  if (range) headers['Content-Range'] = `bytes ${start}-${end}/${length}`;
  return new Response(partsStream(parts, start, end), { status: range ? 206 : 200, headers });
}

/** A stream of `length` bytes of `file` from `start`, read a chunk at a time as the reader pulls. */
function fileStream(file, start, length) {
  let handle = null;
  let pos = start;
  let left = length;
  const close = async () => {
    const h = handle;
    handle = null;
    if (h) await h.close().catch(() => {});
  };
  return new ReadableStream({
    async start() { handle = await fs.promises.open(file, 'r'); },
    async pull(controller) {
      if (left <= 0) { await close(); controller.close(); return; }
      const want = Math.min(READ_CHUNK, left);
      const chunk = new Uint8Array(want);
      const { bytesRead } = await handle.read(chunk, 0, want, pos);
      if (bytesRead === 0) {
        await close();
        controller.error(new Error('data.bin ended before the range it was asked for'));
        return;
      }
      pos += bytesRead;
      left -= bytesRead;
      controller.enqueue(bytesRead === want ? chunk : chunk.subarray(0, bytesRead));
    },
    cancel: close,
  });
}

/**
 * The part of data.bin a request's query names, `slice=<offset>-<length>` with its `type`: `{ o, l, type }`, or null
 * when it names none (the whole file) or a malformed one (also the whole file: a request the player never makes).
 */
function parseSlice(params) {
  const m = /^(\d+)-(\d+)$/.exec(params.get('slice') || '');
  if (!m) return null;
  const type = params.get('type') || 'application/octet-stream';
  return { o: Number(m[1]), l: Number(m[2]), type: /^[\w.+-]+\/[\w.+-]+$/.test(type) ? type : 'application/octet-stream' };
}

/**
 * The answer to a request for data.bin at `file`, or for the part of it `slice` names (served as a file of that
 * length and type): 200, 206 or 416, with the headers a ranged read needs.
 */
async function serveDataBin(file, rangeHeader, slice = null) {
  let stat;
  try { stat = await fs.promises.stat(file); }
  catch { return new Response('Not found', { status: 404, headers: ISOLATION_HEADERS }); }
  if (slice && slice.o + slice.l > stat.size) return new Response('Not found', { status: 404, headers: ISOLATION_HEADERS });
  const base = slice ? slice.o : 0;
  const size = slice ? slice.l : stat.size;
  const headers = { 'Content-Type': slice ? slice.type : 'application/octet-stream', 'Accept-Ranges': 'bytes', ...ISOLATION_HEADERS };
  const range = parseRange(rangeHeader, size);
  if (range === 'unsatisfiable') {
    return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } });
  }
  const start = range ? range.start : 0;
  const length = range ? range.end - range.start + 1 : size;
  headers['Content-Length'] = String(length);
  if (range) headers['Content-Range'] = `bytes ${range.start}-${range.end}/${size}`;
  return new Response(fileStream(file, base + start, length), { status: range ? 206 : 200, headers });
}

/** A map tile's file: its last three names are numbers (zoom, column and row, in whatever order the folder has them). */
const DISK_TILE = /^\/cleo-disk(\/[^/].*\/\d{1,2}\/\d{1,8}\/\d{1,8}\.(png|jpe?g|webp))$/i;
const PICTURE_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };

/**
 * The map tile on this computer an app:// path names (`/cleo-disk/D:/tiles/3/1/2.png`): `{ file, type }`, or null for
 * anything that is not one, or is on another computer. A `..` only leads to another folder of
 * numbered tiles.
 */
function diskTile(pathname) {
  const m = DISK_TILE.exec(pathname || '');
  if (!m) return null;
  let file;
  // Refuses an encoded slash; on Windows, a path without a drive too.
  try { file = fileURLToPath('file://' + m[1]); } catch { return null; }
  if (file.includes('\0') || /^[\\/]{2}/.test(file) || file !== path.normalize(file) || !path.isAbsolute(file)) return null;
  return { file, type: PICTURE_TYPES[m[2].toLowerCase()] };
}

/** The answer to a `cleo-disk/` request: the tile, or a 404 for one the folder does not have. */
async function serveDiskTile(pathname) {
  const tile = diskTile(pathname);
  if (!tile) return new Response('Forbidden', { status: 403, headers: ISOLATION_HEADERS });
  try {
    const bytes = await fs.promises.readFile(tile.file);
    return new Response(bytes, { status: 200, headers: { 'Content-Type': tile.type, 'Content-Length': String(bytes.length), ...ISOLATION_HEADERS } });
  } catch {
    return new Response('Not found', { status: 404, headers: ISOLATION_HEADERS });
  }
}

/** Serve the application folder `root` over app://app. Call once app is ready. */
function serveApp({ protocol, net }, root) {
  protocol.handle(SCHEME, async (request) => {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/cleo-disk/')) return serveDiskTile(url.pathname);
    const file = resolveAppPath(root, url.pathname);
    if (!file) return new Response('Forbidden', { status: 403, headers: ISOLATION_HEADERS });
    let rel = '';
    try { rel = decodeURIComponent(url.pathname).replace(/^\/+/, ''); } catch { /* resolveAppPath refused it already */ }
    // A video in the application's data, as a file of its own.
    const media = /^cleo-media\/(\d+)\/[^/]+$/.exec(rel);
    if (media) {
      const parts = parseParts(root, url.searchParams, url.origin);
      if (!parts) return new Response('Forbidden', { status: 403, headers: ISOLATION_HEADERS });
      return serveParts(parts, Number(media[1]), request.headers.get('range'), url.searchParams.get('type'));
    }
    if (DATA_FILE.test(rel)) {
      const onDisk = dataFilePath(root, rel);
      if (onDisk) return serveDataBin(onDisk, request.headers.get('range'), rel === 'data.bin' ? parseSlice(url.searchParams) : null);
    }
    if (!fs.existsSync(file)) return new Response('Not found', { status: 404, headers: ISOLATION_HEADERS });
    const response = await net.fetch(pathToFileURL(file).toString());
    const headers = new Headers(response.headers);
    for (const [name, value] of Object.entries(ISOLATION_HEADERS)) headers.set(name, value);
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  });
}

module.exports = { SCHEME, ISOLATION_HEADERS, registerAppScheme, parseRange, parseSlice, parseParts, resolveAppPath, dataBinPath, dataFilePath, serveDataBin, serveParts, diskTile, serveDiskTile, serveApp };
