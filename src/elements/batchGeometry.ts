// An Element Model batch's geometry as it is saved, held and uploaded: one form for all three, the twelve-byte vertices
// of quantizedVertices.ts, so nothing converts between a project's blobs, memory and the GPU.
//
//   { quantized, origin, size, indices }   a batch no wider than MAX_QUANTIZED_EXTENT
//   { positions, normals, indices }        one element wider than that, in floats
//
// Data saved before has every batch in floats (and texture coordinates of zeros): `upgradeBatches` reads it into this
// form. A batch made before batches had a widest extent is made into several that fit, as an import makes them now, and
// its duplicate vertices are made one on the way. Pure: no engine, no GL.

import { ElementBatcher, packColor, type ElementBatch } from './batchElements';
import { isQuantizedGeometry, quantizedFrameOf, quantizeVertices, QUANTIZED_VERTEX_BYTES, type QuantizedBatchGeometry, type QuantizedFrame } from './quantizedVertices';

export interface FloatBatchGeometry {
    positions: Float32Array;
    normals: Float32Array;
    indices: Uint32Array | Uint16Array;
}

export type BatchGeometry = QuantizedBatchGeometry | FloatBatchGeometry;

/** Vertices of a saved batch's geometry, in either form. */
export function batchVertexCount(g: any): number {
    return isQuantizedGeometry(g) ? g.quantized.byteLength / QUANTIZED_VERTEX_BYTES : (g?.positions?.length ?? 0) / 3;
}

/** A batch's vertices in the form they are saved and held in: quantized where its box is small enough. */
export function batchGeometry(b: Pick<ElementBatch, 'positions' | 'normals' | 'indices' | 'min' | 'max'>): BatchGeometry {
    const frame: QuantizedFrame | null = quantizedFrameOf(b.min, b.max);
    if (!frame) return { positions: b.positions, normals: b.normals, indices: b.indices };
    return {
        quantized: new Uint8Array(quantizeVertices(b.positions, b.normals, frame).buffer),
        origin: [...frame.origin], size: frame.size, indices: b.indices,
    };
}

/** What `upgradeBatches` works on: the batches of ElementModelData, their ranges as triples and their range colours as words. */
export interface SavedBatches {
    models: any[];
    ranges: (Uint32Array | null)[];
    /** Null when the data has no range colours (batches made by colour). */
    colors: (Uint32Array | null)[] | null;
}

/** Whether a batch's geometry is as data was saved before: floats that fit, or floats several elements share. */
function isOld(model: any, ranges: Uint32Array | null): boolean {
    const g = model?.geometry;
    if (!g || typeof g !== 'object' || g.quantized || !g.positions?.length || !g.indices?.length) return false;
    if (g.texCoords) return true;
    // One element's alone, wider than a quantized box: floats is its form.
    const [min, max] = boxOf(g.positions);
    if (quantizedFrameOf(min, max)) return true;
    for (let k = 3; ranges && k < ranges.length; k += 3) if (ranges[k] !== ranges[0]) return true;
    return false;
}

/** Whether any batch is in the form it was saved in before. */
export function hasOldBatches(saved: SavedBatches): boolean {
    return saved.models.some((m, i) => isOld(m, saved.ranges[i]));
}

/**
 * `saved` with every batch in the form it is saved in now. A batch comes back as one or more, each with its own
 * material; elements, their order and their colours are unchanged. What it is given is left as it was.
 */
export function upgradeBatches(saved: SavedBatches): SavedBatches {
    const models: any[] = [], ranges: (Uint32Array | null)[] = [], colors: (Uint32Array | null)[] = [];
    saved.models.forEach((model, i) => {
        const triples = saved.ranges[i], own = saved.colors?.[i] ?? null;
        const parts = isOld(model, triples) && triples ? split(model.geometry, triples, own) : null;
        if (!parts) { models.push(model); ranges.push(triples); colors.push(own); return; }
        for (const part of parts) {
            models.push({ ...model, geometry: batchGeometry(part) });
            ranges.push(part.ranges);
            colors.push(own ? part.colors : null);
        }
    });
    return { models, ranges, colors: saved.colors ? colors : null };
}

/** The batches of one saved batch, or null when its ranges do not cover it (a batch no import makes: left as it is). */
function split(g: any, ranges: Uint32Array, colors: Uint32Array | null): ElementBatch[] | null {
    const positions = f32(g.positions), normals = g.normals?.length === positions.length ? f32(g.normals) : new Float32Array(positions.length);
    const source: ArrayLike<number> = g.indices;
    let covered = 0;
    for (let k = 0; k < ranges.length; k += 3) {
        if (ranges[k + 1] !== covered) return null;
        covered += ranges[k + 2];
    }
    if (covered !== source.length) return null;
    const batcher = new ElementBatcher();
    const vertices = positions.length / 3;
    // Each source vertex's place in the piece being gathered, told apart from an earlier piece's by `stamp`.
    const place = new Uint32Array(vertices), stamp = new Uint32Array(vertices);
    for (let k = 0; k < ranges.length; k += 3) {
        const start = ranges[k + 1], count = ranges[k + 2], mark = k / 3 + 1;
        const indices = new Uint32Array(count), from = new Uint32Array(count);
        let n = 0;
        for (let j = 0; j < count; j++) {
            const v = source[start + j];
            if (!(v < vertices)) return null;
            if (stamp[v] !== mark) { stamp[v] = mark; place[v] = n; from[n++] = v; }
            indices[j] = place[v];
        }
        const p = new Float32Array(n * 3), q = new Float32Array(n * 3);
        for (let v = 0; v < n; v++) for (let a = 0; a < 3; a++) { p[v * 3 + a] = positions[from[v] * 3 + a]; q[v * 3 + a] = normals[from[v] * 3 + a]; }
        // Opaque to the batcher whatever its alpha: the batch it came from says how see-through it is drawn.
        const word = colors && k / 3 < colors.length ? colors[k / 3] : packColor([0.8, 0.8, 0.8, 1]);
        batcher.add({ element: ranges[k], color: [(word & 255) / 255, ((word >>> 8) & 255) / 255, ((word >>> 16) & 255) / 255, 1], positions: p, normals: q, indices });
    }
    const out = batcher.finish();
    // The colours' own alpha again: one batch is one opacity, so any of its words has it.
    if (colors?.length) { const alpha = colors[0] & 0xff000000; for (const b of out) for (let c = 0; c < b.colors.length; c++) b.colors[c] = ((b.colors[c] & 0x00ffffff) | alpha) >>> 0; }
    return out;
}

const f32 = (a: ArrayLike<number>): Float32Array => (a instanceof Float32Array ? a : Float32Array.from(a));

function boxOf(p: ArrayLike<number>): [number[], number[]] {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < p.length; i++) { const a = i % 3; if (p[i] < min[a]) min[a] = p[i]; if (p[i] > max[a]) max[a] = p[i]; }
    return [min, max];
}
