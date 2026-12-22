// Reader for the `data.bin` container written by features/publish/pack.ts; see that file for the byte
// layout. Two ways in:
//   - a running application reads it by range (dataBinSource.ts): readDataHeader at boot, then readChunkSet for each
//     scene's chunks (collectSceneRefs names them), so the file itself is never held;
//   - unpackDataBin over the whole file in one buffer, every numeric array a VIEW onto it (tests, tools).
// The inflate* functions put a scene's arrays back into its JSON from either.
//
// Version 3 (pack.ts) keeps the bodies of its scenes, templates and animation clips in records read when needed
// (readSceneJson, loadAnimationAssets), and its packed form keeps the blob in pack files beside data.bin, which the
// caller opens (readDataHeader's `openPacks`). Versions 1 and 2 are read into the same shape: every scene inline, and
// a boot set that needs every texture, sound and clip (normalizeLegacy), so one player reads them all.
// Kept free of DOM and engine imports so it can be unit-tested against the packer under vitest.

import { PACK_MAGIC, PACK_HEADER_BYTES, PACK_VERSION, PACK_VERSION_COMPRESSED, PACK_VERSION_PACKED, PAYLOAD_ROOTS, ATTRS } from '../features/publish/pack';
import type { AssetDeps, PackFile, PackManifest, PackRecordRef, PackedTexture, PackedSound } from '../features/publish/pack';
import { ChunkReader, align4, isChunkRef, type ChunkRef } from '@cleo/app-kit/utils/chunkBlob';
import { serializedTerrainFoliageRules } from '../utils/terrainJson';
import { inflatePayloads, type GeometryRecord, type PayloadSource } from '../utils/payloads';
import { PROBE_BYTES, type DataBinSource } from './dataBinSource';
import { decodeChunk, inflate } from './chunkDecode';

/** The shape Model.parse reads out of `model.geometry`. */
export interface GeometryArrays {
  positions?: Float32Array;
  normals?: Float32Array;
  tangents?: Float32Array;
  bitangents?: Float32Array;
  texCoords?: Float32Array;
  /** The lightmap uv set, on a mesh that has one (Geometry.lightmapUVs). */
  lightmapUVs?: Float32Array;
  indices?: Uint16Array | Uint32Array;
  /** An Element Model batch's vertices in place of the attributes, and where they lie (pack.ts PackedGeometry). */
  quantized?: Uint8Array;
  origin?: [number, number, number];
  size?: number;
}

export interface UnpackedTexture {
  id: string;
  bytes: Uint8Array;
  mime: string;
  config: any;
}

export interface UnpackedSound {
  id: string;
  bytes: Uint8Array;
  mime: string;
  /** The authored SoundSettings, applied when the sample is registered. */
  settings: any;
}

/** How the inflate functions reach a chunk's bytes: the whole-file reader, or one scene's chunk set. */
export interface ChunkLookup {
  /** Geometry arrays for a `model.geometryRef`, or undefined if the ref is unknown. */
  geometryFor(ref: string): GeometryArrays | undefined;
  /** Raw bytes of a blob chunk (terrain splat/height payloads), bounds-checked. */
  chunkBytes(chunk: { o: number; l: number } | undefined): Uint8Array | undefined;
  /** Floats of a blob chunk (a skinned model's per-vertex bone data), bounds-checked. */
  chunkFloats(chunk: { o: number; l: number } | undefined): Float32Array | undefined;
}

export interface UnpackedData extends ChunkLookup {
  manifest: PackManifest;
  textures: UnpackedTexture[];
  /** Empty for an application published before audio existed, or one with no Sound nodes. */
  sounds: UnpackedSound[];
  /** GI Volume bakes by id (views into data.bin). Empty for an application with none. */
  giBakes: { id: string; bytes: Uint8Array }[];
}

/** What a running application knows of its data.bin before reading any chunk. */
export interface DataHeader {
  manifest: PackManifest;
  /** Where the blob region starts in {@link source}: chunk refs are relative to it. */
  blobStart: number;
  /** The file's length in bytes (packed version 3: the virtual blob's, which {@link source} reads). */
  size: number;
  /**
   * Where the application's chunks are read from: the source data.bin was read from, or (packed version 3) the
   * source over its pack files that `openPacks` gave.
   */
  source: DataBinSource;
}

/** Check the fixed header (the first {@link PACK_HEADER_BYTES}); the manifest's stored length and the layout version. */
export function readHeaderPrefix(bytes: Uint8Array): { manifestLength: number; version: number } {
  if (bytes.byteLength < PACK_HEADER_BYTES) throw new Error('data.bin is truncated (no header)');

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let magic = '';
  for (let i = 0; i < PACK_MAGIC.length; i++) magic += String.fromCharCode(view.getUint8(i));
  if (magic !== PACK_MAGIC) throw new Error(`Not a Cleo data.bin (magic "${magic}")`);

  const version = view.getUint32(8, true);
  if (version !== PACK_VERSION && version !== PACK_VERSION_COMPRESSED && version !== PACK_VERSION_PACKED)
    throw new Error(`Unsupported application pack version ${version}`);

  return { manifestLength: view.getUint32(12, true), version };
}

/** The manifest's UTF-8 JSON. */
export function parseManifest(bytes: Uint8Array): PackManifest {
  return JSON.parse(new TextDecoder().decode(bytes)) as PackManifest;
}

function readHeader(buffer: ArrayBuffer): { manifest: PackManifest; blobStart: number } {
  const { manifestLength, version } = readHeaderPrefix(new Uint8Array(buffer, 0, Math.min(buffer.byteLength, PACK_HEADER_BYTES)));
  // Synchronous: a compressed pack is read through readDataHeader, which can wait for its DEFLATE.
  if (version !== PACK_VERSION) throw new Error('A compressed data.bin is read with readDataHeader/readChunkSet, not unpackDataBin');
  const manifestEnd = PACK_HEADER_BYTES + manifestLength;
  if (manifestEnd > buffer.byteLength) throw new Error('data.bin is truncated (manifest)');
  return { manifest: parseManifest(new Uint8Array(buffer, PACK_HEADER_BYTES, manifestLength)), blobStart: align4(manifestEnd) };
}

/** How {@link readDataHeader} reaches a packed version 3's pack files: a source over them, given the index's list. */
export type PackOpener = (packs: readonly PackFile[]) => DataBinSource;

/**
 * The header and manifest of the data.bin `source` reads. `prefix` is the file's first bytes when the page
 * already has them (the probe of dataBinSource.openDataBin); only what it lacks is read. A version 3 data.bin's boot
 * record (its templates and asset table) and shader library are read too, and put on the manifest as versions 1 and
 * 2 carry them; a packed one's chunks are read through `options.openPacks`, which it then needs.
 */
export async function readDataHeader(source: DataBinSource, prefix?: Uint8Array | null, options: {
  openPacks?: PackOpener;
  /** The index alone (its config, its scene table): nothing else is read, and no pack opened. */
  indexOnly?: boolean;
} = {}): Promise<DataHeader> {
  const head = prefix && prefix.byteLength >= PACK_HEADER_BYTES
    ? prefix
    : await source.read(0, Math.min(source.size, PROBE_BYTES));
  const { manifestLength, version } = readHeaderPrefix(head);
  const manifestEnd = PACK_HEADER_BYTES + manifestLength;
  if (manifestEnd > source.size) throw new Error('data.bin is truncated (manifest)');
  const stored = head.byteLength >= manifestEnd
    ? head.subarray(PACK_HEADER_BYTES, manifestEnd)
    : await source.read(PACK_HEADER_BYTES, manifestLength);
  const blobStart = align4(manifestEnd);
  if (version === PACK_VERSION) {
    const manifest = parseManifest(stored);
    normalizeLegacy(manifest);
    return { manifest, blobStart, size: source.size, source };
  }
  const manifest = parseManifest(await inflate(stored));
  if (version === PACK_VERSION_COMPRESSED) {
    // A compressed pack: its manifest DEFLATEd, and its bulk payloads in one chunk behind markers, read and put back
    // here so everything after sees exactly the manifest an uncompressed pack carries.
    await restoreManifestPayloads(manifest, source, blobStart);
    normalizeLegacy(manifest);
    return { manifest, blobStart, size: source.size, source };
  }
  if (options.indexOnly) return { manifest, blobStart, size: source.size, source };
  // Version 3: the blob after the index, or the packs.
  let header: DataHeader;
  if (manifest.packs) {
    if (!options.openPacks) throw new Error('This data.bin keeps its data in pack files (packs/), which this reader cannot open.');
    const blob = options.openPacks(manifest.packs);
    header = { manifest, blobStart: 0, size: blob.size, source: blob };
  } else {
    header = { manifest, blobStart, size: source.size, source };
  }
  // The boot record and the shaders, which everything after reads from the manifest as versions 1 and 2 keep them.
  const [boot, shaders] = await Promise.all([
    manifest.boot ? readRecord(header, manifest.boot.body) : Promise.resolve(null),
    manifest.shadersBody ? readJsonChunk(header, manifest.shadersBody) : Promise.resolve(null),
  ]);
  if (boot) {
    manifest.templates = boot.templates ?? [];
    if (boot.assets) manifest.assets = boot.assets;
  }
  if (shaders) manifest.shaders = shaders;
  return header;
}

/**
 * A version 1 or 2 manifest in version 3's shape: its scenes stay inline (`scene`), and its boot set needs every
 * texture, sound and clip, which is what those versions loaded before any scene.
 */
function normalizeLegacy(manifest: PackManifest): void {
  if (manifest.boot) return;
  const deps: AssetDeps = {
    textures: (manifest.textures ?? []).map(t => t.id),
    sounds: (manifest.sounds ?? []).map(s => s.id),
    animations: (manifest.animations ?? []).map(a => a.id),
  };
  (manifest as any).boot = { deps };
}

/** A record (pack.ts PackRecordRef) read and put back together: its JSON with every payload its markers name. */
export async function readRecord(header: DataHeader, ref: PackRecordRef): Promise<any> {
  const refs = ref.payloads ? [ref.json, ref.payloads] : [ref.json];
  const stored = await header.source.readMany(refs.map(r => ({ o: header.blobStart + r.o, l: r.l })));
  const [json, arena] = await Promise.all(refs.map((r, i) => decodeChunk(stored[i], r)));
  const root = JSON.parse(new TextDecoder().decode(json));
  if (arena) await inflatePayloads([root], payloadSourceOf(arena.byteOffset % 8 === 0 ? arena : arena.slice()));
  return root;
}

/** A JSON chunk (version 3's shader library) read and parsed. */
async function readJsonChunk(header: DataHeader, ref: ChunkRef): Promise<any> {
  const bytes = await decodeChunk(await header.source.read(header.blobStart + ref.o, ref.l), ref);
  return JSON.parse(new TextDecoder().decode(bytes));
}

/**
 * Scene `id`'s JSON, a fresh copy for one build: a version 3 scene's read from its record, an older one's copied out
 * of the manifest. Undefined when the application has no such scene.
 */
export async function readSceneJson(header: DataHeader, id: string): Promise<any | undefined> {
  const entry = header.manifest.scenes?.[id];
  if (!entry) return undefined;
  if (entry.scene !== undefined) return structuredClone(entry.scene);
  if (!entry.body) return undefined;
  return readRecord(header, entry.body);
}

/** What scene `id` needs loaded before it starts (version 3), or nothing (versions 1 and 2: the boot set has it all). */
export function sceneDeps(header: DataHeader, id: string): AssetDeps {
  return header.manifest.scenes?.[id]?.deps ?? {};
}

/** What the application needs before any scene. */
export function bootDeps(header: DataHeader): AssetDeps {
  return header.manifest.boot?.deps ?? {};
}

/**
 * Read the clips of the animation assets `ids` (version 3 keeps each a record) onto their manifest entries, where the
 * player's animations.ts finds them. Versions 1 and 2 carry them inline already; an asset read before is not read
 * again.
 */
export async function loadAnimationAssets(header: DataHeader, ids: Iterable<string>): Promise<void> {
  const wanted = new Set(ids);
  const entries = (header.manifest.animations ?? []).filter(a => wanted.has(a.id) && a.body && !a.clips);
  await Promise.all(entries.map(async a => {
    const body = await readRecord(header, a.body!);
    // The manifest entry gains its clips, skin and poses again; `id` and `name` stay as the index has them.
    Object.assign(a, body, { id: a.id, name: a.name });
  }));
}

/** Let go of the clips of the animation assets `ids` that a record can read again (version 3); the rest stay. */
export function releaseAnimationAssets(header: DataHeader, ids: Iterable<string>): void {
  const gone = new Set(ids);
  for (const a of header.manifest.animations ?? []) {
    if (!gone.has(a.id) || !a.body) continue;
    for (const key of Object.keys(a)) if (key !== 'id' && key !== 'name' && key !== 'body') delete (a as any)[key];
  }
}

/** Read a compressed manifest's `payloads` chunk, decode it, and put every payload its markers name back, in place. */
async function restoreManifestPayloads(manifest: PackManifest, source: DataBinSource, blobStart: number): Promise<void> {
  const ref = manifest.payloads;
  if (!ref) return;
  const stored = await source.read(blobStart + ref.o, ref.l);
  // Offsets in the arena are 8-byte aligned (pack.ts PayloadArena): so must the arena be, for a float64 view.
  let arena = await decodeChunk(stored, ref);
  if (arena.byteOffset % 8 !== 0) arena = arena.slice();
  await inflatePayloads(PAYLOAD_ROOTS(manifest), payloadSourceOf(arena));
  delete manifest.payloads;
}

/** Payloads answered from the decoded arena (payloads.ts's reader); a reference out of its bounds has none. */
function payloadSourceOf(arena: Uint8Array): PayloadSource<ChunkRef> {
  const view = <T>(ref: ChunkRef, size: number, make: (buffer: ArrayBufferLike, offset: number, length: number) => T): T | undefined => {
    if (!ref || ref.o < 0 || ref.o + ref.l > arena.byteLength || ref.o % size !== 0 || ref.l % size !== 0) return undefined;
    return make(arena.buffer, arena.byteOffset + ref.o, ref.l / size);
  };
  return {
    bytes: ref => view(ref, 1, (b, o, n) => new Uint8Array(b, o, n)),
    floats: ref => view(ref, 4, (b, o, n) => new Float32Array(b, o, n)),
    u16: ref => view(ref, 2, (b, o, n) => new Uint16Array(b, o, n)),
    u32: ref => view(ref, 4, (b, o, n) => new Uint32Array(b, o, n)),
    geometry: value => (typeof value === 'object' ? value as GeometryRecord<ChunkRef> : undefined),
  };
}

export function unpackDataBin(buffer: ArrayBuffer): UnpackedData {
  const { manifest, blobStart } = readHeader(buffer);

  const reader = new ChunkReader(buffer, blobStart, 'data.bin');

  const textures: UnpackedTexture[] = (manifest.textures ?? []).map((t: PackedTexture) => ({
    id: t.id,
    bytes: reader.bytes({ o: t.o, l: t.l })!,
    mime: t.mime,
    config: t.config,
  }));

  const sounds: UnpackedSound[] = (manifest.sounds ?? []).map((a: PackedSound) => ({
    id: a.id,
    bytes: reader.bytes({ o: a.o, l: a.l })!,
    mime: a.mime,
    settings: a.settings,
  }));

  // A geometry referenced by N nodes is read N times. The FIRST reader gets the zero-copy view; every
  // later one MUST get its own copy: Geometry.scale() writes into _positions in place, so a shared
  // view would make one scaled instance deform all the others.
  const claimed = new Set<string>();

  const geometryFor = (ref: string): GeometryArrays | undefined => {
    const packed = manifest.geometries?.[ref];
    if (!packed) return undefined;

    const first = !claimed.has(ref);
    claimed.add(ref);

    const out: GeometryArrays = {};
    for (const name of ATTRS) {
      const floats = reader.floats(packed[name]);
      if (!floats) continue;
      out[name] = first ? floats : floats.slice();
    }
    if (packed.quantized) Object.assign(out, { quantized: reader.bytes(packed.quantized)!.slice(), origin: packed.origin, size: packed.size });
    if (packed.indices) {
      const indices = packed.indices.bits === 32 ? reader.u32(packed.indices)! : reader.u16(packed.indices)!;
      out.indices = first ? indices : indices.slice();
    }
    return out;
  };

  const chunkBytes = (chunk: { o: number; l: number } | undefined): Uint8Array | undefined =>
    reader.bytes(chunk);

  // Copied, not viewed: AnimatedModel keeps these arrays and a shared view over the whole data.bin would
  // pin the download in memory — and two models sharing one chunk must not share one buffer.
  const chunkFloats = (chunk: { o: number; l: number } | undefined): Float32Array | undefined => {
    const floats = reader.floats(chunk);
    return floats ? floats.slice() : undefined;
  };

  const giBakes = (manifest.giBakes ?? []).map((b: { id: string; o: number; l: number }) => ({
    id: b.id,
    bytes: reader.bytes({ o: b.o, l: b.l })!,
  })).filter((b: { bytes?: Uint8Array }) => !!b.bytes);

  return { manifest, textures, sounds, giBakes, geometryFor, chunkBytes, chunkFloats };
}

/**
 * Geometry shared by key with every scene alive at once (the engine's SharedGeometry), as a scene build sees it:
 * what is resident needs no reading, and what is read is handed over once per key rather than put in each model.
 */
export interface SharedGeometrySink {
  /** Whether `key`'s geometry is resident already. */
  resident(key: string): boolean;
  /** The arrays read for `key`, for the first model that takes it. */
  provide(key: string, geometry: GeometryArrays): void;
}

function inflateModelJson(model: any, app: ChunkLookup, shared?: SharedGeometrySink): void {
  if (!model || typeof model !== 'object') return;
  if (typeof model.geometryRef === 'string') {
    const key = typeof model.geometryKey === 'string' ? model.geometryKey : null;
    if (key && shared) {
      // Keyed (see keySharedModels): the model takes the geometry by key; read only when no live scene has it.
      if (!shared.resident(key)) {
        const geometry = app.geometryFor(model.geometryRef);
        if (geometry) shared.provide(key, geometry);
      }
    } else {
      const geometry = app.geometryFor(model.geometryRef);
      if (geometry) model.geometry = geometry;
      delete model.geometryKey;
    }
    delete model.geometryRef;
  }
  // The skinned half — see internModelJson in publish/pack.ts, which the two must always mirror.
  for (const name of ['jointIndices', 'jointWeights'] as const) {
    const chunk = model[`${name}Chunk`];
    if (!chunk) continue;
    const floats = app.chunkFloats(chunk);
    if (floats) model[name] = floats;
    delete model[`${name}Chunk`];
  }
}

/** Put back the prototype meshes of one foliage rule / serialized foliage layer.
 *  Mirrors pack's internFoliageSource — the two must always walk the same fields. */
function inflateFoliageSource(src: any, app: ChunkLookup): void {
  if (!src || typeof src !== 'object') return;
  inflateModelJson(src.model, app);
  for (const m of (src.models ?? [])) inflateModelJson(m, app);
  for (const l of (src.lods ?? [])) for (const m of (l?.models ?? [])) inflateModelJson(m, app);
}

/**
 * Whether a model's JSON is a STATIC model's (Model, not AnimatedModel; ModelNode.parse decides the same way): the
 * only kind whose geometry and mesh may be shared, having no per-placement state on its mesh.
 */
function isStaticModelJson(model: any): boolean {
  return !!model && typeof model === 'object' && !model.skin && !model.animations && !model.jointIndices && !model.jointIndicesChunk;
}

/**
 * Key the static models of a scene tree by their geometry (`model.geometryKey`, the application file's geometry id,
 * which the packer dedupes by content), in place: models that draw the same geometry, in this scene or in any other
 * alive at the same time, then share it. Returns the keys. Only Model nodes' own models: foliage, instanced and skinned
 * models keep geometry of their own.
 */
export function keySharedModels(node: any, out: Set<string> = new Set()): Set<string> {
  if (!node || typeof node !== 'object') return out;
  const model = node.model;
  if (node.type === 'model' && isStaticModelJson(model) && typeof model.geometryRef === 'string') {
    model.geometryKey = model.geometryRef;
    out.add(model.geometryRef);
  }
  for (const child of (node.children ?? [])) keySharedModels(child, out);
  return out;
}

/**
 * Replace every `model.geometryRef` in a scene tree with the arrays it points at, in place. With `shared`, a keyed
 * model (keySharedModels) gets no arrays: its key's geometry goes to `shared` instead, once, when not resident.
 */
export function inflateSceneGeometry(node: any, app: ChunkLookup, shared?: SharedGeometrySink): void {
  if (!node || typeof node !== 'object') return;
  inflateModelJson(node.model, app, shared);

  const terrain = node.terrain;
  if (terrain) {
    for (const f of (terrain.foliage ?? [])) inflateFoliageSource(f, app);
    for (const rule of serializedTerrainFoliageRules(terrain)) inflateFoliageSource(rule, app);
  }
  // An Instanced Model's flattened model, interned by pack as a foliage source; an Element Model's batches likewise.
  inflateFoliageSource(node.instancedModel?.prototype, app);
  inflateFoliageSource(node.elementModel, app);

  for (const child of (node.children ?? [])) inflateSceneGeometry(child, app, shared);
}

/**
 * Decompress every landscape's splat map and height field out of the blob, in place.
 *
 * Async: DecompressionStream has no synchronous form. DEFLATE, not PNG: the splat's alpha channel is
 * layer 3's blend weight and a canvas round-trip premultiplies it away. Fields absent from the blob
 * are left alone — base64 `heights`/`splat` is read directly by Terrain.deserialize.
 */
export async function inflateTerrainData(node: any, app: ChunkLookup): Promise<void> {
  if (!node || typeof node !== 'object') return;

  const terrain = node.terrain;
  if (terrain) {
    const splat = app.chunkBytes(terrain.splatChunk);
    if (splat) {
      terrain.splatData = await inflateBytes(splat);
      delete terrain.splatChunk;
    }
    const heights = app.chunkBytes(terrain.heightChunk);
    if (heights) {
      const raw = await inflateBytes(heights);
      terrain.heightsU16 = new Uint16Array(raw.buffer, raw.byteOffset, Math.floor(raw.byteLength / 2));
      delete terrain.heightChunk;
    }
    // The layer stack's paint masks, handed to TerrainLayerStack.load pre-decoded as `masksData`.
    const stack = terrain.layerStack;
    const masks = stack ? app.chunkBytes(stack.masksChunk) : null;
    if (masks) {
      stack.masksData = await inflateBytes(masks);
      delete stack.masksChunk;
    }
  }

  for (const child of (node.children ?? [])) await inflateTerrainData(child, app);
}

/**
 * Decompress every tilemap's cell grids out of the blob, in place.
 *
 * Async for the same reason as {@link inflateTerrainData}; `data` stored as base64 is left alone.
 */
export async function inflateTilemapData(node: any, app: ChunkLookup): Promise<void> {
  if (!node || typeof node !== 'object') return;

  const tilemap = node.tilemap;
  if (tilemap) {
    for (const layer of (tilemap.layers ?? [])) {
      for (const chunk of (layer?.chunks ?? [])) {
        const cells = app.chunkBytes(chunk.dataChunk);
        if (cells) {
          const raw = await inflateBytes(cells);
          // inflateBytes always returns a fresh buffer at offset 0, so this view is 4-byte aligned.
          chunk.cellsU32 = new Uint32Array(raw.buffer, raw.byteOffset, Math.floor(raw.byteLength / 4));
          delete chunk.dataChunk;
        }
        const tint = app.chunkBytes(chunk.tintChunk);
        if (tint) {
          const raw = await inflateBytes(tint);
          chunk.tintU32 = new Uint32Array(raw.buffer, raw.byteOffset, Math.floor(raw.byteLength / 4));
          delete chunk.tintChunk;
        }
      }
    }
  }

  for (const child of (node.children ?? [])) await inflateTilemapData(child, app);
}

// ---- Reading one scene's chunks -------------------------------------------------------------------------

/** The chunks a scene (or a template) needs read before its JSON can be inflated, and the GI bakes it uses. */
export interface SceneRefs {
  chunks: ChunkRef[];
  giBakeIds: string[];
}

function addRef(out: ChunkRef[], ref: unknown): void {
  // The whole reference: a compressed pack's says how its chunk decodes.
  if (isChunkRef(ref)) out.push(ref);
}

/** Mirrors inflateModelJson: the geometry a `geometryRef` names, and the skinned half's chunks. */
function collectModel(model: any, manifest: PackManifest, out: ChunkRef[], resident?: (key: string) => boolean): void {
  if (!model || typeof model !== 'object') return;
  // A keyed model whose geometry a live scene has already: nothing to read.
  const skip = typeof model.geometryKey === 'string' && !!resident?.(model.geometryKey);
  if (typeof model.geometryRef === 'string' && !skip) {
    const packed = manifest.geometries?.[model.geometryRef];
    if (packed) {
      for (const name of ATTRS) addRef(out, packed[name]);
      addRef(out, packed.quantized);
      addRef(out, packed.indices);
    }
  }
  for (const name of ['jointIndices', 'jointWeights'] as const) addRef(out, model[`${name}Chunk`]);
}

/** Mirrors inflateFoliageSource. */
function collectFoliageSource(src: any, manifest: PackManifest, out: ChunkRef[]): void {
  if (!src || typeof src !== 'object') return;
  collectModel(src.model, manifest, out);
  for (const m of (src.models ?? [])) collectModel(m, manifest, out);
  for (const l of (src.lods ?? [])) for (const m of (l?.models ?? [])) collectModel(m, manifest, out);
}

/**
 * Every chunk the inflate functions will ask for in the tree at `node`, walking exactly the fields they do,
 * plus the GI bakes its volumes load. `data: false` leaves out the landscape and tilemap payloads (a
 * template is inflated for its geometry only, as boot always has).
 */
export function collectSceneRefs(node: any, manifest: PackManifest, options: {
  data?: boolean;
  /** Whether a keyed model's geometry is resident (see SharedGeometrySink): its chunks are then left unread. */
  resident?: (key: string) => boolean;
} = {}): SceneRefs {
  const data = options.data !== false;
  const refs: SceneRefs = { chunks: [], giBakeIds: [] };
  const walk = (n: any) => {
    if (!n || typeof n !== 'object') return;
    collectModel(n.model, manifest, refs.chunks, options.resident);
    const terrain = n.terrain;
    if (terrain) {
      for (const f of (terrain.foliage ?? [])) collectFoliageSource(f, manifest, refs.chunks);
      for (const rule of serializedTerrainFoliageRules(terrain)) collectFoliageSource(rule, manifest, refs.chunks);
      if (data) {
        addRef(refs.chunks, terrain.splatChunk);
        addRef(refs.chunks, terrain.heightChunk);
        addRef(refs.chunks, terrain.layerStack?.masksChunk);
      }
    }
    collectFoliageSource(n.instancedModel?.prototype, manifest, refs.chunks);
    collectFoliageSource(n.elementModel, manifest, refs.chunks);
    if (data) {
      for (const layer of (n.tilemap?.layers ?? [])) {
        for (const chunk of (layer?.chunks ?? [])) {
          addRef(refs.chunks, chunk?.dataChunk);
          addRef(refs.chunks, chunk?.tintChunk);
        }
      }
    }
    // A Water node's flow bake rides the GI bake chain (same registry, same application data).
    const bakeId = n.giVolume?.bakeId ?? n.waterVolume?.bakeId;
    if (typeof bakeId === 'string' && bakeId) refs.giBakeIds.push(bakeId);
    // A GI Volume's baked occlusion maps ride the same chain.
    const occlusionId = n.giVolume?.occlusion?.bakeId;
    if (typeof occlusionId === 'string' && occlusionId) refs.giBakeIds.push(occlusionId);
    for (const child of (n.children ?? [])) walk(child);
  };
  walk(node);
  return refs;
}

export { collectUiTextureIds } from '../features/publish/uiTextureIds';

/** One scene's chunks, read: what its JSON is inflated from, and its GI bakes. */
export interface ChunkSet extends ChunkLookup {
  giBakes: { id: string; bytes: Uint8Array }[];
}

/**
 * Read `refs` from `source` and answer the inflate functions from them.
 *
 * Every read of an owning source (range, blob) is bytes of its own, so a geometry's first claimant in this
 * read keeps the arrays as they arrived and every later claimant copies (Geometry.scale() writes positions in
 * place; see unpackDataBin). The buffer source's reads are views onto the one resident file: `claimed` then
 * spans the session, so a scene visited again copies instead of re-viewing arrays the last visit owned, and
 * bone data is always copied, as unpackDataBin does.
 */
export async function readChunkSet(source: DataBinSource, header: DataHeader, refs: SceneRefs, claimed?: Set<string>): Promise<ChunkSet> {
  const { manifest, blobStart } = header;
  const key = (r: { o: number; l: number }) => `${r.o}:${r.l}`;
  const unique = new Map<string, ChunkRef>();
  for (const r of refs.chunks) unique.set(key(r), r);
  const bakeRefs: { id: string; ref: ChunkRef }[] = [];
  for (const id of new Set(refs.giBakeIds)) {
    const b = (manifest.giBakes ?? []).find(x => x.id === id);
    if (!b) continue;
    const ref = { o: b.o, l: b.l };
    bakeRefs.push({ id, ref });
    unique.set(key(ref), ref);
  }

  const list = [...unique.values()];
  const read = await source.readMany(list.map(r => ({ o: blobStart + r.o, l: r.l })));
  // A compressed chunk (a published data.bin) decodes to a buffer of its own; the claim rules below hold for it
  // as for any read.
  const decoded = await Promise.all(list.map((r, i) => decodeChunk(read[i], r)));
  const got = new Map<string, Uint8Array>(list.map((r, i) => [key(r), decoded[i]]));

  const bytesOf = (ref: { o: number; l: number }): Uint8Array => {
    const b = got.get(key(ref));
    if (!b) throw new Error(`data.bin chunk ${key(ref)} was not read for this scene`);
    return b;
  };
  const owns = source.ownsReads;
  const seen = owns ? new Set<string>() : (claimed ?? new Set<string>());
  const floatsOf = (b: Uint8Array) => new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4);

  const geometryFor = (ref: string): GeometryArrays | undefined => {
    const packed = manifest.geometries?.[ref];
    if (!packed) return undefined;
    const first = !seen.has(ref);
    seen.add(ref);
    const out: GeometryArrays = {};
    for (const name of ATTRS) {
      const chunk = packed[name];
      if (!chunk) continue;
      const floats = floatsOf(bytesOf(chunk));
      out[name] = first ? floats : floats.slice();
    }
    // Never written in place, so every placement may hold the one read; a view onto the whole file is copied out of it.
    if (packed.quantized) { const b = bytesOf(packed.quantized); Object.assign(out, { quantized: owns ? b : b.slice(), origin: packed.origin, size: packed.size }); }
    if (packed.indices) {
      const b = bytesOf(packed.indices);
      const indices = packed.indices.bits === 32
        ? new Uint32Array(b.buffer, b.byteOffset, b.byteLength / 4)
        : new Uint16Array(b.buffer, b.byteOffset, b.byteLength / 2);
      out.indices = first ? indices : indices.slice();
    }
    return out;
  };

  // Bone data: two models sharing one chunk must not share one buffer (AnimatedModel keeps the arrays).
  const boneClaims = new Set<string>();
  const chunkFloats = (chunk: { o: number; l: number } | undefined): Float32Array | undefined => {
    if (!chunk) return undefined;
    const floats = floatsOf(bytesOf(chunk));
    if (!owns) return floats.slice();
    const k = key(chunk);
    if (boneClaims.has(k)) return floats.slice();
    boneClaims.add(k);
    return floats;
  };

  return {
    geometryFor,
    chunkBytes: chunk => (chunk ? bytesOf(chunk) : undefined),
    chunkFloats,
    giBakes: bakeRefs.map(({ id, ref }) => ({ id, bytes: bytesOf(ref) })),
  };
}

/** DEFLATE -> raw bytes. `DecompressionStream` is a global (not DOM), so this file stays testable. */
async function inflateBytes(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
