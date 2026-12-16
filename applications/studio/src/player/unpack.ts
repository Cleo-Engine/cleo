// Reader for the `game.bin` container written by features/publish/pack.ts; see that file for the byte
// layout. Two ways in:
//   - a running application reads it by range (gameSource.ts): readGameHeader at boot, then readChunkSet for each
//     scene's chunks (collectSceneRefs names them), so the file itself is never held;
//   - unpackGameBin over the whole file in one buffer, every numeric array a VIEW onto it (tests, tools).
// The inflate* functions put a scene's arrays back into its JSON from either.
// Kept free of DOM and engine imports so it can be unit-tested against the packer under vitest.

import { PACK_MAGIC, PACK_HEADER_BYTES, PACK_VERSION, PACK_VERSION_COMPRESSED, PAYLOAD_ROOTS, ATTRS } from '../features/publish/pack';
import type { PackManifest, PackedTexture, PackedSound } from '../features/publish/pack';
import { ChunkReader, align4, isChunkRef, type ChunkRef } from '@cleo/app-kit/utils/chunkBlob';
import { serializedTerrainFoliageRules } from '../utils/terrainJson';
import { inflatePayloads, type GeometryRecord, type PayloadSource } from '../utils/payloads';
import { PROBE_BYTES, type GameSource } from './gameSource';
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

export interface UnpackedGame extends ChunkLookup {
  manifest: PackManifest;
  textures: UnpackedTexture[];
  /** Empty for an application published before audio existed, or one with no Sound nodes. */
  sounds: UnpackedSound[];
  /** GI Volume bakes by id (views into game.bin). Empty for an application with none. */
  giBakes: { id: string; bytes: Uint8Array }[];
}

/** What a running application knows of its game.bin before reading any chunk. */
export interface GameHeader {
  manifest: PackManifest;
  /** Where the blob region starts: chunk refs are relative to it. */
  blobStart: number;
  /** The file's length in bytes. */
  size: number;
}

/** Check the fixed header (the first {@link PACK_HEADER_BYTES}); the manifest's stored length and the layout version. */
export function readHeaderPrefix(bytes: Uint8Array): { manifestLength: number; version: number } {
  if (bytes.byteLength < PACK_HEADER_BYTES) throw new Error('game.bin is truncated (no header)');

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let magic = '';
  for (let i = 0; i < PACK_MAGIC.length; i++) magic += String.fromCharCode(view.getUint8(i));
  if (magic !== PACK_MAGIC) throw new Error(`Not a Cleo game pack (magic "${magic}")`);

  const version = view.getUint32(8, true);
  if (version !== PACK_VERSION && version !== PACK_VERSION_COMPRESSED) throw new Error(`Unsupported application pack version ${version}`);

  return { manifestLength: view.getUint32(12, true), version };
}

/** The manifest's UTF-8 JSON. */
export function parseManifest(bytes: Uint8Array): PackManifest {
  return JSON.parse(new TextDecoder().decode(bytes)) as PackManifest;
}

function readHeader(buffer: ArrayBuffer): { manifest: PackManifest; blobStart: number } {
  const { manifestLength, version } = readHeaderPrefix(new Uint8Array(buffer, 0, Math.min(buffer.byteLength, PACK_HEADER_BYTES)));
  // Synchronous: a compressed pack is read through readGameHeader, which can wait for its DEFLATE.
  if (version !== PACK_VERSION) throw new Error('A compressed game.bin is read with readGameHeader/readChunkSet, not unpackGameBin');
  const manifestEnd = PACK_HEADER_BYTES + manifestLength;
  if (manifestEnd > buffer.byteLength) throw new Error('game.bin is truncated (manifest)');
  return { manifest: parseManifest(new Uint8Array(buffer, PACK_HEADER_BYTES, manifestLength)), blobStart: align4(manifestEnd) };
}

/**
 * The header and manifest of the game.bin `source` reads. `prefix` is the file's first bytes when the page
 * already has them (the probe of gameSource.openGameUrl); only what it lacks is read.
 */
export async function readGameHeader(source: GameSource, prefix?: Uint8Array | null): Promise<GameHeader> {
  const head = prefix && prefix.byteLength >= PACK_HEADER_BYTES
    ? prefix
    : await source.read(0, Math.min(source.size, PROBE_BYTES));
  const { manifestLength, version } = readHeaderPrefix(head);
  const manifestEnd = PACK_HEADER_BYTES + manifestLength;
  if (manifestEnd > source.size) throw new Error('game.bin is truncated (manifest)');
  const stored = head.byteLength >= manifestEnd
    ? head.subarray(PACK_HEADER_BYTES, manifestEnd)
    : await source.read(PACK_HEADER_BYTES, manifestLength);
  const blobStart = align4(manifestEnd);
  if (version === PACK_VERSION) return { manifest: parseManifest(stored), blobStart, size: source.size };
  // A compressed pack: its manifest DEFLATEd, and its bulk payloads in one chunk behind markers, read and put back
  // here so everything after sees exactly the manifest an uncompressed pack carries.
  const manifest = parseManifest(await inflate(stored));
  await restoreManifestPayloads(manifest, source, blobStart);
  return { manifest, blobStart, size: source.size };
}

/** Read a compressed manifest's `payloads` chunk, decode it, and put every payload its markers name back, in place. */
async function restoreManifestPayloads(manifest: PackManifest, source: GameSource, blobStart: number): Promise<void> {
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

export function unpackGameBin(buffer: ArrayBuffer): UnpackedGame {
  const { manifest, blobStart } = readHeader(buffer);

  const reader = new ChunkReader(buffer, blobStart, 'game.bin');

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
    if (packed.indices) {
      const indices = packed.indices.bits === 32 ? reader.u32(packed.indices)! : reader.u16(packed.indices)!;
      out.indices = first ? indices : indices.slice();
    }
    return out;
  };

  const chunkBytes = (chunk: { o: number; l: number } | undefined): Uint8Array | undefined =>
    reader.bytes(chunk);

  // Copied, not viewed: AnimatedModel keeps these arrays and a shared view over the whole game.bin would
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

function inflateModelJson(model: any, game: ChunkLookup, shared?: SharedGeometrySink): void {
  if (!model || typeof model !== 'object') return;
  if (typeof model.geometryRef === 'string') {
    const key = typeof model.geometryKey === 'string' ? model.geometryKey : null;
    if (key && shared) {
      // Keyed (see keySharedModels): the model takes the geometry by key; read only when no live scene has it.
      if (!shared.resident(key)) {
        const geometry = game.geometryFor(model.geometryRef);
        if (geometry) shared.provide(key, geometry);
      }
    } else {
      const geometry = game.geometryFor(model.geometryRef);
      if (geometry) model.geometry = geometry;
      delete model.geometryKey;
    }
    delete model.geometryRef;
  }
  // The skinned half — see internModelJson in publish/pack.ts, which the two must always mirror.
  for (const name of ['jointIndices', 'jointWeights'] as const) {
    const chunk = model[`${name}Chunk`];
    if (!chunk) continue;
    const floats = game.chunkFloats(chunk);
    if (floats) model[name] = floats;
    delete model[`${name}Chunk`];
  }
}

/** Put back the prototype meshes of one foliage rule / serialized foliage layer.
 *  Mirrors pack's internFoliageSource — the two must always walk the same fields. */
function inflateFoliageSource(src: any, game: ChunkLookup): void {
  if (!src || typeof src !== 'object') return;
  inflateModelJson(src.model, game);
  for (const m of (src.models ?? [])) inflateModelJson(m, game);
  for (const l of (src.lods ?? [])) for (const m of (l?.models ?? [])) inflateModelJson(m, game);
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
export function inflateSceneGeometry(node: any, game: ChunkLookup, shared?: SharedGeometrySink): void {
  if (!node || typeof node !== 'object') return;
  inflateModelJson(node.model, game, shared);

  const terrain = node.terrain;
  if (terrain) {
    for (const f of (terrain.foliage ?? [])) inflateFoliageSource(f, game);
    for (const rule of serializedTerrainFoliageRules(terrain)) inflateFoliageSource(rule, game);
  }
  // An Instanced Model's flattened model, interned by pack as a foliage source; an Element Model's batches likewise.
  inflateFoliageSource(node.instancedModel?.prototype, game);
  inflateFoliageSource(node.elementModel, game);

  for (const child of (node.children ?? [])) inflateSceneGeometry(child, game, shared);
}

/**
 * Decompress every landscape's splat map and height field out of the blob, in place.
 *
 * Async: DecompressionStream has no synchronous form. DEFLATE, not PNG: the splat's alpha channel is
 * layer 3's blend weight and a canvas round-trip premultiplies it away. Fields absent from the blob
 * are left alone — base64 `heights`/`splat` is read directly by Terrain.deserialize.
 */
export async function inflateTerrainData(node: any, game: ChunkLookup): Promise<void> {
  if (!node || typeof node !== 'object') return;

  const terrain = node.terrain;
  if (terrain) {
    const splat = game.chunkBytes(terrain.splatChunk);
    if (splat) {
      terrain.splatData = await inflateBytes(splat);
      delete terrain.splatChunk;
    }
    const heights = game.chunkBytes(terrain.heightChunk);
    if (heights) {
      const raw = await inflateBytes(heights);
      terrain.heightsU16 = new Uint16Array(raw.buffer, raw.byteOffset, Math.floor(raw.byteLength / 2));
      delete terrain.heightChunk;
    }
    // The layer stack's paint masks, handed to TerrainLayerStack.load pre-decoded as `masksData`.
    const stack = terrain.layerStack;
    const masks = stack ? game.chunkBytes(stack.masksChunk) : null;
    if (masks) {
      stack.masksData = await inflateBytes(masks);
      delete stack.masksChunk;
    }
  }

  for (const child of (node.children ?? [])) await inflateTerrainData(child, game);
}

/**
 * Decompress every tilemap's cell grids out of the blob, in place.
 *
 * Async for the same reason as {@link inflateTerrainData}; `data` stored as base64 is left alone.
 */
export async function inflateTilemapData(node: any, game: ChunkLookup): Promise<void> {
  if (!node || typeof node !== 'object') return;

  const tilemap = node.tilemap;
  if (tilemap) {
    for (const layer of (tilemap.layers ?? [])) {
      for (const chunk of (layer?.chunks ?? [])) {
        const cells = game.chunkBytes(chunk.dataChunk);
        if (cells) {
          const raw = await inflateBytes(cells);
          // inflateBytes always returns a fresh buffer at offset 0, so this view is 4-byte aligned.
          chunk.cellsU32 = new Uint32Array(raw.buffer, raw.byteOffset, Math.floor(raw.byteLength / 4));
          delete chunk.dataChunk;
        }
        const tint = game.chunkBytes(chunk.tintChunk);
        if (tint) {
          const raw = await inflateBytes(tint);
          chunk.tintU32 = new Uint32Array(raw.buffer, raw.byteOffset, Math.floor(raw.byteLength / 4));
          delete chunk.tintChunk;
        }
      }
    }
  }

  for (const child of (node.children ?? [])) await inflateTilemapData(child, game);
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

/** The texture ids UI image nodes in the tree at `node` show (the published player keeps those decoded). */
export function collectUiTextureIds(node: any, out: Set<string> = new Set()): Set<string> {
  if (!node || typeof node !== 'object') return out;
  // Any node whose `ui` payload names a texture, as the publish walk reads it (utils/references.ts): a uiImage.
  const id = node.ui?.textureId;
  if (typeof id === 'string' && id) out.add(id);
  for (const child of (node.children ?? [])) collectUiTextureIds(child, out);
  return out;
}

/** One scene's chunks, read: what its JSON is inflated from, and its GI bakes. */
export interface ChunkSet extends ChunkLookup {
  giBakes: { id: string; bytes: Uint8Array }[];
}

/**
 * Read `refs` from `source` and answer the inflate functions from them.
 *
 * Every read of an owning source (range, blob) is bytes of its own, so a geometry's first claimant in this
 * read keeps the arrays as they arrived and every later claimant copies (Geometry.scale() writes positions in
 * place; see unpackGameBin). The buffer source's reads are views onto the one resident file: `claimed` then
 * spans the session, so a scene visited again copies instead of re-viewing arrays the last visit owned, and
 * bone data is always copied, as unpackGameBin does.
 */
export async function readChunkSet(source: GameSource, header: GameHeader, refs: SceneRefs, claimed?: Set<string>): Promise<ChunkSet> {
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
  // A compressed chunk (a published game.bin) decodes to a buffer of its own; the claim rules below hold for it
  // as for any read.
  const decoded = await Promise.all(list.map((r, i) => decodeChunk(read[i], r)));
  const got = new Map<string, Uint8Array>(list.map((r, i) => [key(r), decoded[i]]));

  const bytesOf = (ref: { o: number; l: number }): Uint8Array => {
    const b = got.get(key(ref));
    if (!b) throw new Error(`game.bin chunk ${key(ref)} was not read for this scene`);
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
