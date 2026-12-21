// Where a running application reads data.bin from, a byte range at a time. The player never needs the whole file at
// once: the header and manifest at boot, each texture and sound once, a scene's chunks when it loads. Reading
// only those keeps the file itself out of memory for the whole session.
//
//   range  — fetch with a Range header: a desktop application (app:// serves ranges,
//            app-kit/desktop/appProtocol.js) and a web build whose host honours Range (most static hosts and dev
//   servers do). blob   — Play in window: Studio leaves the packed application in IndexedDB as a Blob, which reads
//   lazily. buffer — a web host that ignores Range: the file is read once, whole, into one buffer (and tests).
//   packs  — a packed version 3 data.bin's pack files (features/publish/pack.ts): one virtual blob over many files,
//            each read by range, or whole where its host ignores Range (packsSource, urlPacks).
//
// No DOM beyond fetch/Blob/streams and no engine imports: index.tsx opens the source before the engine loads.

import { DEFAULT_SPAN_OPTIONS, planSpans, pool, scatter, type ByteRange, type Span } from './byteSpans';

export type { ByteRange } from './byteSpans';

export interface DataBinSource {
  readonly kind: 'range' | 'blob' | 'buffer' | 'packs';
  /** The file's length in bytes. */
  readonly size: number;
  /** Where a range source reads it from (relative to the page, as it was opened); absent for the others. */
  readonly url?: string;
  /**
   * True when every read hands back bytes of its own (an exact-size buffer at offset 0); false for the buffer
   * source, whose reads are views onto the one resident copy of the file.
   */
  readonly ownsReads: boolean;
  read(o: number, l: number): Promise<Uint8Array>;
  /** Several ranges at once, in as few requests as their layout allows. Results in input order. */
  readMany(ranges: readonly ByteRange[]): Promise<Uint8Array[]>;
  /** A range as a Blob of `type` (an image or sound to decode), without bringing its bytes into the page where it can. */
  readBlob(o: number, l: number, type: string): Promise<Blob>;
  /**
   * Where the bytes of a range are as files a URL reads by range: one part for a range source, one or more for packs
   * (a chunk cut across packs). Absent where no URL reads them (a Blob, a buffer).
   */
  partsOf?(o: number, l: number): { url: string; o: number; l: number }[];
  /** What it has read so far (also `window.CLEO_DATA_BIN`). */
  readonly stats: SourceStats;
}

/** What has been read so far, for the smoke test and memory measurements (`window.CLEO_DATA_BIN`). */
export interface SourceStats {
  kind: DataBinSource['kind'];
  size: number;
  requests: number;
  bytesRead: number;
}

/** Requests in flight at once: the per-host limit of HTTP/1.1, and plenty for a local file. */
const PARALLEL = 4;
/** The first request asks for this much: the header and, for most applications, the whole manifest. */
export const PROBE_BYTES = 1 << 20;

function checkRange(size: number, o: number, l: number): void {
  if (!(o >= 0 && l >= 0 && o + l <= size)) throw new Error(`data.bin is truncated: bytes ${o}..${o + l} of ${size}`);
}

function newStats(kind: DataBinSource['kind'], size: number, publish = true): SourceStats {
  const stats = { kind, size, requests: 0, bytesRead: 0 };
  if (publish && typeof window !== 'undefined') (window as any).CLEO_DATA_BIN = stats;
  return stats;
}

/** The file read whole into `buffer` (views onto it; nothing is copied). */
export function bufferSource(buffer: ArrayBuffer, publish = true): DataBinSource {
  const size = buffer.byteLength;
  const stats = newStats('buffer', size, publish);
  stats.bytesRead = size;
  const view = (o: number, l: number) => { checkRange(size, o, l); return new Uint8Array(buffer, o, l); };
  return {
    kind: 'buffer',
    size,
    stats,
    ownsReads: false,
    read: async (o, l) => view(o, l),
    readMany: async ranges => ranges.map(r => view(r.o, r.l)),
    readBlob: async (o, l, type) => new Blob([view(o, l) as BlobPart], { type }),
  };
}

/** Exact-size targets for `ranges`, filled span by span from `open(span)`. */
async function readSpans(
  ranges: readonly ByteRange[],
  size: number,
  stats: SourceStats,
  open: (span: Span) => Promise<ReadableStream<Uint8Array>>,
): Promise<Uint8Array[]> {
  for (const r of ranges) checkRange(size, r.o, r.l);
  const targets = ranges.map(r => new Uint8Array(r.l));
  const spans = planSpans(ranges, DEFAULT_SPAN_OPTIONS).filter(s => s.end > s.start);
  await pool(spans, PARALLEL, async span => {
    stats.requests++;
    // Not `bytesRead += await …`: that reads the total before the await, and parallel spans overwrite each other.
    const read = await scatter(await open(span), span, ranges, targets);
    stats.bytesRead += read;
  });
  return targets;
}

/** A Blob read lazily (Play in window: IndexedDB keeps it on disk). */
export function blobSource(blob: Blob): DataBinSource {
  const size = blob.size;
  const stats = newStats('blob', size);
  const readMany = (ranges: readonly ByteRange[]) =>
    readSpans(ranges, size, stats, async span => blob.slice(span.start, span.end).stream() as ReadableStream<Uint8Array>);
  return {
    kind: 'blob',
    size,
    stats,
    ownsReads: true,
    readMany,
    read: async (o, l) => (await readMany([{ o, l }]))[0],
    readBlob: async (o, l, type) => { checkRange(size, o, l); return blob.slice(o, o + l, type); },
  };
}

/** `bytes a-b/size` → its parts; null when absent or unparsable (`*` sizes included). */
export function parseContentRange(header: string | null): { start: number; end: number; size: number } | null {
  const m = header ? /^\s*bytes\s+(\d+)-(\d+)\/(\d+)\s*$/i.exec(header) : null;
  return m ? { start: Number(m[1]), end: Number(m[2]), size: Number(m[3]) } : null;
}

const encoded = (res: Response) => {
  const e = res.headers.get('content-encoding');
  return !!e && e.toLowerCase() !== 'identity';
};

/**
 * data.bin at `url` read by Range requests. Every answer must be a 206 for exactly the bytes asked of a file
 * of `size` — and carry the first answer's ETag, when it had one — or the file changed under the application.
 */
export function rangeSource(url: string, size: number, etag: string | null): DataBinSource {
  const stats = newStats('range', size);
  return rangeSourceWith(url, size, etag, stats);
}

function rangeSourceWith(url: string, size: number, etag: string | null, stats: SourceStats): DataBinSource {
  const fetchRange = async (start: number, end: number): Promise<Response> => {
    const ask = () => fetch(url, { headers: { Range: `bytes=${start}-${end - 1}` } });
    let res: Response;
    try { res = await ask(); }
    catch { res = await ask(); } // one retry: a dropped connection, not a wrong answer
    const range = parseContentRange(res.headers.get('content-range'));
    const tag = res.headers.get('etag');
    if (res.status !== 206 || !range || range.start !== start || range.end !== end - 1 || range.size !== size ||
        encoded(res) || (etag && tag && tag !== etag)) {
      void res.body?.cancel().catch(() => {});
      throw new Error(`data.bin changed while the application was running (HTTP ${res.status}). Reload the page.`);
    }
    return res;
  };
  const readMany = (ranges: readonly ByteRange[]) =>
    readSpans(ranges, size, stats, async span => (await fetchRange(span.start, span.end)).body as ReadableStream<Uint8Array>);
  return {
    kind: 'range',
    size,
    url,
    stats,
    ownsReads: true,
    readMany,
    partsOf: (o, l) => [{ url, o, l }],
    read: async (o, l) => (await readMany([{ o, l }]))[0],
    readBlob: async (o, l, type) => {
      checkRange(size, o, l);
      if (l === 0) return new Blob([], { type });
      stats.requests++;
      stats.bytesRead += l;
      // Re-wrapped for its type (an SVG must say so to decode); wrapping a Blob copies nothing.
      return new Blob([await (await fetchRange(o, o + l)).blob()], { type });
    },
  };
}

/**
 * A whole response body into one buffer. Streamed into a buffer of the announced length, so the file is
 * never held twice; `arrayBuffer()` only when the length is unknown or the body is encoded (its decoded
 * length is not the header's).
 */
async function readWhole(res: Response, onProgress?: (done: number, total: number) => void): Promise<ArrayBuffer> {
  const total = Number(res.headers.get('content-length'));
  if (!res.body || encoded(res) || !(total > 0)) {
    const buffer = await res.arrayBuffer();
    onProgress?.(buffer.byteLength, buffer.byteLength);
    return buffer;
  }
  const out = new Uint8Array(total);
  let pos = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (pos + value.length > total) { void reader.cancel(); throw new Error('data.bin is longer than its server said'); }
    out.set(value, pos);
    pos += value.length;
    onProgress?.(pos, total);
  }
  if (pos !== total) throw new Error(`data.bin ended early: ${pos} of ${total} bytes`);
  return out.buffer;
}

/** fetch, with the reason a web build opened from disk cannot work. */
async function fetchApp(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (e) {
    // Browsers block reading a local file over file:// — the web build must be served over HTTP.
    if (typeof location !== 'undefined' && location.protocol === 'file:') {
      throw new Error(
        'This web build must be served over HTTP.\n' +
        'Browsers block reading data.bin when index.html is opened directly (file://).\n\n' +
        'Run one of these inside this folder, then open the URL it prints:\n' +
        '    npx http-server .\n' +
        '    python -m http.server\n\n' +
        'Tip: to get a double-click application instead, use Publish → Desktop in Studio.'
      );
    }
    throw new Error(`Could not load data.bin (${(e as any)?.message || e}).`);
  }
}

export interface OpenedDataBin {
  source: DataBinSource;
  /** The first bytes of the file, already read (the header and usually the manifest), or null. */
  prefix: Uint8Array | null;
}

/**
 * Open data.bin at `url`. The first request asks for its first {@link PROBE_BYTES}: a host that answers with
 * those (206) is read by range from then on; one that answers with the whole file (200) has ignored the
 * Range, and that same answer is streamed into one buffer, reporting `onProgress`.
 */
export async function openDataBin(url: string, onProgress?: (done: number, total: number) => void): Promise<OpenedDataBin> {
  const res = await fetchApp(url, { headers: { Range: `bytes=0-${PROBE_BYTES - 1}` } });
  if (res.status === 206) {
    const range = parseContentRange(res.headers.get('content-range'));
    if (range && range.start === 0 && !encoded(res)) {
      const prefix = new Uint8Array(await res.arrayBuffer());
      // The whole file came back in the probe: nothing left to read by range.
      if (range.end + 1 >= range.size) return { source: bufferSource(prefix.buffer), prefix };
      return { source: rangeSource(url, range.size, res.headers.get('etag')), prefix };
    }
    // A range we cannot use (an encoded body, an unknown size): read the file whole instead.
    void res.body?.cancel().catch(() => {});
    const whole = await fetchApp(url);
    if (!whole.ok) throw new Error(`Could not load data.bin (HTTP ${whole.status}).`);
    return { source: bufferSource(await readWhole(whole, onProgress)), prefix: null };
  }
  if (!res.ok) throw new Error(`Could not load data.bin (HTTP ${res.status}).`);
  return { source: bufferSource(await readWhole(res, onProgress)), prefix: null };
}

// ---- Pack files (packed version 3) ------------------------------------------------------------------------

/** One pack file of a packed data.bin: where it lies in the virtual blob, and the source that reads it. */
export interface OpenPack {
  file: string;
  start: number;
  length: number;
}

/**
 * One virtual blob over a packed data.bin's pack files (features/publish/pack.ts PackFile): a read is found by its
 * offset in the pack that holds it, and one that runs over a pack's end (a chunk cut across packs) is read from each
 * and joined. Each pack's source is made by `open`, the first time one of its bytes is needed. Reads are never
 * planned across packs: each pack's source merges its own neighbours.
 */
export function packsSource(packs: readonly OpenPack[], open: (pack: OpenPack, stats: SourceStats) => DataBinSource): DataBinSource {
  const list = [...packs].sort((a, b) => a.start - b.start);
  const size = list.length ? list[list.length - 1].start + list[list.length - 1].length : 0;
  const stats = newStats('packs', size);
  const opened = new Map<OpenPack, DataBinSource>();
  const sourceOf = (pack: OpenPack) => {
    let s = opened.get(pack);
    if (!s) opened.set(pack, s = open(pack, stats));
    return s;
  };
  /** The pack holding byte `o`: the last whose start is at or before it. */
  const packAt = (o: number): OpenPack => {
    let lo = 0, hi = list.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (list[mid].start <= o) lo = mid; else hi = mid - 1;
    }
    const pack = list[lo];
    if (!pack || o < pack.start || o >= pack.start + pack.length) throw new Error(`data.bin has no pack holding byte ${o}`);
    return pack;
  };
  /** `[o, o + l)` as pieces, each inside one pack, in order. */
  const piecesOf = (o: number, l: number): { pack: OpenPack; o: number; l: number }[] => {
    checkRange(size, o, l);
    const out: { pack: OpenPack; o: number; l: number }[] = [];
    let at = o;
    const end = o + l;
    while (at < end) {
      const pack = packAt(at);
      const upto = Math.min(end, pack.start + pack.length);
      out.push({ pack, o: at - pack.start, l: upto - at });
      at = upto;
    }
    return out;
  };
  const join = (parts: Uint8Array[]): Uint8Array => {
    if (parts.length === 1) return parts[0];
    if (parts.length === 0) return new Uint8Array(0);
    const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.byteLength; }
    return out;
  };
  const readMany = async (ranges: readonly ByteRange[]): Promise<Uint8Array[]> => {
    const pieces = ranges.map(r => piecesOf(r.o, r.l));
    // One readMany per pack, for every piece it holds.
    const byPack = new Map<OpenPack, { range: ByteRange; slot: [number, number] }[]>();
    pieces.forEach((list, i) => list.forEach((p, j) => {
      let entries = byPack.get(p.pack);
      if (!entries) byPack.set(p.pack, entries = []);
      entries.push({ range: { o: p.o, l: p.l }, slot: [i, j] });
    }));
    const got: Uint8Array[][] = pieces.map(list => new Array(list.length));
    await Promise.all([...byPack].map(async ([pack, entries]) => {
      const read = await sourceOf(pack).readMany(entries.map(e => e.range));
      entries.forEach((e, k) => { got[e.slot[0]][e.slot[1]] = read[k]; });
    }));
    return got.map(join);
  };
  return {
    kind: 'packs',
    size,
    stats,
    ownsReads: true,
    readMany,
    read: async (o, l) => (await readMany([{ o, l }]))[0],
    readBlob: async (o, l, type) => {
      const pieces = piecesOf(o, l);
      if (pieces.length === 0) return new Blob([], { type });
      if (pieces.length === 1) return sourceOf(pieces[0].pack).readBlob(pieces[0].o, pieces[0].l, type);
      return new Blob(await Promise.all(pieces.map(p => sourceOf(p.pack).readBlob(p.o, p.l, type))), { type });
    },
    partsOf: (o, l) => piecesOf(o, l).flatMap(p => {
      const parts = sourceOf(p.pack).partsOf?.(p.o, p.l);
      if (!parts) throw new Error('A pack file of this data.bin is not read from an address');
      return parts;
    }),
  };
}

/**
 * The pack files of a packed data.bin at `dataUrl`, read over HTTP: each by range, or whole the first time its host
 * answers a range with the whole file (and from memory after). Their paths are beside data.bin.
 */
export function urlPacks(dataUrl: string, packs: readonly OpenPack[]): DataBinSource {
  const base = new URL(dataUrl, typeof location !== 'undefined' ? location.href : 'http://localhost/');
  return packsSource(packs, (pack, stats) => packUrlSource(new URL(pack.file, base).href, pack.length, stats));
}

/**
 * One pack file over HTTP: by range while its host answers ranges, else read whole once (a host that ignores Range
 * sends all of it) and answered from memory. Its name is its content's hash, so the first answer's ETag is only
 * checked, never needed.
 */
function packUrlSource(url: string, size: number, stats: SourceStats): DataBinSource {
  let ranged: DataBinSource | null = null;
  const own = newStats('range', size, false);
  // The first read asks for one byte: a 206 says the host reads ranges, and every read after is one; anything else
  // (a 200 with the whole file) is read whole, once, and kept.
  let opening: Promise<DataBinSource> | null = null;
  const first = (): Promise<DataBinSource> => {
    opening ??= (async () => {
      const res = await fetchApp(url, { headers: { Range: 'bytes=0-0' } });
      stats.requests++;
      if (res.status === 206 && !encoded(res)) {
        void res.body?.cancel().catch(() => {});
        ranged = rangeSourceWith(url, size, res.headers.get('etag'), own);
        return ranged;
      }
      const answer = res.ok && !encoded(res) ? res : (void res.body?.cancel().catch(() => {}), await fetchApp(url));
      if (!answer.ok) throw new Error(`Could not load ${url} (HTTP ${answer.status}).`);
      const buffer = await readWhole(answer);
      if (buffer.byteLength !== size) throw new Error(`${url} is ${buffer.byteLength} bytes, not the ${size} data.bin says. Publish it again.`);
      stats.bytesRead += buffer.byteLength;
      return bufferSource(buffer, false);
    })();
    return opening;
  };
  /** Bytes of its own for every read: a pack read whole answers views onto the one copy, which a reader must not keep. */
  const readMany = async (ranges: readonly ByteRange[]): Promise<Uint8Array[]> => {
    const s = await first();
    if (s !== ranged) return (await s.readMany(ranges)).map(b => b.slice());
    const before = own.requests;
    const out = await s.readMany(ranges);
    stats.requests += own.requests - before;
    stats.bytesRead += ranges.reduce((n, r) => n + r.l, 0);
    return out;
  };
  return {
    kind: 'range',
    size,
    url,
    stats: own,
    ownsReads: true,
    readMany,
    read: async (o, l) => (await readMany([{ o, l }]))[0],
    readBlob: async (o, l, type) => {
      const s = await first();
      if (s === ranged) { stats.requests++; stats.bytesRead += l; }
      return s.readBlob(o, l, type);
    },
    partsOf: (o, l) => [{ url, o, l }],
  };
}
