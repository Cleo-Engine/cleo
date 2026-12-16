// A landscape LINKED to a Landscape Geometry asset (Studio's `.landscape`): the asset is the shared shape (heights and
// the paint masks of its landscape material's paint-only slots), and each landscape that uses it keeps what was
// sculpted and painted on it as a DIFFERENCE from that shape. When the asset changes -- the World Creator publishes
// a new revision, or "Save edits to asset" in another scene -- the landscape is rebased: the new shape plus its own
// difference, so the edits survive.
//
// The landscape still saves its full heights and masks (so it loads without the asset, and a published application
// never needs one); the link adds the difference, sparse: only the tiles that were edited.

import { base64ToBytes, bytesToBase64 } from '../core/base64';

/** What a linked landscape keeps of its asset in memory: the shape its own edits are measured against. */
export interface TerrainGeometryLink {
    /** The Landscape Geometry asset's id. */
    geometryId: string;
    /** The asset revision the base is. */
    revision: number;
    /** The asset's heights at this landscape's resolution (resolution², terrain-local metres). */
    base: Float32Array;
    /** Its paint-only slots' masks by slot id, at the landscape's mask resolution (0..255). */
    baseMasks: Map<string, Uint8Array>;
}

/**
 * A grid of differences, stored by tiles: only the tiles where something differs, each quantized to 16 bits across
 * its own range. `tiles` holds the tile indices (row-major over the tile grid), `ranges` two numbers per tile (min,
 * max), `data` the tiles' samples back to back (each tile row-major, clipped at the grid's edge), little-endian u16.
 */
export interface SparseDelta {
    res: number;
    tile: number;
    tiles: number[];
    ranges: number[];
    data: string;
}

const DEFAULT_TILE = 64;

/** Tiles per side of a `res`² grid cut into `tile`² tiles. */
const tilesPerSide = (res: number, tile: number) => Math.ceil(res / tile);

/**
 * The tiles of `delta` (a `res`² grid) where any value is further from 0 than `epsilon`, or null when there are none.
 * Values within `epsilon` are noise (a height's own 16-bit rounding), so an untouched landscape stores nothing.
 */
export function encodeSparseDelta(delta: ArrayLike<number>, res: number, epsilon: number, tile = DEFAULT_TILE): SparseDelta | null {
    const T = tilesPerSide(res, tile);
    const tiles: number[] = [], ranges: number[] = [];
    const chunks: Uint16Array[] = [];
    for (let ty = 0; ty < T; ty++) for (let tx = 0; tx < T; tx++) {
        const c0 = tx * tile, r0 = ty * tile, c1 = Math.min(res, c0 + tile), r1 = Math.min(res, r0 + tile);
        let min = Infinity, max = -Infinity, any = false;
        for (let r = r0; r < r1; r++) for (let c = c0; c < c1; c++) {
            const v = delta[r * res + c];
            if (v < min) min = v;
            if (v > max) max = v;
            if (Math.abs(v) > epsilon) any = true;
        }
        if (!any) continue;
        const span = (max - min) || 1;
        const q = new Uint16Array((c1 - c0) * (r1 - r0));
        let k = 0;
        for (let r = r0; r < r1; r++) for (let c = c0; c < c1; c++) q[k++] = Math.round(((delta[r * res + c] - min) / span) * 65535);
        tiles.push(ty * T + tx);
        ranges.push(min, max);
        chunks.push(q);
    }
    if (!tiles.length) return null;
    const total = chunks.reduce((n, q) => n + q.length, 0);
    const bytes = new Uint8Array(total * 2);
    const view = new DataView(bytes.buffer);
    let at = 0;
    for (const q of chunks) for (let i = 0; i < q.length; i++, at += 2) view.setUint16(at, q[i], true);
    return { res, tile, tiles, ranges, data: bytesToBase64(bytes) };
}

/** The full `res`² grid a sparse delta describes (zeros where it has no tile); resampled when stored at another resolution. */
export function decodeSparseDelta(d: SparseDelta | null | undefined, res: number): Float32Array {
    if (!d || !Array.isArray(d.tiles) || !d.tiles.length) return new Float32Array(res * res);
    const out = new Float32Array(d.res * d.res);
    const bytes = base64ToBytes(d.data);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const T = tilesPerSide(d.res, d.tile);
    let at = 0;
    d.tiles.forEach((index, i) => {
        const tx = index % T, ty = Math.floor(index / T);
        const c0 = tx * d.tile, r0 = ty * d.tile, c1 = Math.min(d.res, c0 + d.tile), r1 = Math.min(d.res, r0 + d.tile);
        const min = d.ranges[i * 2], max = d.ranges[i * 2 + 1], span = (max - min) || 1;
        for (let r = r0; r < r1; r++) for (let c = c0; c < c1; c++, at += 2) {
            if (at + 2 > bytes.byteLength) return;
            out[r * d.res + c] = min + (view.getUint16(at, true) / 65535) * span;
        }
    });
    return d.res === res ? out : resampleGrid(out, d.res, res);
}

/**
 * A `srcRes`² grid of VERTEX samples (the corners on the landscape's edges, as its heights are) at `dstRes`², bilinear:
 * the edges map to the edges, so a shape keeps its place and size at any resolution.
 */
export function resampleGrid(src: ArrayLike<number>, srcRes: number, dstRes: number): Float32Array {
    const out = new Float32Array(dstRes * dstRes);
    if (srcRes === dstRes) { for (let i = 0; i < out.length; i++) out[i] = src[i]; return out; }
    const scale = (srcRes - 1) / Math.max(1, dstRes - 1);
    for (let r = 0; r < dstRes; r++) {
        const fy = Math.min(srcRes - 1, r * scale), y0 = Math.floor(fy), y1 = Math.min(srcRes - 1, y0 + 1), ty = fy - y0;
        for (let c = 0; c < dstRes; c++) {
            const fx = Math.min(srcRes - 1, c * scale), x0 = Math.floor(fx), x1 = Math.min(srcRes - 1, x0 + 1), tx = fx - x0;
            const a = src[y0 * srcRes + x0] + (src[y0 * srcRes + x1] - src[y0 * srcRes + x0]) * tx;
            const b = src[y1 * srcRes + x0] + (src[y1 * srcRes + x1] - src[y1 * srcRes + x0]) * tx;
            out[r * dstRes + c] = a + (b - a) * ty;
        }
    }
    return out;
}

/** `a - b`, element-wise, into a new array. */
export function gridDifference(a: ArrayLike<number>, b: ArrayLike<number>): Float32Array {
    const out = new Float32Array(Math.min(a.length, b.length));
    for (let i = 0; i < out.length; i++) out[i] = a[i] - b[i];
    return out;
}

/** A mask `base + delta`, clamped to a byte. */
export function maskPlusDelta(base: ArrayLike<number>, delta: ArrayLike<number>): Uint8Array {
    const out = new Uint8Array(base.length);
    for (let i = 0; i < out.length; i++) out[i] = Math.min(255, Math.max(0, Math.round(base[i] + (delta[i] ?? 0))));
    return out;
}

// --- A Landscape Geometry asset's shape -------------------------------------------------------------------------

/** What a Landscape Geometry asset holds: heights over a square, and the paint masks of slots by id. */
export interface TerrainShape {
    /** World size across the square (metres). */
    size: number;
    /** Height samples per side (vertices, edge to edge). */
    resolution: number;
    /** resolution², terrain-local metres. */
    heights: Float32Array;
    /** Mask texels per side (texel-centred), 0 when there are no masks. */
    maskRes: number;
    /** Slot id -> maskRes² bytes. */
    masks: Map<string, Uint8Array>;
}

const CHANNELS = 4;

/**
 * A shape in a landscape save's own fields (`Terrain.serialize`: 16-bit heights, a layer stack's mask slices and
 * slot channels), so every tool that reads or packs a landscape's heights and masks reads this too. No material,
 * no foliage: the asset is the ground's shape and paint.
 */
export function encodeTerrainShape(shape: TerrainShape, chunkQuads = 32): any {
    let min = Infinity, max = -Infinity;
    for (const h of shape.heights) { if (h < min) min = h; if (h > max) max = h; }
    if (!isFinite(min)) { min = 0; max = 0; }
    const span = (max - min) || 1;
    const u16 = new Uint16Array(shape.heights.length);
    for (let i = 0; i < u16.length; i++) u16[i] = Math.round(((shape.heights[i] - min) / span) * 65535);
    const ids = [...shape.masks.keys()];
    const res = Math.max(1, shape.maskRes | 0);
    const slices = Math.max(1, Math.ceil(ids.length / CHANNELS));
    const data = new Uint8Array(slices * res * res * CHANNELS);
    ids.forEach((id, channel) => {
        const plane = shape.masks.get(id)!;
        const slice = Math.floor(channel / CHANNELS), k = channel % CHANNELS;
        for (let t = 0; t < res * res; t++) data[(slice * res * res + t) * CHANNELS + k] = plane[t] ?? 0;
    });
    return {
        size: shape.size, resolution: shape.resolution, chunkQuads,
        heightFormat: 'u16', heightMin: min, heightMax: max, heights: bytesToBase64(new Uint8Array(u16.buffer)),
        ...(ids.length ? {
            layerStack: {
                layerFormat: 2, base: { materialId: null, material: null }, paintLayers: [],
                slotChannels: Object.fromEntries(ids.map((id, i) => [id, i])),
                maskRes: res, maskSlices: slices, masks: bytesToBase64(data),
            },
        } : {}),
    };
}

/**
 * A shape back from {@link encodeTerrainShape}'s fields -- or from any landscape save (`Terrain.serialize`), whose
 * paint-only slots' masks come along by slot id (paint LAYERS, the legacy stack, are not slots and are left out).
 */
export function decodeTerrainShape(json: any): TerrainShape {
    const resolution = Math.max(2, Number(json?.resolution) || 2);
    const heights = new Float32Array(resolution * resolution);
    const bytes = typeof json?.heights === 'string' ? base64ToBytes(json.heights) : null;
    if (bytes) {
        if (json.heightFormat === 'u16') {
            const u16 = new Uint16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
            const min = Number(json.heightMin) || 0, span = ((Number(json.heightMax) || 0) - min) || 1;
            for (let i = 0; i < Math.min(u16.length, heights.length); i++) heights[i] = min + (u16[i] / 65535) * span;
        } else {
            const f32 = new Float32Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 4));
            heights.set(f32.subarray(0, heights.length));
        }
    }
    const stack = json?.layerStack;
    const masks = new Map<string, Uint8Array>();
    const maskRes = Math.max(0, Number(stack?.maskRes) || 0);
    if (stack && maskRes && typeof stack.masks === 'string') {
        const data = base64ToBytes(stack.masks);
        const slices = Math.max(1, Number(stack.maskSlices) || 1);
        for (const [id, ch] of Object.entries(stack.slotChannels ?? {})) {
            const channel = Number(ch);
            if (!Number.isInteger(channel) || channel < 0 || Math.floor(channel / CHANNELS) >= slices) continue;
            const plane = new Uint8Array(maskRes * maskRes);
            const slice = Math.floor(channel / CHANNELS), k = channel % CHANNELS;
            for (let t = 0; t < plane.length; t++) plane[t] = data[(slice * maskRes * maskRes + t) * CHANNELS + k] ?? 0;
            masks.set(id, plane);
        }
    }
    return { size: Number(json?.size) || 200, resolution, heights, maskRes: masks.size ? maskRes : 0, masks };
}
