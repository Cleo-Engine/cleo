// Publish-time packer: turn a built application-data object into ONE self-contained binary — `data.bin`.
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
import { collectUiTextureIds } from './uiTextureIds';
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
 * Version 2 is what a publish writes (packDataBinCompressed), losslessly smaller: the manifest is DEFLATEd, the
 * bulk payloads that rode inside it as number arrays and data URLs (animation samplers, skins, foliage instances,
 * thumbnails, skybox faces) move into ONE chunk, `payloads`, behind the payload markers of utils/payloads.ts
 * (their references are offsets into that chunk), and each chunk is compressed on its own (publish/chunkCodec.ts),
 * saying how on its reference. The player puts every marker back as it reads the manifest, so what the engine sees
 * is exactly what version 1 carries. Play in window writes version 2 with every chunk stored as it is
 * (packDataBinForPlay): the payloads must leave the manifest, which as one JSON string would pass the engine's
 * string limit on a project with long clips, but nothing read once from a local Blob is worth compressing.
 * Version 1 (packDataBin) is the tools' and tests'.
 *
 * Version 3 (packDataBinV3) is what a publish writes now: version 2's compression, laid out for loading a scene at a
 * time. The manifest is an INDEX: it no longer carries the bodies of the scenes, the templates, the asset table, the
 * animation clips or the shader library. Each of those is a RECORD (PackRecordRef): its JSON one chunk, its bulk
 * payloads another (an arena of its own, like version 2's one `payloads`), read when it is needed. Each scene, and the
 * boot set the application needs before any scene (templates, the asset table, faces, splash images, surface samples),
 * lists the textures, sounds and animation clips it needs (`deps`), which the player loads with it and lets go of when
 * the scene is left (player/assetResidency.ts). The chunks are laid out by who needs them (the boot set, a scene, a set
 * of scenes, one scan or video), so what one scene reads lies together.
 *
 * Version 3 comes in two forms:
 *   - INLINE: the blob region follows the index in the same file, as in versions 1 and 2 (Play in window, tests);
 *   - PACKED (`manifest.packs`): the blob region is a VIRTUAL address space laid over pack files beside data.bin,
 *     `packs/<sha256>.bin`, each at most `maxPack` bytes. A chunk's offset is into that space; `packs` says which
 *     file holds which stretch of it (player/dataBinSource.ts packedSource reads it). A chunk larger than a pack is cut
 *     across several, read back joined. A pack's bytes are its chunks' only (no offset into the address space is
 *     written in one: the records that hold such offsets are JSON chunks of a group of their own, `records`), so a
 *     publish that leaves a scene alone leaves its packs, and their names, as they were: a host and a browser that
 *     have them keep them.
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
/** The compressed layout publishes wrote before version 3 (see above). */
export const PACK_VERSION_COMPRESSED = 2;
/** The indexed layout a publish writes: records loaded as needed, inline or over pack files (see above). */
export const PACK_VERSION_PACKED = 3;
export const PACK_HEADER_BYTES = 16;
/**
 * The largest pack file a packed version 3 writes: under the 25 MiB a file every common static host takes (Cloudflare
 * Pages' limit is the lowest), and small enough that a host without byte ranges still sends only what is near.
 */
export const DEFAULT_MAX_PACK = 24 * 1024 * 1024;
/** A group of chunks smaller than this shares a pack with the other small ones (`misc`) rather than making its own. */
const MIN_GROUP_BYTES = 1024 * 1024;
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
  /**
   * An Element Model batch's vertices (src/elements/batchGeometry.ts), twelve bytes each, in place of the float
   * attributes, and where they lie. Player contract 119.
   */
  quantized?: ChunkRef;
  origin?: [number, number, number];
  size?: number;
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

/**
 * What a scene, or the boot set, needs loaded before it starts (version 3), by asset id. Scans and videos are absent:
 * they are read a part at a time while the scene runs, by whatever shows them.
 */
export interface AssetDeps {
  textures?: string[];
  sounds?: string[];
  /** Animation assets (the shared clips, `animations` below) the scene's characters play. */
  animations?: string[];
  /** GI bakes its volumes load (read with the scene, as before; listed for the layout). */
  giBakes?: string[];
}

/** A record of a version 3 pack: its JSON chunk, and the arena its payload markers point into, when it has payloads. */
export interface PackRecordRef {
  json: ChunkRef;
  payloads?: ChunkRef;
}

/** One pack file of a packed version 3 (see the layout above): where it is beside data.bin, and what it holds. */
export interface PackFile {
  /** Its path beside data.bin: `packs/<the first 20 hex digits of its SHA-256>.bin`. */
  file: string;
  /** Where its bytes start in the virtual blob. */
  start: number;
  length: number;
}

export interface PackManifest {
  format: 'cleopak';
  version: number;
  /**
   * A 64-bit fingerprint of everything the application is (manifest and every chunk), hex: equal only for the same
   * build. What a NetSync host and its players compare before a player may join (docs/design/netsync.md §6.1),
   * so neither has to hash a data.bin of tens of megabytes. Absent on packs before 2026-11-20.
   */
  contentHash?: string;
  /** See PLAYER_CONTRACT. Absent on applications published before the guard existed. */
  contract?: number;
  entry: string;
  /**
   * `render`: the scene's render settings, applied as it starts. Absent before contract 14. Version 3: `scene` is
   * absent, its JSON a record (`body`) read as the scene loads, and `deps` lists what it needs loaded.
   */
  scenes: Record<string, { name: string; scene?: any; render?: any; body?: PackRecordRef; deps?: AssetDeps }>;
  /**
   * Version 3: what the application needs before any scene, as a record (`{ templates, assets }`, read with the index)
   * and its `deps` (the templates' textures, sounds and clips; faces; splash images; surface samples). The readers put
   * `templates` and `assets` back on the manifest (player/unpack.ts readDataHeader).
   */
  boot?: { body: PackRecordRef; deps?: AssetDeps };
  /** Version 3: the shader library (`shaders` below) as one DEFLATEd JSON chunk of the boot set, read with the index. */
  shadersBody?: ChunkRef;
  /**
   * Version 3: the textures a UI image shows, across every scene and template, whose images the player keeps after
   * upload (TextureManager.setRetention); versions 1 and 2 have the scenes to find them in.
   */
  uiTextures?: string[];
  /** Packed version 3: the pack files the virtual blob region lies in, in order (see the layout above). */
  packs?: PackFile[];
  /** Baked node templates for runtime scene.instantiate. Global, like textures — not per scene. */
  templates?: { id: string; name: string; node: any }[];
  /**
   * The library's Element Models a Data Binding may name by id or name (utils/elementModelAssets.ts), each read only
   * when one first does (player/appContent.ts): `node` holds its Element Model inline (versions 1 and 2), or version 3
   * keeps it a record of its own (`body`), its geometry in packs no scene loads. Player contract 112.
   */
  elementModels?: { id: string; name: string; node?: any; body?: PackRecordRef }[];
  /**
   * Shared animation clips, ONCE for the whole application, in their source rig's space, plus which model asset
   * plays which. An asset-backed clip is absent from every serialized node; the player retargets these
   * onto each character at scene load (player/animations.ts). Both absent on older published applications. Version 3:
   * each asset's `clips`, `sourceSkin` and `poses` are a record (`body`), read when a scene or the boot set needs it.
   */
  animations?: { id: string; name: string; clips?: any[]; sourceSkin?: any; body?: PackRecordRef }[];
  modelAnimations?: Record<string, string[]>;
  /**
   * Rig retarget corrections, flattened to model id -> animation id -> overrides (see
   * buildMultiSceneAppData), as player/animations.ts reads them. Packs before 2026-11 dropped them here, so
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
   * into app.scripts.js (extractScripts), so it never carries this; the only reader is Studio's own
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
   * Who the application is (Options ▸ Project ▸ Publishing): its name, its version and its application id,
   * what an updater compares a download with what is installed by (docs/design/app-updates.md). Absent from
   * packs before 2026-11-21 and from Play in window's. No player reads it yet, so no contract bump.
   */
  app?: { name: string; version: string; appId: string };
  /**
   * How the application's loading screens look and the intro cards it starts with (Options ▸ Project ▸
   * Publishing ▸ Splash and loading), as the engine's LoadingScreen style and Splash cards, images named by texture
   * id. Only what differs from Cleo's own splash; absent when nothing does. A published page carries the same in
   * `window.CLEO_APP_INFO`, which the player prefers (its images are files the page shows before data.bin loads).
   * Player contract 59.
   */
  splash?: { style: Record<string, unknown>; cards: { image?: string; text?: string; seconds: number }[]; madeWithCleo: boolean };
  /** The startup script's module id: run as the application starts, before anything loads (contract 59). */
  startupScript?: string;
  geometries: Record<string, PackedGeometry>;
  textures: PackedTexture[];
  /** The textures cameras draw into (the engine's CameraNode.output): a size and sampling, no bytes. Player contract 120. */
  renderTextures?: { id: string; width: number; height: number; config: any }[];
  /** Absent on applications published before audio existed, which read back as applications with no sound. */
  sounds?: PackedSound[];
  /** GI Volume bakes (`.cgib`), by bake id. Absent on older applications and on applications with none. */
  giBakes?: { id: string; o: number; l: number }[];
  /**
   * The scans the scenes show (Point Clouds' octrees, Gaussian Splats' captures), by asset id: each one's header and
   * its parts, one chunk each, which the player reads one at a time while the scene runs (player/appContent.ts).
   * Player contract 95.
   */
  scans?: PackedScan[];
  /**
   * The videos the scenes play (Video and UI Video nodes, and material slots that name a video's texture), by asset
   * id: each one's file as it was imported, one chunk stored as it is, which the player plays from where it lies in
   * data.bin (player/videoSources.ts), with its captions. Player contract 107.
   */
  videos?: PackedVideo[];
  /**
   * A compressed pack's payloads (layout version 2): the one chunk every payload marker in the manifest points
   * into, read with the manifest. Absent from version 1 and when nothing was big enough to move.
   */
  payloads?: ChunkRef;
}

/** The scan kinds data.bin carries, and each one's container magic (engine pointClouds/, splats/, volumeScans/ container.ts). */
export type ScanPayloadKind = 'pointCloud' | 'splats' | 'volumeScan';
const SCAN_PAYLOAD_MAGIC: Readonly<Record<ScanPayloadKind, string>> = { pointCloud: 'CLEOPTS1', splats: 'CLEOSPL1', volumeScan: 'CLEOVOL1' };

/** A scan in data.bin: its payload's header (engine pointClouds/container.ts, splats/container.ts) and its parts. */
export interface PackedScan {
  kind: ScanPayloadKind;
  id: string;
  header: unknown;
  parts: ChunkRef[];
}

/** A video in data.bin: its file's MIME type, where it lies, and its captions (WebVTT), when it has some. */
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

/** A chunk queued on the writer: its bytes, its reference (filled in at layout), and who needs it (version 3). */
/** What a chunk's `view` becomes once {@link PackWriter.encodeAll} has its stored bytes: its source is let go of. */
const RELEASED = new Uint8Array(0);

interface QueuedChunk {
  view: ArrayBufferView;
  ref: ChunkRef;
  how: ChunkKind;
  /** `boot`, or `scene:<id>` for each scene that needs it. */
  owners: Set<string>;
  /** A group of its own, whoever needs it: `records`, or `asset:<id>` for a scan's parts or a video. */
  group?: string;
  /** Its bytes as stored (encodeAll). */
  stored?: Uint8Array;
}

/** A pack file as {@link PackWriter.layoutGroups} placed it: where it starts and how long it is, its bytes made on request. */
interface LaidPack { start: number; length: number; build: () => Uint8Array }

/**
 * The version 3 group of a chunk: its own, if it was given one; `boot` when the boot set needs it (it is read before
 * anything, so a scene that shares it gains nothing from it lying elsewhere); `scene:<id>` when one scene does;
 * `shared:<ids>` for the set of scenes that do; `misc` when nobody listed it.
 */
function groupOf(q: QueuedChunk): string {
  if (q.group) return q.group;
  if (q.owners.has('boot')) return 'boot';
  if (q.owners.size === 0) return 'misc';
  if (q.owners.size === 1) return [...q.owners][0];
  return `shared:${[...q.owners].map(o => o.replace(/^scene:/, '')).sort().join(',')}`;
}

/**
 * The blob being built: chunks queued with their references, laid out once everything is in -- raw (version 1)
 * or each compressed on its own (version 2), which is why an offset is only known at the end. A reference is
 * filled in IN PLACE, so every manifest field holding it sees its final offset, length and codec.
 */
class PackWriter {
  private readonly queue: QueuedChunk[] = [];
  private readonly byRef = new Map<ChunkRef, QueuedChunk>();
  /** Who the next chunk added belongs to (version 3's layout), unless it is given a group of its own. */
  owner: string | null = null;

  add(view: ArrayBufferView, how: ChunkKind = { kind: 'store' }, group?: string): ChunkRef {
    const ref: ChunkRef = { o: 0, l: view.byteLength };
    const q: QueuedChunk = { view, ref, how, owners: new Set(this.owner && !group ? [this.owner] : []), ...(group ? { group } : {}) };
    this.queue.push(q);
    this.byRef.set(ref, q);
    return ref;
  }

  /** Count `owner` among those who need the chunk at `ref` (a geometry another scene placed first, a texture). */
  own(ref: ChunkRef | undefined, owner: string): void {
    const q = ref && this.byRef.get(ref);
    if (q && !q.group) q.owners.add(owner);
  }

  /**
   * Every chunk compressed as its kind allows (or as it is), each reference given its codec and stored length but
   * no offset yet: what the version 3 layout places. Returns what the chunks weigh decoded.
   */
  async encodeAll(encodeChunk: ChunkEncoder): Promise<number> {
    let decodedBytes = 0;
    for (const q of this.queue) {
      const e = await encodeChunk(q.view, q.how);
      q.ref.l = e.bytes.byteLength;
      if (e.c) { q.ref.c = e.c; q.ref.u = e.u; if (e.s !== undefined) q.ref.s = e.s; }
      q.stored = e.bytes;
      decodedBytes += q.view.byteLength;
      // Only the stored bytes are laid out from here: the source goes, so a large application is not held twice.
      q.view = RELEASED;
    }
    return decodedBytes;
  }

  /**
   * Version 3's layout of the chunks {@link encodeAll} stored: in groups by who needs them (see groupOf), the
   * boot set first, then the records, the entry scene, the other scenes in `sceneOrder`, the chunks scenes share,
   * the scans and videos, and what nobody listed. With `maxPack`, the groups are cut into packs of at most that
   * many bytes (a chunk larger than one is cut across several); without, it is one blob. Sets every reference's
   * offset, into the one blob or the virtual space the packs lie in. A pack's bytes are made only when its `build` is
   * called, which lets go of the stored bytes it took: built one at a time, the packs and the chunks they are made
   * of are never all held at once.
   */
  layoutGroups(sceneOrder: readonly string[], maxPack?: number, base = 0): { blob?: Uint8Array; packs?: LaidPack[] } {
    const groups = new Map<string, QueuedChunk[]>();
    for (const q of this.queue) {
      const g = groupOf(q);
      let list = groups.get(g);
      if (!list) groups.set(g, list = []);
      list.push(q);
    }
    const rank = (g: string): [number, number, string] => {
      if (g === 'boot') return [0, 0, g];
      if (g === 'records') return [1, 0, g];
      if (g.startsWith('scene:')) { const i = sceneOrder.indexOf(g.slice(6)); return [2, i < 0 ? sceneOrder.length : i, g]; }
      if (g.startsWith('shared:')) return [3, 0, g];
      if (g.startsWith('asset:')) return [4, 0, ''];
      return [5, 0, g];
    };
    const order = [...groups.keys()].sort((a, b) => {
      const x = rank(a), y = rank(b);
      return x[0] - y[0] || x[1] - y[1] || x[2].localeCompare(y[2]);
    });
    // Small scene and shared groups ride together, so a project of many small scenes is not as many small files.
    const misc: QueuedChunk[] = [];
    const placed: QueuedChunk[][] = [];
    for (const g of order) {
      const list = groups.get(g)!;
      const size = list.reduce((n, q) => n + align4(q.stored!.byteLength), 0);
      if (maxPack && (g.startsWith('scene:') || g.startsWith('shared:') || g === 'misc') && size < MIN_GROUP_BYTES) misc.push(...list);
      else placed.push(list);
    }
    if (misc.length) placed.push(misc);

    if (!maxPack) {
      // `base`: where this blob starts in the one the reader sees (the records follow everything else).
      let length = 0;
      for (const list of placed) for (const q of list) { q.ref.o = base + length; length = align4(length + q.stored!.byteLength); }
      const blob = new Uint8Array(length);
      for (const list of placed) for (const q of list) blob.set(q.stored!, q.ref.o - base);
      return { blob };
    }

    // Packs: each group starts a pack of its own, filled in order until the next chunk would not fit.
    const packs: { start: number; parts: QueuedChunk[]; length: number }[] = [];
    let cursor = base;
    const open = (): { start: number; parts: QueuedChunk[]; length: number } => {
      const pack = { start: cursor, parts: [], length: 0 };
      packs.push(pack);
      return pack;
    };
    const close = (pack: { start: number; length: number }) => { cursor = (pack.start + pack.length + 7) & ~7; };
    for (const list of placed) {
      let pack: ReturnType<typeof open> | null = null;
      for (const q of list) {
        const size = q.stored!.byteLength;
        if (size > maxPack) {
          // Cut across packs of exactly maxPack bytes (the last holds the rest), one after another with no gap, so the
          // chunk is one run of the virtual space.
          if (pack) { close(pack); pack = null; }
          q.ref.o = cursor;
          for (let at = 0; at < size; at += maxPack) {
            const piece = { start: cursor + at, parts: [], length: Math.min(maxPack, size - at), piece: { q, at } };
            packs.push(piece as any);
          }
          cursor = (q.ref.o + size + 7) & ~7;
          continue;
        }
        if (pack && align4(pack.length) + size > maxPack) { close(pack); pack = null; }
        if (!pack) pack = open();
        const at = align4(pack.length);
        q.ref.o = pack.start + at;
        pack.parts.push(q);
        pack.length = at + size;
      }
      if (pack) { close(pack); pack = null; }
    }
    return {
      packs: packs.map(p => {
        const piece = (p as any).piece as { q: QueuedChunk; at: number } | undefined;
        if (piece) {
          // A piece of a chunk larger than a pack: a buffer of its own (handed on whole, never as a view of the chunk),
          // and the chunk let go of once its last piece is made.
          return {
            start: p.start, length: p.length,
            build: () => {
              const stored = piece.q.stored!;
              const bytes = stored.slice(piece.at, piece.at + p.length);
              if (piece.at + p.length >= stored.byteLength) piece.q.stored = undefined;
              return bytes;
            },
          };
        }
        return {
          start: p.start, length: p.length,
          build: () => {
            const bytes = new Uint8Array(p.length);
            for (const q of p.parts) { bytes.set(q.stored!, q.ref.o - p.start); q.stored = undefined; }
            return bytes;
          },
        };
      }),
    };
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
  quantized?: { vertices: Uint8Array; origin: [number, number, number]; size: number };
}

function sameGeometry(a: GeoArrays, b: GeoArrays): boolean {
  const eq = (x?: ArrayLike<number>, y?: ArrayLike<number>): boolean => {
    if (!x || !y) return !x?.length && !y?.length;
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
    return true;
  };
  for (const name of ATTRS) if (!eq(a.attrs[name], b.attrs[name])) return false;
  if (!eq(a.quantized?.vertices, b.quantized?.vertices) || a.quantized?.size !== b.quantized?.size || !eq(a.quantized?.origin, b.quantized?.origin)) return false;
  if ((a.indices?.BYTES_PER_ELEMENT ?? 0) !== (b.indices?.BYTES_PER_ELEMENT ?? 0)) return false;
  return eq(a.indices, b.indices);
}

/**
 * Pack a built application-data object into a `data.bin` buffer.
 * `data` is MUTATED: each `model.geometry` is replaced by a `model.geometryRef` into the manifest's
 * geometry table. Safe because the caller sends the object into the worker by structured clone.
 */
export function packDataBin(data: any): { buffer: ArrayBuffer; stats: PackStats } {
  const { manifest, writer, finish, counter } = assemble(data);
  const blobBytes = writer.layoutRaw();
  finish();
  return writeContainer(manifest, blobBytes, new TextEncoder().encode(JSON.stringify(withHash(manifest, blobBytes))),
                        PACK_VERSION, counter);
}

/**
 * Pack `data` as a COMPRESSED `data.bin` (version 2, see the layout above): what a publish writes. Lossless: the
 * player gets back exactly the manifest and the chunks {@link packDataBin} would have written. Mutates `data` as
 * packDataBin does. `encode` is chunkCodec.ts's encodeChunk (see the import above for why it is passed in).
 */
export async function packDataBinCompressed(data: any, encode: ChunkEncoder): Promise<{ buffer: ArrayBuffer; stats: PackStats }> {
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
/** The encoder that compresses nothing: for packs made where meshoptimizer's encoder is not at hand (tools, the host). */
export const storeChunks: ChunkEncoder = storeChunk;

/**
 * Pack `data` for Play in window: version 2 (see the layout above), its chunks stored as they are. The payloads
 * leave the manifest as they do in a publish: written as JSON, a project's clips alone can pass the engine's limit on
 * one string (about 537 million characters; a float is about 20 of them). Mutates `data` as packDataBin does.
 */
export function packDataBinForPlay(data: any): Promise<{ buffer: ArrayBuffer; stats: PackStats }> {
  return packDataBinCompressed(data, storeChunk);
}

/** What {@link packDataBinV3} writes: data.bin, and in its packed form the pack files beside it. */
export interface PackedData {
  /** data.bin: the index alone (packed), or the index and the blob after it (inline). */
  buffer: ArrayBuffer;
  /** The pack files, each by its path beside data.bin (`packs/<hash>.bin`); empty for an inline pack. */
  packs: { file: string; bytes: Uint8Array }[];
  stats: PackStats;
}

/**
 * Pack `data` as version 3 (see the layout above): what a publish writes. `data.deps` says what each scene and the
 * boot set need (buildMultiSceneAppData), which decides where every chunk lies; `maxPack` (default
 * {@link DEFAULT_MAX_PACK}) the largest pack file, or `false` for the inline form, one file. `encode` is chunkCodec.ts's
 * encodeChunk, or one that stores every chunk as it is (Play in window). Mutates `data` as packDataBin does.
 */
export async function packDataBinV3(data: any, encode: ChunkEncoder, options: { maxPack?: number | false } = {}): Promise<PackedData> {
  loadEverythingWithoutDeps(data);
  await readScanParts(data);
  await readVideoBytes(data);
  const maxPack = options.maxPack === false ? undefined : (options.maxPack ?? DEFAULT_MAX_PACK);
  const { manifest, writer, finish, counter } = assemble(data);
  manifest.version = PACK_VERSION_PACKED;
  // The scans' parts and the videos' bytes were read for this pack alone (readScanParts, readVideoBytes): the queue
  // holds them now, and lets go of each once it is stored, then once it is in its pack.
  for (const s of (data?.scans ?? [])) if (s) s.parts = [];
  for (const v of (data?.videos ?? [])) if (v) v.bytes = undefined;
  const deps = data?.deps as { boot?: AssetDeps; scenes?: Record<string, AssetDeps> } | undefined;
  const animationOwners = ownersOfDeps(deps);

  // The records: each one's payloads first, an arena chunk of its owners' (bytes no offset is written in), its JSON
  // after everything else is laid out, since it holds the offsets of the chunks it names (a landscape's heights, a
  // skinned model's bone data). The JSON chunks form the `records` group, after all the rest.
  const records: { root: unknown; payloads?: ChunkRef; set: (ref: PackRecordRef) => void }[] = [];
  const record = async (root: unknown, owners: readonly string[], set: (ref: PackRecordRef) => void): Promise<void> => {
    const arena = new PayloadArena();
    await packPayloads([root], payloadSink(arena));
    let payloads: ChunkRef | undefined;
    if (arena.length) {
      payloads = writer.add(arena.bytes(), { kind: 'bytes' });
      for (const owner of owners) writer.own(payloads, owner);
    }
    records.push({ root, payloads, set });
  };

  for (const [id, entry] of Object.entries(manifest.scenes)) {
    const { scene, ...rest } = entry;
    const indexed: PackManifest['scenes'][string] = { ...rest, ...(deps?.scenes?.[id] ? { deps: deps.scenes[id] } : {}) };
    manifest.scenes[id] = indexed;
    await record(scene, [`scene:${id}`], body => { indexed.body = body; });
  }
  // The boot set's record: the templates and the asset table, which the player installs before any scene.
  const boot: NonNullable<PackManifest['boot']> = { body: { json: { o: 0, l: 0 } }, ...(deps?.boot ? { deps: deps.boot } : {}) };
  manifest.boot = boot;
  await record({ templates: manifest.templates ?? [], ...(manifest.assets ? { assets: manifest.assets } : {}) }, ['boot'],
               body => { boot.body = body; });
  delete manifest.templates;
  delete manifest.assets;
  // Each Element Model a binding may name a record of its own, laid out with its geometry, which no scene loads.
  if (manifest.elementModels) {
    const elementModels: NonNullable<PackManifest['elementModels']> = [];
    for (const e of manifest.elementModels) {
      const indexed: NonNullable<PackManifest['elementModels']>[number] = { id: e.id, name: e.name };
      elementModels.push(indexed);
      await record(e.node, [`elementModel:${e.id}`], body => { indexed.body = body; });
    }
    manifest.elementModels = elementModels;
  }
  // Each animation asset's clips a record of its own, laid out with the scenes (or the boot set) that play it.
  if (manifest.animations) {
    const animations: NonNullable<PackManifest['animations']> = [];
    for (const a of manifest.animations) {
      const { id, name, ...rest } = a;
      const indexed: NonNullable<PackManifest['animations']>[number] = { id, name };
      animations.push(indexed);
      await record(rest, [...(animationOwners.get(`animations:${id}`) ?? [])], body => { indexed.body = body; });
    }
    manifest.animations = animations;
  }
  if (manifest.shaders) {
    manifest.shadersBody = writer.add(new TextEncoder().encode(JSON.stringify(manifest.shaders)), { kind: 'bytes' });
    writer.own(manifest.shadersBody, 'boot');
    delete manifest.shaders;
  }
  if (Array.isArray(data?.uiTextures) && data.uiTextures.length) manifest.uiTextures = [...data.uiTextures];

  let decodedBytes = await writer.encodeAll(encode);
  const sceneOrder = [manifest.entry, ...Object.keys(manifest.scenes).filter(id => id !== manifest.entry)];
  const first = writer.layoutGroups(sceneOrder, maxPack);
  finish();
  // Every chunk has its offset now, so the records can be written, after it all.
  const tail = new PackWriter();
  for (const r of records) {
    const json = tail.add(new TextEncoder().encode(JSON.stringify(r.root)), { kind: 'bytes' }, 'records');
    r.set(r.payloads ? { json, payloads: r.payloads } : { json });
  }
  decodedBytes += await tail.encodeAll(encode);
  const end = first.blob ? first.blob.byteLength : (first.packs ?? []).reduce((n, p) => Math.max(n, p.start + p.length), 0);
  const second = tail.layoutGroups([], maxPack, (end + 7) & ~7);
  const laid = maxPack
    ? { packs: [...(first.packs ?? []), ...(second.packs ?? [])] }
    : { blob: joinBlobs(first.blob!, second.blob!, (end + 7) & ~7) };

  let packs: { file: string; bytes: Uint8Array }[] = [];
  let blob: Uint8Array = new Uint8Array(0);
  if (laid.packs) {
    // One pack at a time: each built, named by its hash, and kept, while the chunks it took are let go of.
    const list: { file: string; bytes: Uint8Array; start: number }[] = [];
    for (const p of laid.packs) {
      const bytes = p.build();
      list.push({ file: `packs/${await sha256Hex20(bytes)}.bin`, bytes, start: p.start });
    }
    manifest.packs = list.map(p => ({ file: p.file, start: p.start, length: p.bytes.byteLength }));
    // Two packs with the same bytes are one file (and one download).
    const unique = new Map<string, Uint8Array>();
    for (const p of list) unique.set(p.file, p.bytes);
    packs = [...unique].map(([file, bytes]) => ({ file, bytes }));
  } else {
    blob = laid.blob!;
  }

  // The fingerprint (see PackManifest.contentHash). Packed: the index alone, which names every pack by the hash of its
  // bytes. Inline: the index and the blob, as before.
  const indexJson = new TextEncoder().encode(JSON.stringify(manifest));
  manifest.contentHash = laid.packs ? contentHashOf(indexJson) : contentHashOf(indexJson, blob);
  const json = new TextEncoder().encode(JSON.stringify(manifest));
  const out = writeContainer(manifest, blob, await deflateBytes(json), PACK_VERSION_PACKED, counter);
  out.stats.decodedBytes = decodedBytes + json.byteLength;
  out.stats.bytes = out.buffer.byteLength + packs.reduce((n, p) => n + p.bytes.byteLength, 0);
  return { ...out, packs };
}

/** Pack `data` for Play in window as version 3 inline, its chunks stored as they are (see packDataBinForPlay). */
export async function packDataBinV3ForPlay(data: any): Promise<{ buffer: ArrayBuffer; stats: PackStats }> {
  const { buffer, stats } = await packDataBinV3(data, storeChunk, { maxPack: false });
  return { buffer, stats };
}

/** `a`, then `b` from byte `at` of the result (zero between). */
function joinBlobs(a: Uint8Array, b: Uint8Array, at: number): Uint8Array {
  const out = new Uint8Array(at + b.byteLength);
  out.set(a, 0);
  out.set(b, at);
  return out;
}

/** The sink payloads go to in a compressed pack: an arena of their own, as {@link packDataBinCompressed}'s. */
function payloadSink(arena: PayloadArena): PayloadSink<ChunkRef> {
  return {
    minBytes: PAYLOAD_MIN_BYTES,
    deflate: false,
    add(view, extra) {
      const ref = arena.add(view);
      if (extra) Object.assign(ref, extra);
      return ref;
    },
    geometry: (record: GeometryRecord<ChunkRef>) => record,
  };
}

/**
 * Data that does not say what each scene needs (no `deps`: projectAppData's, which the NetSync host's example builds
 * and tests pack) is packed to load everything at start, as the player reads a version 1 or 2 manifest
 * (unpack.ts normalizeLegacy): a boot set that needs every texture, sound, clip and bake. Without it the player would
 * hold nothing and fetch every asset late. The textures UI images show are collected here too, while the scenes'
 * bodies are still in `data`: version 3 moves them into records, where the player cannot look for them.
 */
function loadEverythingWithoutDeps(data: any): void {
  if (!data || typeof data !== 'object') return;
  if (!data.deps) {
    const ids = (list: unknown): string[] => (Array.isArray(list) ? list : [])
      .map((x: any) => x?.id).filter((id: unknown): id is string => typeof id === 'string' && !!id);
    data.deps = {
      boot: { textures: ids(data.textureBytes), sounds: ids(data.soundBytes), animations: ids(data.animations), giBakes: ids(data.giBakes) },
      scenes: {},
    };
  }
  if (!data.uiTextures) {
    const ui = new Set<string>();
    for (const entry of Object.values<any>(data.scenes ?? {})) collectUiTextureIds(entry?.scene, ui);
    for (const t of (data.templates ?? [])) collectUiTextureIds(t?.node, ui);
    if (ui.size) data.uiTextures = [...ui];
  }
}

/** `owner` sets by `<kind>:<id>` from version 3's deps: `boot`, and `scene:<id>` for each scene listing it. */
function ownersOfDeps(deps: { boot?: AssetDeps; scenes?: Record<string, AssetDeps> } | undefined): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const add = (owner: string, d: AssetDeps | undefined) => {
    for (const kind of ['textures', 'sounds', 'animations', 'giBakes'] as const) {
      for (const id of d?.[kind] ?? []) {
        const key = `${kind}:${id}`;
        let set = out.get(key);
        if (!set) out.set(key, set = new Set());
        set.add(owner);
      }
    }
  };
  add('boot', deps?.boot);
  for (const [id, d] of Object.entries(deps?.scenes ?? {})) add(`scene:${id}`, d);
  return out;
}

/** Every chunk a packed geometry's attributes and indices are. */
function geometryRefs(g: PackedGeometry | undefined): ChunkRef[] {
  if (!g) return [];
  const out: ChunkRef[] = [];
  for (const name of ATTRS) if (g[name]) out.push(g[name]!);
  if (g.quantized) out.push(g.quantized);
  if (g.indices) out.push(g.indices);
  return out;
}

/** The first 20 hex digits of `bytes`' SHA-256: a pack file's name. */
async function sha256Hex20(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource));
  let hex = '';
  for (let i = 0; i < 10; i++) hex += digest[i].toString(16).padStart(2, '0');
  return hex;
}

/** The parts of a manifest whose payloads a compressed pack moves into its `payloads` chunk; unpack.ts restores them. */
export const PAYLOAD_ROOTS = (m: PackManifest): unknown[] => [m.scenes, m.templates, m.animations, m.assets, m.elementModels];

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
  const addChunk = (view: ArrayBufferView, how?: ChunkKind, group?: string): ChunkRef => writer.add(view, how, group);
  const fixups: (() => void)[] = [];
  // Who needs each texture, sound, clip and bake (version 3's `deps`, absent otherwise): their chunks are laid out
  // with those scenes, or with the boot set.
  const depOwners = ownersOfDeps(data?.deps);
  const ownByDeps = (ref: ChunkRef, kind: keyof AssetDeps, id: string): void => {
    for (const owner of depOwners.get(`${kind}:${id}`) ?? []) writer.own(ref, owner);
  };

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
    if (raw.quantized instanceof Uint8Array && raw.quantized.length > 0) {
      arrays.quantized = { vertices: raw.quantized, origin: raw.origin, size: raw.size };
      h = hashBytes(h, raw.quantized);
    }
    if (raw.indices && raw.indices.length > 0) {
      arrays.indices = toIndexArray(raw.indices);
      h = hashBytes(h, arrays.indices);
    }

    // A hash collision would ship a mesh drawn with another mesh's vertices, so compare exactly within
    // the bucket.
    const bucket = buckets.get(h);
    if (bucket) {
      for (const candidate of bucket) {
        if (!sameGeometry(candidate.arrays, arrays)) continue;
        // Placed again, by another scene or a template: its chunks are needed there too.
        if (writer.owner) for (const ref of geometryRefs(geometries[candidate.id])) writer.own(ref, writer.owner);
        return candidate.id;
      }
    }

    const id = `g${counter++}`;
    const packed: PackedGeometry = {};
    for (const name of ATTRS) {
      const floats = arrays.attrs[name];
      if (floats) packed[name] = addChunk(floats, { kind: 'vertices', stride: ATTR_STRIDE[name] * 4 });
    }
    if (arrays.quantized) {
      const { vertices, origin, size } = arrays.quantized;
      packed.quantized = addChunk(vertices, { kind: 'vertices', stride: 12 });
      packed.origin = origin;
      packed.size = size;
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
  // One shared geometry table across every scene — identical meshes dedupe across scenes for free. Each scene's chunks
  // are its own (version 3 lays them out with it), and a mesh two scenes place is both's.
  for (const [id, s] of Object.entries<any>(data?.scenes ?? {})) { writer.owner = `scene:${id}`; visit(s?.scene); }
  // Templates share that table, so a template of a mesh already placed in a scene adds no bytes at all. A script may
  // instantiate one in any scene, so what they hold is the boot set's.
  writer.owner = 'boot';
  for (const t of (data?.templates ?? [])) visit(t?.node);
  // An Element Model a binding may name: its geometry its own, read only when one does (a model a scene places too is
  // that scene's as well).
  for (const e of (data?.elementModels ?? [])) { writer.owner = `elementModel:${e?.id}`; visit(e?.node); }
  writer.owner = null;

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
    ownByDeps(ref, 'textures', t.id);
    const ktx2 = t.mime === 'image/ktx2' && isKtx2(bytes) ? readKtx2Index(bytes) : undefined;
    textures.push(own({ id: t.id, mime: t.mime || 'image/png', config: t.config, o: 0, l: 0, ...(ktx2 ? { ktx2 } : {}) }, ref));
  }

  // --- Sounds: original compressed bytes, exactly like the textures above -------------------------

  const sounds: PackedSound[] = [];
  for (const a of (data?.soundBytes ?? [])) {
    if (!a?.bytes || a.bytes.length === 0) continue;
    const bytes: Uint8Array = a.bytes instanceof Uint8Array ? a.bytes : new Uint8Array(a.bytes);
    const ref = addChunk(bytes);
    ownByDeps(ref, 'sounds', a.id);
    sounds.push(own({ id: a.id, mime: a.mime || 'audio/mpeg', settings: a.settings, o: 0, l: 0 }, ref));
  }

  // --- GI Volume bakes: their .cgib bytes, aligned like every chunk (the player maps them in place) ---

  const giBakes: { id: string; o: number; l: number }[] = [];
  for (const b of (data?.giBakes ?? [])) {
    if (!b?.bytes || b.bytes.length === 0) continue;
    const bytes: Uint8Array = b.bytes instanceof Uint8Array ? b.bytes : new Uint8Array(b.bytes);
    const ref = addChunk(bytes);
    ownByDeps(ref, 'giBakes', b.id);
    giBakes.push(own({ id: b.id, o: 0, l: 0 }, ref));
  }

  // --- Scans: each part a chunk of its own, stored as it is (already quantized, laid out for the GPU) ---------

  const scans: PackedScan[] = [];
  for (const s of (data?.scans ?? [])) {
    if (!s || !Array.isArray(s.parts)) continue;
    // The references themselves: the writer fills their offsets in when it lays the blob out.
    // A group of its own: a scan is read a part at a time while it shows, whichever scene that is.
    scans.push({ kind: s.kind, id: s.id, header: s.header, parts: s.parts.map((p: Uint8Array) => addChunk(p, undefined, `asset:${s.id}`)) });
  }

  // --- Videos: each file one chunk, stored as it is, so the bytes in data.bin ARE the file (a <video> plays them) ---

  const videos: PackedVideo[] = [];
  for (const v of (data?.videos ?? [])) {
    if (!v?.bytes || !v.bytes.length) continue;
    const ref = addChunk(v.bytes, { kind: 'store' }, `asset:${v.id}`);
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
    ...(Array.isArray(data?.elementModels) && data.elementModels.length ? { elementModels: data.elementModels } : {}),
    animations: data?.animations,
    modelAnimations: data?.modelAnimations,
    ...(data?.retargets ? { retargets: data.retargets } : {}),
    ...(data?.postures ? { postures: data.postures } : {}),
    ...(data?.modules ? { modules: data.modules } : {}),
    ...(data?.assets ? { assets: data.assets } : {}),
    ...(data?.shaderLibrary ? { shaders: data.shaderLibrary } : {}),
    config: data?.config,
    ...(data?.app ? { app: data.app } : {}),
    ...(data?.splash ? { splash: data.splash } : {}),
    ...(typeof data?.startupScript === 'string' && data.startupScript ? { startupScript: data.startupScript } : {}),
    geometries,
    textures,
    ...(data?.renderTextures?.length ? { renderTextures: data.renderTextures } : {}),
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
