// The project data pipeline's heavy lifting: save, export, import and publish.
// Pure data work only — no DOM, no WebGL, no `cleo` import — so the same code runs inside
// projectWorker.ts or inline. Scene.serialize() and buildScriptsSource() stay with the caller.

import JSZip from 'jszip';
import { packGameBinV3, packGameBinV3ForPlay } from '../features/publish/pack';
import { encodeChunk } from '../features/publish/chunkCodec';
import { convertTexturesToWebp, type WebpCache } from '../features/publish/losslessTextures';
import { convertTexturesToKtx2, ktx2ContextOf, loadBasisEncoder, type Ktx2Cache, type Ktx2Outcome } from '../features/publish/ktx2Textures';
// The Basis Universal encoder (features/publish/basis/), fetched the first time a publish has a texture to encode.
import basisEncoderJsUrl from '../features/publish/basis/basis_encoder.js?url';
import basisEncoderWasmUrl from '../features/publish/basis/basis_encoder.wasm?url';
import { obfuscateScripts } from '../features/publish/obfuscate';
import { idbSet, idbStoreGet, idbStorePrune, idbStoreSet, PUBLISH_CACHE_STORE } from '@cleo/app-kit/utils/idb';
import { putPlaySession } from '../features/playWindow/sessionStore';
import { BundleData, BUNDLE_PATHS } from '../utils/bundle';
import { BundleSource, bundleEntries, readBundle } from '../utils/bundleRead';
// Dependency-free by construction — it works over typed arrays rather than `Geometry`, which is exactly
// what lets it run here under the no-DOM/no-WebGL/no-`cleo` rule above.
import { simplify, type SimplifyBuffers } from '../utils/simplify';
import { encodeAsset, sha256Hex, type AssetInput } from '../utils/folder/codec';

// The files that make up a published application: index.html + the player's modules (game.js, physics-worker.js and
// the chunks/ the application needs) + game.scripts.js + game.bin and the packs/ beside it. All application DATA lives
// in game.bin (an index) and its pack files (features/publish/pack.ts, layout version 3); scripts stay a separate real
// <script> file so they load as native functions with no eval.
export interface PublishFiles {
  indexHtml: string;
  /** The player+engine modules (static), by their path in the application's folder: game.js, chunks/x-1a2b.js... */
  playerFiles: Record<string, string>;
  /** game.bin: the index of the application's data (features/publish/pack.ts, layout version 3). */
  gameBin: ArrayBuffer;
  /** The pack files that data is in, each by its path beside game.bin: `packs/<hash>.bin`. */
  packs: { file: string; bytes: ArrayBuffer }[];
  scriptsJs: string;   // per-application scripts as real functions (game.scripts.js)
  /** The application's icon (features/publish/gameIcons.ts), when the project has one: icon.png and icon.ico. */
  icons?: { png: ArrayBuffer; ico: ArrayBuffer };
  /**
   * What the page's splash shows (features/publish/splashFiles.ts), by its path beside index.html: Cleo's logo
   * (cleo/logo.png, cleo/logo-pixel.png), the wordmarks' typeface (cleo/outfit.ttf and its licence) and the project's
   * splash pictures (splash/<texture id>.<ext>).
   */
  images?: Record<string, ArrayBuffer>;
  /**
   * CREDITS.txt: who made the downloaded assets the application ships, under which license (features/assetSources/
   * credits.ts). Absent when it ships none that came from an asset source.
   */
  credits?: string;
}

/** Player templates are fetched same-origin on the main thread and handed to the job. */
export interface PlayerTemplates {
  indexHtml: string;
  /** The player modules this application ships, by path (see publishClient.loadPlayerTemplates). */
  files: Record<string, string>;
}

export type ProjectJob =
  | { kind: 'save'; key: string; payload: any }
  | { kind: 'stringify'; data: any }
  | { kind: 'parse'; buffer: ArrayBuffer }
  | {
      kind: 'publish';
      data: any;
      scriptsSource: string;
      templates: PlayerTemplates;
      /** When true the job also zips the result and returns only the archive bytes. */
      zip: boolean;
      /** The application's icon files, shipped beside index.html. */
      icons?: { png: ArrayBuffer; ico: ArrayBuffer };
      /** The splash's image files (PublishFiles.images). */
      images?: Record<string, ArrayBuffer>;
      /** CREDITS.txt (PublishFiles.credits). */
      credits?: string;
    }
  | { kind: 'exportBundle'; bundle: BundleData }
  | { kind: 'importBundle'; buffer: ArrayBuffer }
  /**
   * Play in window: pack the built application and leave it in the play-session store for the application window
   * (features/playWindow/sessionStore.ts). The bytes are written HERE, not handed back: a packed application can
   * be hundreds of megabytes, and the main thread has no use for them.
   */
  | { kind: 'playPack'; data: any; sessionId: string }
  /** LOD generation: decimate one model's geometry to `ratio` of its triangles. */
  | { kind: 'decimate'; buffers: SimplifyBuffers; ratio: number }
  /**
   * A folder project's writes: each asset as its file, meta and blobs (utils/folder/codec.ts), with the
   * sha256 of the file and of the meta, which is what Studio compares with what the folder holds.
   */
  | { kind: 'encodeFolder'; inputs: AssetInput[] };

// Byte payloads cross back as raw ArrayBuffers: they transfer instead of copying, and a Uint8Array
// view is not a valid BlobPart under current lib.dom typings.
export type ProjectJobResult =
  | { kind: 'save' }
  | { kind: 'stringify'; bytes: ArrayBuffer }
  | { kind: 'parse'; data: any }
  // `files` is omitted when zipping: the archive already contains them.
  // `notes`: what the publish did that is worth a line in the log (how much compression saved).
  | { kind: 'publish'; files?: PublishFiles; zip?: ArrayBuffer; warnings: string[]; notes?: string[] }
  | { kind: 'exportBundle'; zip: ArrayBuffer }
  | { kind: 'importBundle'; bundle: BundleData }
  | { kind: 'decimate'; buffers: SimplifyBuffers }
  | { kind: 'playPack'; bytes: number }
  | { kind: 'encodeFolder'; outputs: EncodedFolderAsset[] };

/** One asset as a folder file, ready for the main process, and the digests to compare it by. */
export interface EncodedFolderAsset {
  content: string | Uint8Array
  contentSha: string
  meta: string
  metaSha: string
  blobs: [string, Uint8Array][]
  refs: string[]
  /** Set when the asset could not be encoded; the rest of the batch still is. */
  error?: string
}

async function runEncodeFolder(job: Extract<ProjectJob, { kind: 'encodeFolder' }>): Promise<JobOutcome> {
  const outputs: EncodedFolderAsset[] = [];
  const transfer: Transferable[] = [];
  const utf8 = new TextEncoder();
  for (const input of job.inputs) {
    try {
      const encoded = await encodeAsset(input);
      const contentBytes = typeof encoded.content === 'string' ? utf8.encode(encoded.content) : encoded.content;
      outputs.push({
        content: encoded.content,
        contentSha: await sha256Hex(contentBytes),
        meta: encoded.meta,
        metaSha: await sha256Hex(utf8.encode(encoded.meta)),
        blobs: [...encoded.blobs],
        refs: encoded.refs,
      });
    } catch (e) {
      outputs.push({ content: '', contentSha: '', meta: '', metaSha: '', blobs: [], refs: [], error: String((e as Error)?.message ?? e) });
    }
  }
  return { result: { kind: 'encodeFolder', outputs }, transfer };
}

/** Result plus anything in it that should be transferred rather than cloned. */
export interface JobOutcome {
  result: ProjectJobResult;
  transfer: Transferable[];
}

/** What a long job is doing, for its caller to show (a publish: "Compressing textures (3/12)"). */
export type JobProgress = (detail: string) => void;

async function runPublish(job: Extract<ProjectJob, { kind: 'publish' }>, progress?: JobProgress): Promise<JobOutcome> {
  const warnings: string[] = [];
  const notes: string[] = [];

  // A publish ships compressed: textures the GPU samples as KTX2 (Basis Universal, publish/ktx2Textures.ts, each
  // per its Compression setting), what is left of the PNGs as lossless WebP when that is smaller and decodes to the
  // same pixels (publish/losslessTextures.ts), then every chunk of game.bin compressed on its own (pack.ts,
  // version 2). Scripts were already stripped from `data` by the caller (extractScripts). Every step mutates `data`
  // (texture bytes, geometry -> refs), which is safe: it is the worker's own structured-clone copy.
  const textures = Array.isArray(job.data?.textureBytes) ? job.data.textureBytes : [];
  const ktx2 = await convertTexturesToKtx2(textures, ktx2ContextOf(job.data), publishKtx2Cache(),
    () => loadBasisEncoder(basisEncoderJsUrl, basisEncoderWasmUrl),
    (done, total) => progress?.(`Encoding textures for the GPU (${done}/${total})`))
    .catch((e: unknown) => { warnings.push(`Textures were not encoded for the GPU, so they ship as images: ${(e as Error)?.message ?? e}`); return null; });
  if (ktx2?.encoded) notes.push(ktx2Note(ktx2));
  const webpSaved = await convertTexturesToWebp(textures, publishWebpCache(),
    (done, total) => progress?.(`Compressing textures (${done}/${total})`)).catch(() => 0);
  progress?.('Compressing meshes and data');
  const packed = await packGameBinV3(job.data, encodeChunk);
  const { buffer: gameBin, stats } = packed;
  // Each pack its own buffer, so each is transferred, not copied (and none is a view onto a larger one).
  const packs = packed.packs.map(p => ({ file: p.file, bytes: ownBuffer(p.bytes) }));
  progress?.('Obfuscating scripts');
  notes.push(compressionNote(stats.bytes, stats.decodedBytes, webpSaved, packs.length, gameBin.byteLength));

  const { code: scriptsJs, warning } = await obfuscateScripts(job.scriptsSource);
  if (warning) warnings.push(warning);

  const files: PublishFiles = {
    indexHtml: job.templates.indexHtml,
    playerFiles: job.templates.files,
    gameBin,
    packs,
    scriptsJs,
    ...(job.icons ? { icons: job.icons } : {}),
    ...(job.images ? { images: job.images } : {}),
    ...(job.credits ? { credits: job.credits } : {}),
  };

  if (!job.zip) return { result: { kind: 'publish', files, warnings, notes }, transfer: [gameBin, ...packs.map(p => p.bytes)] };

  // Text is DEFLATEd in the archive; game.bin (its chunks already compressed) and the images are stored.
  const archive = new JSZip();
  archive.file('index.html', files.indexHtml, ZIP_TEXT);
  for (const [file, text] of Object.entries(files.playerFiles)) archive.file(file, text, ZIP_TEXT);
  archive.file('game.scripts.js', files.scriptsJs, ZIP_TEXT);
  archive.file('game.bin', gameBin, ZIP_STORE);
  for (const p of packs) archive.file(p.file, p.bytes, ZIP_STORE);
  if (job.icons) {
    archive.file('icon.png', job.icons.png, ZIP_STORE);
    archive.file('icon.ico', job.icons.ico, ZIP_STORE);
  }
  for (const [file, bytes] of Object.entries(job.images ?? {})) archive.file(file, bytes, zipOptionsFor(file));
  if (job.credits) archive.file(CREDITS_FILE, job.credits, ZIP_TEXT);
  const zipped = await archive.generateAsync({ type: 'arraybuffer' });

  return { result: { kind: 'publish', zip: zipped, warnings, notes }, transfer: [zipped] };
}

/** The credits' file beside index.html (PublishFiles.credits). */
export const CREDITS_FILE = 'CREDITS.txt';

const ZIP_TEXT = { compression: 'DEFLATE', compressionOptions: { level: 6 } } as const;
const ZIP_STORE = { compression: 'STORE' } as const;
/** A splash file's archive entry: stored when it is compressed already (an image), DEFLATEd otherwise (a font, a licence). */
const zipOptionsFor = (file: string) => (/\.(png|jpe?g|webp|gif|avif|ico)$/i.test(file) ? ZIP_STORE : ZIP_TEXT);

/** A cached encoding is forgotten once no publish has used it for this long. */
const PUBLISH_CACHE_DAYS = 60;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * One remembered conversion, under the field of its kind (`webp`, `ktx2`): the bytes (null: the texture does not
 * convert) and when a publish last used it. Both kinds share one store; their keys never collide (ktx2CacheKey ends in
 * the encoder's version).
 */
type CachedEncoding<F extends string> = { [K in F]: Uint8Array | null } & { used: number };

/** Prunes the shared store at most once per publish, whichever cache is read first. */
let prunedAt = 0;

/**
 * A publish cache in IndexedDB: a texture is encoded once, not on every publish. An entry is re-stamped when used at
 * most once a day, and entries unused for {@link PUBLISH_CACHE_DAYS} are dropped once per publish. Any failure (no
 * IndexedDB in this context, quota) only means encoding again.
 */
function publishCache<F extends string>(field: F): { get(key: string): Promise<Uint8Array | null | undefined>; set(key: string, value: Uint8Array | null): Promise<void> } {
  const now = Date.now();
  const prune = () => {
    if (prunedAt > now - 60_000) return;
    prunedAt = now;
    void idbStorePrune(PUBLISH_CACHE_STORE, v => !(((v as { used?: number })?.used ?? 0) > now - PUBLISH_CACHE_DAYS * DAY_MS)).catch(() => {});
  };
  return {
    async get(key) {
      prune();
      const hit = await idbStoreGet<CachedEncoding<F>>(PUBLISH_CACHE_STORE, key);
      if (!hit || !(field in hit)) return undefined;
      if (hit.used < now - DAY_MS) await idbStoreSet(PUBLISH_CACHE_STORE, key, { ...hit, used: now }).catch(() => {});
      return hit[field];
    },
    async set(key, value) {
      await idbStoreSet(PUBLISH_CACHE_STORE, key, { [field]: value, used: now });
    },
  };
}

/** The lossless-WebP cache of publishes. */
const publishWebpCache = (): WebpCache => publishCache('webp');
/** The KTX2 cache of publishes: a 2048 texture takes seconds to encode. */
const publishKtx2Cache = (): Ktx2Cache => publishCache('ktx2');

/** The log line of what GPU encoding did: how many textures, and their size against the images they replaced. */
function ktx2Note(outcome: Ktx2Outcome): string {
  const mb = (n: number) => `${(n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 2 : 1)} MB`;
  const s = outcome.encoded === 1 ? '' : 's';
  return `${outcome.encoded} texture${s} encoded for the GPU (KTX2): ${mb(outcome.ktx2Bytes)} in place of ${mb(outcome.imageBytes)} of images`;
}

/**
 * The log line of what compression saved: the application's data (game.bin and its packs) against its uncompressed
 * size, and the WebP share.
 */
function compressionNote(bytes: number, decodedBytes: number | undefined, webpSaved: number, packs: number, indexBytes: number): string {
  const mb = (n: number) => `${(n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 2 : 1)} MB`;
  const before = (decodedBytes ?? bytes) + webpSaved;
  const saved = before > 0 ? Math.round((1 - bytes / before) * 100) : 0;
  const webp = webpSaved > 0 ? `, ${mb(webpSaved)} of it from textures re-encoded as lossless WebP` : '';
  const kb = `${Math.max(1, Math.round(indexBytes / 1024))} KB`;
  return `The application's data is ${mb(bytes)} (game.bin ${kb} and ${packs} pack file${packs === 1 ? '' : 's'}), ${saved}% smaller than uncompressed (${mb(before)})${webp}`;
}

/** `bytes` as an ArrayBuffer of exactly its own length: copied only when it is a view onto a larger one. */
function ownBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
    ? bytes.buffer as ArrayBuffer
    : bytes.slice().buffer as ArrayBuffer;
}

// Zip up a fully-gathered bundle; which entries it is made of is bundleRead.ts's business.
async function runExportBundle(job: Extract<ProjectJob, { kind: 'exportBundle' }>): Promise<JobOutcome> {
  const archive = new JSZip();
  for (const entry of await bundleEntries(job.bundle)) {
    archive.file(entry.path, entry.data, entry.text
      ? { compression: 'DEFLATE', compressionOptions: { level: 6 } }
      : { compression: 'STORE' });
  }

  const zip = await archive.generateAsync({ type: 'arraybuffer' });
  return { result: { kind: 'exportBundle', zip }, transfer: [zip] };
}

// Unzip a bundle back into its structured data. Texture bytes come back as ArrayBuffers (transferred).
// Which files a bundle is made of, and how missing/legacy ones are tolerated, is readBundle's business.
async function runImportBundle(job: Extract<ProjectJob, { kind: 'importBundle' }>): Promise<JobOutcome> {
  const archive = await JSZip.loadAsync(job.buffer);

  const source: BundleSource = {
    async json(path) {
      const f = archive.file(path);
      return f ? JSON.parse(await f.async('string')) : null;
    },
    async bytes(path) {
      const f = archive.file(path);
      return f ? await f.async('arraybuffer') : null;
    },
    // Globbing rather than the manifest's scene list also recovers a scene whose meta went missing.
    async scenePaths() {
      return archive.file(new RegExp(`^${BUNDLE_PATHS.scenesDir}.+\\.json$`)).map(f => f.name);
    },
  };

  const { bundle, transfer } = await readBundle(source);
  return { result: { kind: 'importBundle', bundle }, transfer };
}

/** Execute one job. Safe to call on either thread. */
export async function runJob(job: ProjectJob, progress?: JobProgress): Promise<JobOutcome> {
  switch (job.kind) {
    case 'save':
      await idbSet(job.key, job.payload);
      return { result: { kind: 'save' }, transfer: [] };

    case 'stringify': {
      // TextEncoder.encode always returns an exactly-sized view, so its backing buffer is the payload.
      const encoded = new TextEncoder().encode(JSON.stringify(job.data));
      const bytes = encoded.buffer as ArrayBuffer;
      return { result: { kind: 'stringify', bytes }, transfer: [bytes] };
    }

    case 'encodeFolder':
      return runEncodeFolder(job);

    case 'parse': {
      const text = new TextDecoder().decode(new Uint8Array(job.buffer));
      return { result: { kind: 'parse', data: JSON.parse(text) }, transfer: [] };
    }

    case 'decimate': {
      const buffers = simplify(job.buffers, job.ratio);
      // Transferred, not copied: a decimated heavy mesh is still megabytes. `simplify` returns its INPUT
      // when there is nothing to do, so only transfer buffers it actually allocated — transferring the
      // caller's own arrays back would detach them on the main thread.
      const transfer = buffers === job.buffers ? [] : [
        buffers.positions.buffer, buffers.normals.buffer, buffers.uvs.buffer,
        buffers.tangents.buffer, buffers.bitangents.buffer, buffers.indices.buffer,
      ] as Transferable[];
      return { result: { kind: 'decimate', buffers }, transfer };
    }

    case 'publish':
      return runPublish(job, progress);

    case 'exportBundle':
      return runExportBundle(job);

    case 'importBundle':
      return runImportBundle(job);

    case 'playPack': {
      // Scripts stay in the data as source (no extractScripts): the application window compiles them, as editor
      // Play does. Packing mutates `data`, which is safe on the worker's own structured-clone copy; on
      // the inline fallback it is the caller's throwaway build.
      const { buffer } = await packGameBinV3ForPlay(job.data);
      await putPlaySession(job.sessionId, new Blob([buffer]));
      return { result: { kind: 'playPack', bytes: buffer.byteLength }, transfer: [] };
    }
  }
}
