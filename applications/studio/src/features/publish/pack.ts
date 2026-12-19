// Publish-time packer: turn a built application-data object into ONE self-contained binary — `game.bin`.
// Numeric arrays are written as raw little-endian bytes and textures as their ORIGINAL compressed
// PNG/JPEG bytes, so the player maps typed arrays straight onto the downloaded ArrayBuffer with no
// parse and no copy (see player/unpack.ts).
// Pure data — no DOM, no WebGL, no `cleo` import: this module runs inside projectWorker.ts.

// JSON, not a .ts constant, so vite.player.config.ts can import the same file to stamp build.json.
import playerContract from './playerContract.json';
// The container primitives (alignment, chunk refs, byte hashing) are shared with the project export's
// assets.bin — see utils/chunkBlob.ts.
import { align4, asBytes, hashBytes, FNV_OFFSET, type ChunkRef } from '@cleo/app-kit/utils/chunkBlob';
import { deflateBytes } from '@cleo/app-kit/utils/bytes';
import { serializedTerrainFoliageRules } from '../../utils/terrainJson';
import { packPayloads, type GeometryRecord, type PayloadSink } from '../../utils/payloads';
// Types only: the encoder (meshoptimizer's, with its WASM) is handed in by the publish job, because the player
// imports this module for the format's constants and must not carry it (vite.player.config.ts).
import type { ChunkKind, EncodedChunk } from './chunkCodec';
// Pure (no engine, no DOM): what the player needs of a KTX2 file to allocate it before its bytes arrive.
import { isKtx2, readKtx2Index, type Ktx2Index } from 'cleo/graphics/ktx2/ktx2Index';

/** Compresses one chunk: publish/chunkCodec.ts's encodeChunk. */
export type ChunkEncoder = (view: ArrayBufferView, how: ChunkKind) => Promise<EncodedChunk>;

/** File layout, versions 1 and 2:
 *
 *   0   magic "CLEOPAK1"   8 bytes ASCII
 *   8   uint32 LE  version         format version (1, or 2: compressed)
 *   12  uint32 LE  manifestLength  byte length of the manifest as stored
 *   16  manifest            UTF-8 JSON (version 2: DEFLATEd), zero-padded to the next 4-byte boundary
 *   ..  blob region         concatenated chunks, each zero-padded to a 4-byte boundary
 *
 * Version 2 is what a publish writes (packGameBinCompressed), losslessly smaller: the manifest is DEFLATEd, the
 * bulk payloads that rode inside it as number arrays and data URLs (animation samplers, skins, foliage instances,
 * thumbnails, skybox faces) move into ONE chunk, `payloads`, behind the payload markers of utils/payloads.ts
 * (their references are offsets into that chunk), and each chunk is compressed on its own (publish/chunkCodec.ts),
 * saying how on its reference. The player puts every marker back as it reads the manifest, so what the engine sees
 * is exactly what version 1 carries. Play in window writes version 2 with every chunk stored as it is
 * (packGameBinForPlay): the payloads must leave the manifest, which as one JSON string would pass the engine's
 * string limit on a project with long clips, but nothing read once from a local Blob is worth compressing.
 * Version 1 (packGameBin) is the tools' and tests'.
 *
 * New optional manifest fields are added without a version bump; a reader that does not know a field
 * ignores it and an older file simply lacks it.
 *
 * Chunk offsets in the manifest are **relative to the start of the blob region**, never absolute: an
 * absolute offset would depend on the manifest's length, which depends on the offsets' digit count.
 * The reader recovers the blob start with the same align4 it is written at.
 *
 * The 4-byte alignment is required: `new Float32Array(buffer, offset, n)` throws unless
 * `offset % 4 === 0`.
 */
export const PACK_MAGIC = 'CLEOPAK1';
export const PACK_VERSION = 1;
/** The compressed layout a publish writes (see above). */
export const PACK_VERSION_COMPRESSED = 2;
export const PACK_HEADER_BYTES = 16;
/**
 * In a compressed pack, payloads under this many bytes stay in the manifest (which is DEFLATEd as a whole): below
 * it a marker weighs about what the numbers do in the JSON.
 */
const PAYLOAD_MIN_BYTES = 64;

/**
 * Player contract — a SECOND version number, orthogonal to PACK_VERSION above.
 *
 * PACK_VERSION stays 1 so already-published applications stay loadable, but ignoring an unknown field does not
 * always degrade gracefully: a player that ignores `heightChunk` renders a flat landscape and logs
 * nothing. The player build stamps this number into `public/player/build.json`, publishClient compares
 * it before shipping the bundle, and the player re-checks `manifest.contract` at boot.
 * Bump it whenever the packer starts emitting something an older player cannot read.
 */
export const PLAYER_CONTRACT: number = playerContract.contract;

/** Where a chunk sits in the blob region: byte offset and byte length. */
export type { ChunkRef };

/** The float attributes, in the order Model.serialize emits them (the lightmap uv set only on a mesh that has one). */
export const ATTRS = ['positions', 'normals', 'tangents', 'bitangents', 'texCoords', 'lightmapUVs'] as const;
export type AttrName = typeof ATTRS[number];

export interface PackedGeometry extends Partial<Record<AttrName, ChunkRef>> {
  /** Absent for an unindexed mesh. `bits` is 16 or 32. */
  indices?: ChunkRef & { bits: 16 | 32 };
}

export interface PackedTexture {
  id: string;
  mime: string;
  config: any;
  o: number;
  l: number;
  /**
   * A KTX2 texture's (mime `image/ktx2`) index: its size, encoding and where each level is in the file. The player
   * registers and allocates the texture from it before the bytes are read (TextureManager.addCompressedTexture).
   */
  ktx2?: Ktx2Index;
}

/** One shipped sound: its original compressed bytes plus the settings the sample was authored with. */
export interface PackedSound {
  id: string;
  mime: string;
  /** The authored SoundSettings. Unlike a texture's config these cannot be re-derived from the file. */
  settings: any;
  o: number;
  l: number;
}

export interface PackManifest {
  format: 'cleopak';
  version: number;
  /**
   * A 64-bit fingerprint of everything the application is (manifest and every chunk), hex: equal only for the same
   * build. What a NetSync host and its players compare before a player may join (docs/design/netsync.md §6.1),
   * so neither has to hash a game.bin of tens of megabytes. Absent on packs before 2026-11-20.
   */
  contentHash?: string;
  /** See PLAYER_CONTRACT. Absent on applications published before the guard existed. */
  contract?: number;
  entry: string;
  /** `render`: the scene's render settings, applied as it starts. Absent before contract 14. */
  scenes: Record<string, { name: string; scene: any; render?: any }>;
  /** Baked node templates for runtime scene.instantiate. Global, like textures — not per scene. */
  templates?: { id: string; name: string; node: any }[];
  /**
   * Shared animation clips, ONCE for the whole application, in their source rig's space, plus which model asset
   * plays which. An asset-backed clip is absent from every serialized node; the player retargets these
   * onto each character at scene load (player/animations.ts). Both absent on older published applications.
   */
  animations?: { id: string; name: string; clips: any[]; sourceSkin: any }[];
  modelAnimations?: Record<string, string[]>;
  /**
   * Rig retarget corrections, flattened to model id -> animation id -> overrides (see
   * buildMultiSceneGameData), as player/animations.ts reads them. Packs before 2026-11 dropped them here, so
   * those applications play every corrected clip uncorrected. No contract bump: the player already reads the field.
   */
  retargets?: Record<string, Record<string, { sourceName: string; targetName: string | null }[]>>;
  /**
   * Rig postures, flattened like `retargets` to model id -> animation id -> the pose added after the retarget
   * (sharedAnimations.ts), as player/animations.ts reads them. From contract 91.
   */
  postures?: Record<string, Record<string, { bones: { name: string; rotation?: number[]; translation?: number[] }[]; weight: number }>>;
  /**
   * Script module SOURCES by module id, only in a pack whose scripts were NOT extracted (Play in window: the
   * scene JSON keeps each node's `script` source and the engine compiles it). A published application moves them
   * into game.scripts.js (extractScripts), so it never carries this; the only reader is Studio's own
   * play window, built with this packer, so no contract bump either.
   */
  modules?: Record<string, string>;
  /**
   * The application's one asset table (src/core/properties/fieldRefs.ts): each material and tileset a script field
   * names, once, as the JSON the engine parses when a field asks for it. Absent when no field names one.
   */
  assets?: { materials?: Record<string, unknown>; tilesets?: Record<string, unknown> };
  /**
   * The application's shader library: each shipped shader module's text and reflection, by module id, as the
   * published player's own shaders.json has them (publish/shaderSelection.ts picks the part this application uses).
   * The player's shader imports are handles onto it (src/graphics/shaderLibrary.ts). Absent from a Play in
   * window pack: that page is built by Studio, its shaders inline.
   */
  shaders?: Record<string, { base: any; variants?: Record<string, any> }>;
  config?: any;
  /**
   * Who the application is (Options ▸ Project ▸ Published application): its name, its version and its application id,
   * what an updater compares a download with what is installed by (docs/design/game-updates.md). Absent from
   * packs before 2026-11-21 and from Play in window's. No player reads it yet, so no contract bump.
   */
  game?: { name: string; version: string; appId: string };
  /**
   * How the application's loading screens look and the intro cards it starts with (Options ▸ Project ▸ Published
   * application ▸ Splash and loading), as the engine's LoadingScreen style and Splash cards, images named by texture
   * id. Only what differs from Cleo's own splash; absent when nothing does. A published page carries the same in
   * `window.CLEO_GAME_INFO`, which the player prefers (its images are files the page shows before game.bin loads).
   * Player contract 59.
   */
  splash?: { style: Record<string, unknown>; cards: { image?: string; text?: string; seconds: number }[]; madeWithCleo: boolean };
  /** The startup script's module id: run as the application starts, before anything loads (contract 59). */
  startupScript?: string;
  geometries: Record<string, PackedGeometry>;
  textures: PackedTexture[];
  /** Absent on applications published before audio existed, which read back as applications with no sound. */
  sounds?: PackedSound[];
  /** GI Volume bakes (`.cgib`), by bake id. Absent on older applications and on applications with none. */
  giBakes?: { id: string; o: number; l: number }[];
  /**
   * The scans the scenes show (Point Clouds' octrees, Gaussian Splats' captures), by asset id: each one's header and
   * its parts, one chunk each, which the player reads one at a time while the scene runs (player/gameContent.ts).
   * Player contract 95.
   */
  scans?: PackedScan[];
  /**
   * The videos the scenes play (Video and UI Video nodes, and material slots that name a video's texture), by asset
   * id: each one's file as it was imported, one chunk stored as it is, which the player plays from where it lies in
   * game.bin (player/videoSources.ts), with its captions. Player contract 107.
   */
  videos?: PackedVideo[];
  /**
   * A compressed pack's payloads (layout version 2): the one chunk every payload marker in the manifest points
   * into, read with the manifest. Absent from version 1 and when nothing was big enough to move.
   */
  payloads?: ChunkRef;
}

/** The scan kinds game.bin carries, and each one's container magic (engine pointClouds/, splats/, volumeScans/ container.ts). */
export type ScanPayloadKind = 'pointCloud' | 'splats' | 'volumeScan';
const SCAN_PAYLOAD_MAGIC: Readonly<Record<ScanPayloadKind, string>> = { pointCloud: 'CLEOPTS1', splats: 'CLEOSPL1', volumeScan: 'CLEOVOL1' };

/** A scan in game.bin: its payload's header (engine pointClouds/container.ts, splats/container.ts) and its parts. */
export interface PackedScan {
  kind: ScanPayloadKind;
  id: string;
  header: unknown;
  parts: ChunkRef[];
}

/** A video in game.bin: its file's MIME type, where it lies, and its captions (WebVTT), when it has some. */
export interface PackedVideo {
  id: string;
  mime: string;
  o: number;
  l: number;
  captions?: string;
}

/** A video as the application data hands it to the packer: its stored file, still a Blob (utils/scanStore.ts). */
export interface VideoPayloadSource {
  id: string;
  blob: Blob;
  mime: string;
  captions?: string;
}

/** Read each video of `data` (`data.videos`, Blobs) into its bytes, in place, for the packer to lay out. */
async function readVideoBytes(data: any): Promise<void> {
  const sources: VideoPayloadSource[] = Array.isArray(data?.videos) ? data.videos : [];
  const out: { id: string; mime: string; captions?: string; bytes: Uint8Array }[] = [];
  for (const v of sources) {
    if (!v?.blob || !v.blob.size) continue;
    out.push({ id: v.id, mime: v.mime || v.blob.type || 'video/mp4', ...(v.captions ? { captions: v.captions } : {}), bytes: new Uint8Array(await v.blob.arrayBuffer()) });
  }
  data.videos = out;
}

/** A scan as the application data hands it to the packer: the stored payload, still a Blob (utils/scanStore.ts). */
export interface ScanPayloadSource {
  kind: ScanPayloadKind;
  id: string;
  blob: Blob;
}

/**
 * The header of a scan payload (engine core/assets/payloadContainer.ts: magic, header length, header JSON, parts at
 * the next multiple of 8). Read here rather than imported: this file runs in the project worker, which takes no
 * engine module.
 */
async function readScanHeader(blob: Blob, magic: string): Promise<{ header: { parts: { o: number[]; l: number[] } } & Record<string, unknown>; partsStart: number }> {
  const prefix = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  for (let i = 0; i < 8; i++) if (prefix[i] !== magic.charCodeAt(i)) throw new Error(`A scan payload is not a ${magic} file`);
  const length = new DataView(prefix.buffer).getUint32(8, true);
  const header = JSON.parse(new TextDecoder().decode(await blob.slice(12, 12 + length).arrayBuffer()));
  if (!header?.parts || !Array.isArray(header.parts.o)) throw new Error('A scan payload\'s part table is damaged');
  return { header, partsStart: Math.ceil((12 + length) / 8) * 8 };
}

/**
 * Read each scan payload of `data` (`data.scans`, Blobs) into its header and parts, in place, for the packer to lay
 * out: one part at a time from the Blob, so a scan is read once, here.
 */
async function readScanParts(data: any): Promise<void> {
  const sources: ScanPayloadSource[] = Array.isArray(data?.scans) ? data.scans : [];
  const out: { kind: ScanPayloadSource['kind']; id: string; header: unknown; parts: Uint8Array[] }[] = [];
  for (const s of sources) {
    if (!s?.blob || !Object.hasOwn(SCAN_PAYLOAD_MAGIC, s.kind)) continue;
    const { header, partsStart } = await readScanHeader(s.blob, SCAN_PAYLOAD_MAGIC[s.kind]);
    const { parts: table, ...rest } = header;
    const parts: Uint8Array[] = [];
    for (let i = 0; i < table.o.length; i++) {
      const o = partsStart + table.o[i];
      parts.push(new Uint8Array(await s.blob.slice(o, o + table.l[i]).arrayBuffer()));
    }
    out.push({ kind: s.kind, id: s.id, header: rest, parts });
  }
  data.scans = out;
}

export interface PackStats {
  geometries: number;
  textures: number;
  sounds: number;
  bytes: number;
  /** A compressed pack: what its chunks and manifest weigh decoded, for the log. */
  decodedBytes?: number;
}

/**
 * The blob being built: chunks queued with their references, laid out once everything is in -- raw (version 1)
 * or each compressed on its own (version 2), which is why an offset is only known at the end. A reference is
 * filled in IN PLACE, so every manifest field holding it sees its final offset, length and codec.
 */
class PackWriter {
  private readonly queue: { view: ArrayBufferView; ref: ChunkRef; how: ChunkKind }[] = [];

  add(view: ArrayBufferView, how: ChunkKind = { kind: 'store' }): ChunkRef {
    const ref: ChunkRef = { o: 0, l: view.byteLength };
    this.queue.push({ view, ref, how });
    return ref;
  }

  /** Every chunk as it is, at 4-byte boundaries. */
  layoutRaw(): Uint8Array {
    let length = 0;
    for (const q of this.queue) { q.ref.o = length; q.ref.l = q.view.byteLength; length = align4(length + q.view.byteLength); }
    const out = new Uint8Array(length);
    for (const q of this.queue) out.set(new Uint8Array(q.view.buffer, q.view.byteOffset, q.view.byteLength), q.ref.o);
    return out;
  }

  /** Every chunk compressed as its kind allows (or as it is, when that saves nothing), at 4-byte boundaries. */
  async layoutCompressed(encodeChunk: ChunkEncoder): Promise<{ blob: Uint8Array; decodedBytes: number }> {
    const stored: Uint8Array[] = [];
    let length = 0, decodedBytes = 0;
    for (const q of this.queue) {
      const e = await encodeChunk(q.view, q.how);
      q.ref.o = length;
      q.ref.l = e.bytes.byteLength;
      if (e.c) { q.ref.c = e.c; q.ref.u = e.u; if (e.s !== undefined) q.ref.s = e.s; }
      stored.push(e.bytes);
      decodedBytes += q.view.byteLength;
      length = align4(length + e.bytes.byteLength);
    }
    const blob = new Uint8Array(length);
    this.queue.forEach((q, i) => blob.set(stored[i], q.ref.o));
    return { blob, decodedBytes };
  }
}

/**
 * Narrowest lossless index width. Mirrors `needs32Bit`/`createIndexArray` in
 * src/graphics/indexFormat.ts, duplicated because this module may not import `cleo`; keep the two in
 * step. 65535 is excluded: WebGL2 treats it as the primitive-restart index.
 */
const INDEX_16_LIMIT = 65535;

function toIndexArray(indices: ArrayLike<number>): Uint16Array | Uint32Array {
  let max = -1;
  for (let i = 0; i < indices.length; i++) if (indices[i] > max) max = indices[i];
  return max >= INDEX_16_LIMIT ? new Uint32Array(indices) : new Uint16Array(indices);
}

/** Components per element, so a nested `[[x,y,z], ...]` attribute can be flattened. */
const ATTR_STRIDE: Record<AttrName, number> = {
  positions: 3, normals: 3, tangents: 3, bitangents: 3, texCoords: 2, lightmapUVs: 2,
};

/**
 * Normalize an attribute to a flat Float32Array, whatever shape it arrived in.
 * `Model.serialize()` emits flat arrays; the foliage rule baker (utils/foliageRules.ts) emits NESTED
 * tuples, and `new Float32Array(number[][])` yields NaN rather than throwing. Normalizing also makes the
 * nested and flat copies of one mesh hash identically, so they dedupe to a single chunk.
 * Mirrors `toFlat` in src/core/geometry.ts, duplicated because this module may not import `cleo`.
 */
function toFloats(input: any, stride: number): Float32Array {
  if (!input || input.length === 0) return EMPTY_F32;
  if (input instanceof Float32Array) return input;
  if (typeof input[0] === 'object' && input[0] !== null) {
    const out = new Float32Array(input.length * stride);
    for (let i = 0; i < input.length; i++)
      for (let k = 0; k < stride; k++) out[i * stride + k] = input[i][k] ?? 0;
    return out;
  }
  return new Float32Array(input);
}

const EMPTY_F32 = new Float32Array(0);

/** Turn every typed array left in a structure into a plain array, in place. @see plainifyBuffers use. */
function plainifyBuffers(value: any, seen = new Set<object>()): void {
  if (!value || typeof value !== 'object' || seen.has(value)) return;
  seen.add(value);
  const keys = Array.isArray(value) ? value.map((_, i) => i) : Object.keys(value);
  for (const key of keys as any[]) {
    const child = (value as any)[key];
    if (ArrayBuffer.isView(child)) (value as any)[key] = Array.from(child as any);
    else if (child && typeof child === 'object') plainifyBuffers(child, seen);
  }
}

// Geometry dedup hashes the bytes it is about to write (hashBytes, chunkBlob.ts).

/** Typed arrays for one geometry, before layout. */
interface GeoArrays {
  attrs: Partial<Record<AttrName, Float32Array>>;
  indices?: Uint16Array | Uint32Array;
}

function sameGeometry(a: GeoArrays, b: GeoArrays): boolean {
  const eq = (x?: ArrayLike<number>, y?: ArrayLike<number>): boolean => {
    if (!x || !y) return !x?.length && !y?.length;
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
    return true;
  };
  for (const name of ATTRS) if (!eq(a.attrs[name], b.attrs[name])) return false;
  if ((a.indices?.BYTES_PER_ELEMENT ?? 0) !== (b.indices?.BYTES_PER_ELEMENT ?? 0)) return false;
  return eq(a.indices, b.indices);
}

/**
 * Pack a built application-data object into a `game.bin` buffer.
 * `data` is MUTATED: each `model.geometry` is replaced by a `model.geometryRef` into the manifest's
 * geometry table. Safe because the caller sends the object into the worker by structured clone.
 */
export function packGameBin(data: any): { buffer: ArrayBuffer; stats: PackStats } {
  const { manifest, writer, finish, counter } = assemble(data);
  const blobBytes = writer.layoutRaw();
  finish();
  return writeContainer(manifest, blobBytes, new TextEncoder().encode(JSON.stringify(withHash(manifest, blobBytes))),
                        PACK_VERSION, counter);
}

/**
 * Pack `data` as a COMPRESSED `game.bin` (version 2, see the layout above): what a publish writes. Lossless: the
 * player gets back exactly the manifest and the chunks {@link packGameBin} would have written. Mutates `data` as
 * packGameBin does. `encode` is chunkCodec.ts's encodeChunk (see the import above for why it is passed in).
 */
export async function packGameBinCompressed(data: any, encode: ChunkEncoder): Promise<{ buffer: ArrayBuffer; stats: PackStats }> {
  await readScanParts(data);
  await readVideoBytes(data);
  const { manifest, writer, finish, counter } = assemble(data);
  // The bulk payloads left in the manifest (now plain arrays and strings, see assemble) move into one chunk, which
  // the player reads, and inflates, once: thousands of small chunks would each cost a read and a decompressor.
  const arena = new PayloadArena();
  const sink: PayloadSink<ChunkRef> = {
    minBytes: PAYLOAD_MIN_BYTES,
    // The arena is DEFLATEd as a whole; DEFLATE within it would only stop that from finding anything.
    deflate: false,
    add(view, extra) {
      const ref = arena.add(view);
      if (extra) Object.assign(ref, extra);
      return ref;
    },
    // Meshes were interned into the geometry table above; one that is still here is kept inline.
    geometry: (record: GeometryRecord<ChunkRef>) => record,
  };
  await packPayloads(PAYLOAD_ROOTS(manifest), sink);
  if (arena.length) manifest.payloads = writer.add(arena.bytes(), { kind: 'bytes' });
  const { blob: blobBytes, decodedBytes } = await writer.layoutCompressed(encode);
  finish();
  const json = new TextEncoder().encode(JSON.stringify(withHash(manifest, blobBytes)));
  const packed = await deflateBytes(json);
  const out = writeContainer(manifest, blobBytes, packed, PACK_VERSION_COMPRESSED, counter);
  out.stats.decodedBytes = decodedBytes + json.byteLength;
  return out;
}

/** Keeps a chunk's bytes as they are: version 2's layout with nothing compressed but the manifest. */
const storeChunk: ChunkEncoder = async view => ({ bytes: new Uint8Array(view.buffer, view.byteOffset, view.byteLength) });

/**
 * Pack `data` for Play in window: version 2 (see the layout above), its chunks stored as they are. The payloads
 * leave the manifest as they do in a publish: written as JSON, a project's clips alone can pass the engine's limit on
 * one string (about 537 million characters; a float is about 20 of them). Mutates `data` as packGameBin does.
 */
export function packGameBinForPlay(data: any): Promise<{ buffer: ArrayBuffer; stats: PackStats }> {
  return packGameBinCompressed(data, storeChunk);
}

/** The parts of a manifest whose payloads a compressed pack moves into its `payloads` chunk; unpack.ts restores them. */
export const PAYLOAD_ROOTS = (m: PackManifest): unknown[] => [m.scenes, m.templates, m.animations, m.assets];

/** Payloads laid end to end, each at an 8-byte boundary (a float64 view needs it): offsets into one chunk. */
class PayloadArena {
  private readonly parts: { view: ArrayBufferView; at: number }[] = [];
  length = 0;

  add(view: ArrayBufferView): ChunkRef {
    const at = (this.length + 7) & ~7;
    this.parts.push({ view, at });
    this.length = at + view.byteLength;
    return { o: at, l: view.byteLength };
  }

  bytes(): Uint8Array {
    const out = new Uint8Array(this.length);
    for (const p of this.parts) out.set(new Uint8Array(p.view.buffer, p.view.byteOffset, p.view.byteLength), p.at);
    return out;
  }
}

/** The manifest with its fingerprint (see PackManifest.contentHash) over the manifest as it stands and every chunk. */
function withHash(manifest: PackManifest, blobBytes: Uint8Array): PackManifest {
  // Chunk references are offsets and lengths, so the manifest alone would not see an edit that moves bytes
  // without resizing them.
  manifest.contentHash = contentHashOf(new TextEncoder().encode(JSON.stringify(manifest)), blobBytes);
  return manifest;
}

/** Header, manifest (as stored) and blob, in one buffer. */
function writeContainer(manifest: PackManifest, blobBytes: Uint8Array, manifestBytes: Uint8Array, version: number,
                        geometries: number): { buffer: ArrayBuffer; stats: PackStats } {
  const blobStart = align4(PACK_HEADER_BYTES + manifestBytes.length);
  const buffer = new ArrayBuffer(blobStart + blobBytes.byteLength);
  const out = new Uint8Array(buffer);
  const view = new DataView(buffer);

  for (let i = 0; i < PACK_MAGIC.length; i++) view.setUint8(i, PACK_MAGIC.charCodeAt(i));
  view.setUint32(8, version, true);
  view.setUint32(12, manifestBytes.length, true);
  out.set(manifestBytes, PACK_HEADER_BYTES);
  out.set(blobBytes, blobStart);

  return {
    buffer,
    stats: { geometries, textures: manifest.textures.length, sounds: manifest.sounds?.length ?? 0, bytes: buffer.byteLength },
  };
}

/**
 * The manifest of `data` and the chunks it references, queued on a writer and not yet laid out: `finish` copies the
 * final offsets onto the records that keep their own (textures, sounds, GI bakes), once the writer has laid out.
 */
function assemble(data: any): { manifest: PackManifest; writer: PackWriter; finish: () => void; counter: number } {
  // This format dedupes one level up, at the GEOMETRY (see intern below), so two meshes sharing only their normals
  // still get their own contiguous records.
  const writer = new PackWriter();
  const addChunk = (view: ArrayBufferView, how?: ChunkKind): ChunkRef => writer.add(view, how);
  const fixups: (() => void)[] = [];

  // --- Geometry: collect, dedupe, lay out -------------------------------------------------------

  const geometries: Record<string, PackedGeometry> = {};
  const buckets = new Map<number, { id: string; arrays: GeoArrays }[]>(); // hash -> candidates
  let counter = 0;

  const intern = (raw: any): string => {
    const arrays: GeoArrays = { attrs: {} };
    let h = FNV_OFFSET;
    for (const name of ATTRS) {
      const floats = toFloats(raw[name], ATTR_STRIDE[name]);
      if (floats.length === 0) continue; // omit empty attributes entirely
      arrays.attrs[name] = floats;
      h = hashBytes(h, floats);
    }
    if (raw.indices && raw.indices.length > 0) {
      arrays.indices = toIndexArray(raw.indices);
      h = hashBytes(h, arrays.indices);
    }

    // A hash collision would ship a mesh drawn with another mesh's vertices, so compare exactly within
    // the bucket.
    const bucket = buckets.get(h);
    if (bucket) {
      for (const candidate of bucket) if (sameGeometry(candidate.arrays, arrays)) return candidate.id;
    }

    const id = `g${counter++}`;
    const packed: PackedGeometry = {};
    for (const name of ATTRS) {
      const floats = arrays.attrs[name];
      if (floats) packed[name] = addChunk(floats, { kind: 'vertices', stride: ATTR_STRIDE[name] * 4 });
    }
    if (arrays.indices) {
      const bits = arrays.indices instanceof Uint32Array ? 32 : 16;
      // The reference itself, not a copy: the writer fills its offset in when it lays the blob out.
      const ref = addChunk(arrays.indices, { kind: 'indices', size: bits === 32 ? 4 : 2 }) as ChunkRef & { bits: 16 | 32 };
      ref.bits = bits;
      packed.indices = ref;
    }
    geometries[id] = packed;

    if (bucket) bucket.push({ id, arrays });
    else buckets.set(h, [{ id, arrays }]);
    return id;
  };

  const internModelJson = (model: any): void => {
    if (!model || typeof model !== 'object') return;
    if (model.geometry && typeof model.geometry === 'object') {
      model.geometryRef = intern(model.geometry);
      delete model.geometry;
    }
    // A skinned model's per-vertex bone data is 8 more floats a vertex — as big as positions+normals —
    // and `Model.serialize` now writes it as a Float32Array, which JSON.stringify would render as
    // `{"0":…}` and the player would read back as an empty buffer. Chunked, like terrain's grids.
    for (const name of ['jointIndices', 'jointWeights'] as const) {
      const value = model[name];
      if (value && value.length > 0) {
        model[`${name}Chunk`] = addChunk(toFloats(value, 4), { kind: 'vertices', stride: 16 });
        delete model[name];
      }
    }
  };

  /**
   * Every prototype mesh a foliage rule or a serialized foliage layer carries: the legacy single model,
   * LOD0's sub-meshes, and each extra LOD level's. The same mesh appears both on the terrain material's
   * rule and on the scattered layer built from it; interning both collapses them to one chunk.
   */
  const internFoliageSource = (src: any): void => {
    if (!src || typeof src !== 'object') return;
    internModelJson(src.model);
    for (const m of (src.models ?? [])) internModelJson(m);
    for (const l of (src.lods ?? [])) for (const m of (l?.models ?? [])) internModelJson(m);
  };

  /**
   * A copy of a foliage source with containers of its own down to each model object, which is all
   * internModelJson writes into. The geometry arrays are only read, so they stay shared rather than copied.
   */
  const ownFoliageSource = (src: any): any => {
    const own = (m: any) => (m && typeof m === 'object' ? { ...m } : m);
    return {
      ...src,
      ...(Array.isArray(src.models) ? { models: src.models.map(own) } : {}),
      ...(Array.isArray(src.lods)
        ? { lods: src.lods.map((l: any) => (l && typeof l === 'object' && Array.isArray(l.models) ? { ...l, models: l.models.map(own) } : l)) }
        : {}),
      ...(src.model && typeof src.model === 'object' ? { model: own(src.model) } : {}),
    };
  };

  const visit = (node: any): void => {
    if (node && typeof node === 'object') {
      internModelJson(node.model);

      // An Instanced Model embeds the model it draws, flattened into the shape of a mesh foliage rule (core
      // InstancedModelNode `prototype`), so it is interned as one: a prop placed by hand and the same mesh
      // planted as foliage share their chunks. The node serializes its LIVE prototype by reference (it treats
      // it as immutable), and when the project worker is unavailable this tree is the caller's own build
      // rather than a structured-clone copy: interning in place would strip the geometry out of the model the
      // open scene is drawing. So the prototype is swapped for a copy first, and only the copy is interned.
      const instanced = node.instancedModel;
      if (instanced && typeof instanced === 'object' && instanced.prototype && typeof instanced.prototype === 'object') {
        node.instancedModel = { ...instanced, prototype: ownFoliageSource(instanced.prototype) };
        internFoliageSource(node.instancedModel.prototype);
      }

      // An Element Model's batches are models in the same shape (`models`), held by reference the same way: interned
      // from a copy, as a foliage source's are.
      const elements = node.elementModel;
      if (elements && typeof elements === 'object' && Array.isArray(elements.models)) {
        node.elementModel = { ...elements, ...ownFoliageSource({ models: elements.models }) };
        internFoliageSource(node.elementModel);
      }

      const terrain = node.terrain;
      if (terrain) {
        for (const f of (terrain.foliage ?? [])) internFoliageSource(f);
        // Both layer formats, through the one walker unpack uses too — see utils/terrainJson.
        for (const rule of serializedTerrainFoliageRules(terrain)) internFoliageSource(rule);
        // Compressed heights/splat (publish/terrainImages.ts) move out of the JSON manifest into the
        // blob, referenced exactly like a geometry chunk.
        if (terrain.splatBytes) { terrain.splatChunk = addChunk(asBytes(terrain.splatBytes)); delete terrain.splatBytes; }
        if (terrain.heightBytes) { terrain.heightChunk = addChunk(asBytes(terrain.heightBytes)); delete terrain.heightBytes; }
        const stack = terrain.layerStack;
        if (stack?.masksBytes) { stack.masksChunk = addChunk(asBytes(stack.masksBytes)); delete stack.masksBytes; }
      }

      // Tilemap chunks, symmetric to terrain's: the deflated cell grids move into the blob, referenced
      // the same way a geometry chunk is.
      const tilemap = node.tilemap;
      if (tilemap) {
        for (const layer of (tilemap.layers ?? [])) {
          for (const chunk of (layer?.chunks ?? [])) {
            if (chunk.dataBytes) { chunk.dataChunk = addChunk(asBytes(chunk.dataBytes)); delete chunk.dataBytes; }
            if (chunk.tintBytes) { chunk.tintChunk = addChunk(asBytes(chunk.tintBytes)); delete chunk.tintBytes; }
          }
        }
      }

      for (const child of (node.children ?? [])) visit(child);
    }
  };
  // One shared geometry table across every scene — identical meshes dedupe across scenes for free.
  for (const s of Object.values<any>(data?.scenes ?? {})) visit(s?.scene);
  // Templates share that table, so a template of a mesh already placed in a scene adds no bytes at all.
  for (const t of (data?.templates ?? [])) visit(t?.node);

  // --- Textures: original compressed bytes, no base64 anywhere ----------------------------------

  // Their records keep `o`/`l` of their own (not a reference): copied in once the blob is laid out.
  const own = <T extends { o: number; l: number }>(record: T, ref: ChunkRef): T => {
    fixups.push(() => { record.o = ref.o; record.l = ref.l; });
    return record;
  };

  const textures: PackedTexture[] = [];
  for (const t of (data?.textureBytes ?? [])) {
    if (!t?.bytes || t.bytes.length === 0) continue;
    const bytes: Uint8Array = t.bytes instanceof Uint8Array ? t.bytes : new Uint8Array(t.bytes);
    const ref = addChunk(bytes);
    const ktx2 = t.mime === 'image/ktx2' && isKtx2(bytes) ? readKtx2Index(bytes) : undefined;
    textures.push(own({ id: t.id, mime: t.mime || 'image/png', config: t.config, o: 0, l: 0, ...(ktx2 ? { ktx2 } : {}) }, ref));
  }

  // --- Sounds: original compressed bytes, exactly like the textures above -------------------------

  const sounds: PackedSound[] = [];
  for (const a of (data?.soundBytes ?? [])) {
    if (!a?.bytes || a.bytes.length === 0) continue;
    const bytes: Uint8Array = a.bytes instanceof Uint8Array ? a.bytes : new Uint8Array(a.bytes);
    const ref = addChunk(bytes);
    sounds.push(own({ id: a.id, mime: a.mime || 'audio/mpeg', settings: a.settings, o: 0, l: 0 }, ref));
  }

  // --- GI Volume bakes: their .cgib bytes, aligned like every chunk (the player maps them in place) ---

  const giBakes: { id: string; o: number; l: number }[] = [];
  for (const b of (data?.giBakes ?? [])) {
    if (!b?.bytes || b.bytes.length === 0) continue;
    const bytes: Uint8Array = b.bytes instanceof Uint8Array ? b.bytes : new Uint8Array(b.bytes);
    const ref = addChunk(bytes);
    giBakes.push(own({ id: b.id, o: 0, l: 0 }, ref));
  }

  // --- Scans: each part a chunk of its own, stored as it is (already quantized, laid out for the GPU) ---------

  const scans: PackedScan[] = [];
  for (const s of (data?.scans ?? [])) {
    if (!s || !Array.isArray(s.parts)) continue;
    // The references themselves: the writer fills their offsets in when it lays the blob out.
    scans.push({ kind: s.kind, id: s.id, header: s.header, parts: s.parts.map((p: Uint8Array) => addChunk(p)) });
  }

  // --- Videos: each file one chunk, stored as it is, so the bytes in game.bin ARE the file (a <video> plays them) ---

  const videos: PackedVideo[] = [];
  for (const v of (data?.videos ?? [])) {
    if (!v?.bytes || !v.bytes.length) continue;
    const ref = addChunk(v.bytes, { kind: 'store' });
    videos.push(own({ id: v.id, mime: v.mime, o: 0, l: 0, ...(v.captions ? { captions: v.captions } : {}) }, ref));
  }

  // --- Assemble ---------------------------------------------------------------------------------

  const manifest: PackManifest = {
    format: 'cleopak',
    version: PACK_VERSION,
    contract: PLAYER_CONTRACT,
    entry: data?.entry ?? '',
    scenes: data?.scenes ?? {},
    templates: data?.templates,
    animations: data?.animations,
    modelAnimations: data?.modelAnimations,
    ...(data?.retargets ? { retargets: data.retargets } : {}),
    ...(data?.postures ? { postures: data.postures } : {}),
    ...(data?.modules ? { modules: data.modules } : {}),
    ...(data?.assets ? { assets: data.assets } : {}),
    ...(data?.shaderLibrary ? { shaders: data.shaderLibrary } : {}),
    config: data?.config,
    ...(data?.game ? { game: data.game } : {}),
    ...(data?.splash ? { splash: data.splash } : {}),
    ...(typeof data?.startupScript === 'string' && data.startupScript ? { startupScript: data.startupScript } : {}),
    geometries,
    textures,
    sounds,
    ...(giBakes.length ? { giBakes } : {}),
    ...(scans.length ? { scans } : {}),
    ...(videos.length ? { videos } : {}),
  };

  // Last line of defence before the manifest becomes text. Anything still holding a typed array —
  // a skin's inverse-bind matrices, an animation sampler, a field added later — would stringify as
  // `{"0":…}` and load back as nothing. Chunked payloads are already gone by now; what is left is small,
  // so a plain array is the right shape for it.
  plainifyBuffers(manifest);

  return { manifest, writer, finish: () => { for (const f of fixups) f(); }, counter };
}

/**
 * Two independent 32-bit hashes (FNV-1a, and a multiply-rotate mix) over `parts`, as 16 hex digits. Not
 * cryptographic: it tells two builds apart, which is all a join check needs.
 */
export function contentHashOf(...parts: Uint8Array[]): string {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (const bytes of parts) {
    for (let i = 0; i < bytes.length; i++) {
      const v = bytes[i];
      a = Math.imul(a ^ v, 0x01000193);
      b = Math.imul((b ^ v) + 0x7f4a7c15, 0x5bd1e995);
      b ^= b >>> 15;
    }
    // Each part's length too, so a byte moved from one part to the next changes the hash.
    a = Math.imul(a ^ bytes.length, 0x01000193);
    b = Math.imul(b ^ bytes.length, 0x5bd1e995);
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}
