// An Element Model batch's vertex as the GPU holds it: twelve bytes, its position in 16 bits an axis across the batch
// and its normal in 8, where floats take twenty-four (docs/design/element-models-at-scale.md).
//
//   bytes 0..8    unorm16x4: the position over QuantizedFrame.size from its origin (the fourth is unused)
//   bytes 8..12   snorm8x4: the normal (the fourth is unused)
//
// One size for the three axes, so reading a position back is an offset and a UNIFORM scale: those go into the matrix a
// draw carries its vertices by (ModelNode.vertexTransform), and no program needs to know. Normals pass through a uniform
// scale unchanged.
//
// The step is a power of two and the origin a whole number of steps, so batches of one step share one grid: vertices
// that met across two batches still meet. At the coarsest step (2^-10 m) a position is off by half a millimetre at most;
// a batch too wide for that keeps its floats. Pure: no engine, no GL.

/** Where a batch's quantized positions lie: position = origin + value * size, value 0..1. */
export interface QuantizedFrame {
    readonly origin: readonly [number, number, number];
    readonly size: number;
}

/** Bytes a quantized vertex takes. */
export const QUANTIZED_VERTEX_BYTES = 12;
/** The coarsest step, in metres: positions are off by half of it at most. */
export const MAX_QUANTIZED_STEP = 2 ** -10;
/** The finest: below this, float32 positions tens of metres from the origin hold no more. */
const MIN_QUANTIZED_STEP = 2 ** -18;
/** Steps across a batch, one fewer than 16 bits hold: the origin is rounded down to the grid. */
const STEPS = 65534;
/** The widest a batch can be, in metres, to be quantized. The batcher splits to it (batchElements.ts). */
export const MAX_QUANTIZED_EXTENT = STEPS * MAX_QUANTIZED_STEP;

/** The frame a box's positions are quantized in, or null when it is too wide (or not a box). */
export function quantizedFrameOf(min: ArrayLike<number>, max: ArrayLike<number>): QuantizedFrame | null {
    let extent = 0;
    for (let a = 0; a < 3; a++) {
        const side = max[a] - min[a];
        // Side by side, not the longest alone: an empty or broken box has a side below zero, or none (NaN).
        if (!(side >= 0 && side <= MAX_QUANTIZED_EXTENT)) return null;
        if (side > extent) extent = side;
    }
    let step = MAX_QUANTIZED_STEP;
    while (step > MIN_QUANTIZED_STEP && extent <= STEPS * (step / 2)) step /= 2;
    const at = (v: number) => Math.floor(v / step) * step;
    return { origin: [at(min[0]), at(min[1]), at(min[2])], size: step * 65535 };
}

/** A saved batch's geometry with its vertices quantized (batchGeometry.ts). */
export interface QuantizedBatchGeometry {
    /** The vertices, twelve bytes each (see the header). */
    quantized: Uint8Array;
    /** Where they lie (QuantizedFrame). */
    origin: [number, number, number];
    size: number;
    indices: Uint32Array | Uint16Array;
}

/** Whether `g` (a saved model's `geometry`) holds quantized vertices. */
export function isQuantizedGeometry(g: any): g is QuantizedBatchGeometry {
    return !!g && typeof g === 'object' && g.quantized instanceof Uint8Array && Array.isArray(g.origin) && g.origin.length === 3
        && typeof g.size === 'number' && g.size > 0;
}

/** Vertex `v` of quantized `vertices` (their 16-bit words) into `out` at `at`, in model space. */
export function readQuantizedPosition(words: Uint16Array, frame: QuantizedFrame, v: number, out: { [i: number]: number }, at = 0): void {
    const step = frame.size / 65535, w = v * 6;
    out[at] = frame.origin[0] + words[w] * step;
    out[at + 1] = frame.origin[1] + words[w + 1] * step;
    out[at + 2] = frame.origin[2] + words[w + 2] * step;
}

/** The positions of quantized vertices, in model space again. */
export function dequantizePositions(bytes: Uint8Array, frame: QuantizedFrame): Float32Array {
    const words = new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength >> 1);
    const count = bytes.byteLength / QUANTIZED_VERTEX_BYTES, out = new Float32Array(count * 3);
    for (let v = 0; v < count; v++) readQuantizedPosition(words, frame, v, out, v * 3);
    return out;
}

/** Their normals, unit again. */
export function dequantizeNormals(bytes: Uint8Array): Float32Array {
    const n = new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const count = bytes.byteLength / QUANTIZED_VERTEX_BYTES, out = new Float32Array(count * 3);
    for (let i = 0, b = 8; i < out.length; i += 3, b += QUANTIZED_VERTEX_BYTES) {
        const k = 1 / (Math.hypot(n[b], n[b + 1], n[b + 2]) || 1);
        out[i] = n[b] * k; out[i + 1] = n[b + 1] * k; out[i + 2] = n[b + 2] * k;
    }
    return out;
}

/** The vertices of a batch, quantized in `frame`, ready to upload (as words: three a vertex). */
export function quantizeVertices(positions: ArrayLike<number>, normals: ArrayLike<number>, frame: QuantizedFrame): Float32Array {
    const count = positions.length / 3;
    const buffer = new ArrayBuffer(count * QUANTIZED_VERTEX_BYTES);
    const p = new Uint16Array(buffer), n = new Int8Array(buffer);
    const step = frame.size / 65535, [ox, oy, oz] = frame.origin;
    const unit = (v: number) => (v <= 0 ? 0 : v >= 65535 ? 65535 : Math.round(v));
    for (let v = 0, i = 0, w = 0, b = 8; v < count; v++, i += 3, w += 6, b += 12) {
        p[w] = unit((positions[i] - ox) / step);
        p[w + 1] = unit((positions[i + 1] - oy) / step);
        p[w + 2] = unit((positions[i + 2] - oz) / step);
        // Made unit first: a file's normal can be of any length, and eight bits need all of theirs.
        const x = normals[i] || 0, y = normals[i + 1] || 0, z = normals[i + 2] || 0;
        const k = 127 / (Math.hypot(x, y, z) || 1);
        n[b] = Math.round(x * k); n[b + 1] = Math.round(y * k); n[b + 2] = Math.round(z * k);
    }
    return new Float32Array(buffer);
}
