// The saved form of a GI Volume's baked occlusion maps: the `.cgao` bytes a bake stores with the project (the
// `giBakes` store, beside the volume's probe bake) and a published game carries in game.bin. Pure.
//
// LAYOUT, little-endian:
//
//   0   'CGAO'          magic
//   4   u32 version     OCCLUSION_BAKE_VERSION
//   8   u32 flags       bit 0: the pages are deflated (zlib)
//   12  u32 jsonLength  the header JSON's UTF-8 length
//   16  header JSON     { pageSize, pages, distance, samples, entries: [{ node, signature, page, x, y, w, h, unwrap? }],
//                         unwraps: [{ key, vertices, indices }] }
//   ..  zero padding to 4 bytes
//   ..  body (deflated) the pages, `pages` x pageSize x pageSize bytes, one byte a texel (255 open), row 0 = v 0;
//                       then each unwrap's vertex map (u32 a vertex), indices (u32) and lightmap uvs (f32, 2 a vertex)
//
// An entry names a receiver by node id; its signature (occlusionSignature) says what that node was when baked,
// so a moved or edited one reads as outdated instead of wearing a map made for something else.
//
// UNWRAPS: a mesh that had no lightmap uv set was given one for the bake (xatlas), which re-indexes it (the charts'
// seams split vertices). The bake carries that unwrap, keyed by the mesh's content (geometryKey), instead of
// rewriting the model asset: whoever loads the bake re-indexes the same mesh the same way (applyLightmapUnwrap)
// before the receiver's signature is checked.

export const OCCLUSION_BAKE_MAGIC = 0x4f414743; // 'CGAO' read little-endian
export const OCCLUSION_BAKE_VERSION = 1;
const DEFLATED = 1;
const HEADER = 16;

/** One receiver's rectangle in the pages. */
export interface OcclusionEntry {
    /** The receiver's node id. */
    node: string;
    /** {@link occlusionSignature} of the node when it was baked. */
    signature: string;
    page: number;
    x: number;
    y: number;
    w: number;
    h: number;
    /** The unwrap (index into {@link OcclusionBake.unwraps}) the receiver's mesh was given, if it had no lightmap uvs. */
    unwrap?: number;
}

/** A mesh's lightmap unwrap: its re-indexed vertices (`vertexMap`: each new vertex's old one), triangles and uvs. */
export interface OcclusionUnwrap {
    /** {@link geometryKey} of the mesh BEFORE the unwrap. */
    key: string;
    vertexMap: Uint32Array;
    indices: Uint32Array;
    lightmapUVs: Float32Array;
}

export interface OcclusionBake {
    pageSize: number;
    /** Page count; `data` holds them one after another. */
    pages: number;
    /** The bake's settings, for the inspector. */
    distance: number;
    samples: number;
    entries: OcclusionEntry[];
    /** `pages * pageSize * pageSize` bytes. */
    data: Uint8Array;
    unwraps: OcclusionUnwrap[];
}

export class OcclusionBakeFormatError extends Error {}

async function throughStream(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
    const out = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);
    return new Uint8Array(await new Response(out).arrayBuffer());
}

/** Encode a bake, its pages deflated. */
export async function encodeOcclusionBake(bake: OcclusionBake): Promise<Uint8Array> {
    const unwraps = bake.unwraps ?? [];
    const json = new TextEncoder().encode(JSON.stringify({
        pageSize: bake.pageSize, pages: bake.pages, distance: bake.distance, samples: bake.samples, entries: bake.entries,
        unwraps: unwraps.map(u => ({ key: u.key, vertices: u.vertexMap.length, indices: u.indices.length })),
    }));
    let rawLength = bake.data.byteLength;
    for (const u of unwraps) rawLength += u.vertexMap.byteLength + u.indices.byteLength + u.lightmapUVs.byteLength;
    const raw = new Uint8Array(rawLength);
    raw.set(bake.data, 0);
    let at = bake.data.byteLength;
    for (const u of unwraps)
        for (const a of [u.vertexMap, u.indices, u.lightmapUVs]) {
            raw.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), at);
            at += a.byteLength;
        }
    const body = await throughStream(raw, new CompressionStream('deflate'));
    const jsonEnd = HEADER + json.byteLength;
    const bodyStart = (jsonEnd + 3) & ~3;
    const out = new Uint8Array(bodyStart + body.byteLength);
    const view = new DataView(out.buffer);
    view.setUint32(0, OCCLUSION_BAKE_MAGIC, true);
    view.setUint32(4, OCCLUSION_BAKE_VERSION, true);
    view.setUint32(8, DEFLATED, true);
    view.setUint32(12, json.byteLength, true);
    out.set(json, HEADER);
    out.set(body, bodyStart);
    return out;
}

/** Whether `bytes` are a `.cgao` (by its magic), without decoding them. */
export function isOcclusionBake(bytes: Uint8Array): boolean {
    return bytes.byteLength >= HEADER && new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true) === OCCLUSION_BAKE_MAGIC;
}

/** Decode a `.cgao`; throws {@link OcclusionBakeFormatError} on anything malformed. */
export async function decodeOcclusionBake(bytes: Uint8Array): Promise<OcclusionBake> {
    if (!isOcclusionBake(bytes)) throw new OcclusionBakeFormatError('not an occlusion bake');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const version = view.getUint32(4, true);
    if (version > OCCLUSION_BAKE_VERSION) throw new OcclusionBakeFormatError(`version ${version} is newer than this build reads`);
    const flags = view.getUint32(8, true);
    const jsonLength = view.getUint32(12, true);
    if (HEADER + jsonLength > bytes.byteLength) throw new OcclusionBakeFormatError('truncated header');
    let header: any;
    try {
        header = JSON.parse(new TextDecoder().decode(bytes.subarray(HEADER, HEADER + jsonLength)));
    } catch (e) {
        throw new OcclusionBakeFormatError(`unreadable header (${(e as Error)?.message ?? e})`);
    }
    const bodyStart = (HEADER + jsonLength + 3) & ~3;
    let data = bytes.subarray(bodyStart);
    if (flags & DEFLATED) {
        try { data = await throughStream(data, new DecompressionStream('deflate')); }
        catch (e) { throw new OcclusionBakeFormatError(`the pages do not inflate (${(e as Error)?.message ?? e})`); }
    }
    const pageSize = header?.pageSize | 0, pages = header?.pages | 0;
    const pageBytes = pages * pageSize * pageSize;
    const unwrapList: any[] = Array.isArray(header.unwraps) ? header.unwraps : [];
    let expected = pageBytes;
    for (const u of unwrapList) expected += ((u?.vertices | 0) * 12) + ((u?.indices | 0) * 4);
    if (!(pageSize > 0) || pages < 0 || data.byteLength !== expected)
        throw new OcclusionBakeFormatError('the body does not match the header');
    // Copied out of the inflated body, so each array starts at offset 0 of a buffer of its own (aligned).
    const unwraps: OcclusionUnwrap[] = [];
    let at = pageBytes;
    const take = (bytes: number) => { const out = data.slice(at, at + bytes); at += bytes; return out.buffer; };
    for (const u of unwrapList) {
        const vertices = u.vertices | 0, indices = u.indices | 0;
        unwraps.push({
            key: String(u.key ?? ''),
            vertexMap: new Uint32Array(take(vertices * 4)),
            indices: new Uint32Array(take(indices * 4)),
            lightmapUVs: new Float32Array(take(vertices * 8)),
        });
    }
    const entries: OcclusionEntry[] = Array.isArray(header.entries)
        ? header.entries.filter((e: any) => e && typeof e.node === 'string' && e.page >= 0 && e.page < pages
            && (e.unwrap === undefined || (e.unwrap >= 0 && e.unwrap < unwraps.length)))
        : [];
    return { pageSize, pages, distance: +header.distance || 0, samples: header.samples | 0, entries, data: data.subarray(0, pageBytes), unwraps };
}

/** A mesh's content as a short key: every position and index (what an unwrap was made from). */
export function geometryKey(positions: ArrayLike<number>, indices: ArrayLike<number>): string {
    let h1 = 0x811c9dc5, h2 = 0x9e3779b9;
    const f = new Float32Array(1), u = new Uint32Array(f.buffer);
    for (let i = 0; i < positions.length; i++) {
        f[0] = positions[i];
        h1 = Math.imul(h1 ^ u[0], 0x01000193);
        h2 = Math.imul(h2 ^ u[0], 0x5bd1e995); h2 ^= h2 >>> 15;
    }
    for (let i = 0; i < indices.length; i++) {
        h1 = Math.imul(h1 ^ indices[i], 0x01000193);
        h2 = Math.imul(h2 ^ indices[i], 0x5bd1e995); h2 ^= h2 >>> 15;
    }
    return `${positions.length / 3}:${indices.length}:${(h1 >>> 0).toString(16)}${(h2 >>> 0).toString(16)}`;
}

/**
 * What a receiver WAS when baked, as a short string: its world matrix (to a tenth of a millimetre), its vertex
 * and index counts and a sample of its lightmap uvs. A node whose signature differs from its entry's is outdated.
 */
export function occlusionSignature(world: ArrayLike<number>, vertexCount: number, indexCount: number, lightmapUVs: ArrayLike<number>): string {
    let h1 = 0x811c9dc5, h2 = 0x9e3779b9;
    const mix = (v: number) => {
        const q = Math.round(v * 1e4) | 0;
        h1 = Math.imul(h1 ^ q, 0x01000193);
        h2 = Math.imul(h2 ^ q, 0x5bd1e995); h2 ^= h2 >>> 15;
    };
    for (let i = 0; i < 16; i++) mix(world[i] ?? 0);
    mix(vertexCount); mix(indexCount);
    // At most 64 uv pairs, spread over the set: enough to tell a re-unwrapped mesh from the one baked.
    const pairs = Math.floor(lightmapUVs.length / 2);
    const step = Math.max(1, Math.floor(pairs / 64));
    for (let i = 0; i < pairs; i += step) { mix(lightmapUVs[i * 2]); mix(lightmapUVs[i * 2 + 1]); }
    return `${(h1 >>> 0).toString(16)}${(h2 >>> 0).toString(16)}`;
}
