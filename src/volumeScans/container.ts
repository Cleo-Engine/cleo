// A Volume Scan asset's payload: a 3D grid of values (a CT or MRI scan, an industrial scan, any sampled field), with
// an optional grid of labels on the same voxels (organs, parts), kept in one container file
// (src/core/assets/payloadContainer.ts) and read a part at a time.
//
// The parts, in order (volumeParts gives their numbers):
//   bricks       u8 x4 per brick of VOLUME_BRICK^3 voxels: the least and the most value in it (and one voxel round it,
//                for the filtering), 0..255 of the stored 0..1, rounded outward; 255 when any voxel in it is labelled;
//                0. The renderer skips bricks nothing visible can be in.
//   pick values  the pick grid's values (at most PICK_MAX a side, a coarser copy of the scan when it is larger), in
//                the stored precision: what picking and sampling on the CPU read
//   pick labels  the pick grid's labels, u8 (only when the scan has labels)
//   value slabs  VOLUME_SLAB slices (z) a part, x fastest then y, in the stored precision
//   label slabs  the same slices' labels, u8 (only when the scan has labels)
//
// Stored values are the scan's values scaled into 0..1 over valueMin..valueMax: binary16 halves at precision 16 (11
// significant bits: a CT's 4,096 units in steps of 2 at most), bytes at precision 8.
//
// Pure data and arithmetic: the import worker writes it, the engine reads it.

/** The container magic of a volume payload. */
export const VOLUME_MAGIC = 'CLEOVOL1';
/** The payload's format version. */
export const VOLUME_VERSION = 1;
/** Slices (z) a value or label part holds. */
export const VOLUME_SLAB = 8;
/** Voxels a side of an empty-space brick. */
export const VOLUME_BRICK = 8;
/** The most voxels a side of the pick grid. */
export const PICK_MAX = 256;
/** Bins of the value histogram, over valueMin..valueMax. */
export const HISTOGRAM_BINS = 256;
/** The most labels a scan carries (they are stored as bytes; 0 is "no label"). */
export const MAX_LABEL = 255;

export type VolumePrecision = 16 | 8;

/** A label of the scan: a structure (an organ, a part), its voxels marked with `value`. */
export interface VolumeLabel {
    value: number;
    name: string;
    /** Linear RGB, 0..1 (as every colour property is). */
    colour: [number, number, number];
}

/** A brightness and contrast window the file suggested: values centre - width/2 .. centre + width/2 span black to white. */
export interface VolumeWindow {
    name: string;
    centre: number;
    width: number;
}

/** The header of a volume payload. */
export interface VolumeHeader {
    version: number;
    /** Voxels along the grid's i, j, k (x fastest in memory, then y, then z). */
    dims: [number, number, number];
    /** Millimetres between voxel centres along i, j, k. */
    spacing: [number, number, number];
    /**
     * The unit box (texture coordinates less 0.5, so -0.5..0.5 on each axis) to the node's local frame, metres,
     * column-major 4x4: life size, the patient's head up (+Y), face toward +Z and left toward +X, the box's centre at
     * the origin.
     */
    boxToLocal: number[];
    /** Voxel index (i, j, k) to the patient's frame in millimetres (x left, y back, z up), column-major 4x4. */
    toPatient: number[];
    /** What made the scan: 'CT', 'MR', ... ('' when the file did not say). */
    modality: string;
    /** The values' unit ('HU' for a CT; '' when they have none). */
    unit: string;
    /** The values stored 0 and 1 stand for. */
    valueMin: number;
    valueMax: number;
    precision: VolumePrecision;
    /** Voxels per value bin, HISTOGRAM_BINS bins over valueMin..valueMax. */
    histogram: number[];
    /** The windows the file suggested (may be none). */
    windows: VolumeWindow[];
    /** The window a new node starts with (the file's first, else one fitted to the values). */
    defaultWindow: { centre: number; width: number };
    /** The value a new node's surface starts at. */
    defaultIso: number;
    /** The labels the scan carries (none when it has no label grid). */
    labels: VolumeLabel[];
    hasLabels: boolean;
    /** Bricks a side of the empty-space grid. */
    bricks: [number, number, number];
    /** Voxels a side of the pick grid. */
    pickDims: [number, number, number];
}

/** The part numbers of a header's parts. */
export interface VolumeParts {
    bricks: number;
    pickValues: number;
    /** -1 when the scan has no labels. */
    pickLabels: number;
    /** The first value slab; slab s is part valueSlabs + s. */
    valueSlabs: number;
    /** The first label slab, -1 when the scan has no labels. */
    labelSlabs: number;
    slabCount: number;
    total: number;
}

export function volumeParts(header: Pick<VolumeHeader, 'dims' | 'hasLabels'>): VolumeParts {
    const slabCount = Math.ceil(header.dims[2] / VOLUME_SLAB);
    const labels = header.hasLabels;
    const pickLabels = labels ? 2 : -1;
    const valueSlabs = labels ? 3 : 2;
    const labelSlabs = labels ? valueSlabs + slabCount : -1;
    return { bricks: 0, pickValues: 1, pickLabels, valueSlabs, labelSlabs, slabCount, total: valueSlabs + slabCount * (labels ? 2 : 1) };
}

/** Slices in slab `s` of a grid `depth` slices deep. */
export function slabSlices(depth: number, s: number): number {
    return Math.max(0, Math.min(VOLUME_SLAB, depth - s * VOLUME_SLAB));
}

/** Bytes a voxel takes at `precision`. */
export function voxelBytes(precision: VolumePrecision): number {
    return precision === 16 ? 2 : 1;
}

/** The brick grid of a scan of `dims`. */
export function brickDims(dims: readonly number[]): [number, number, number] {
    return [Math.ceil(dims[0] / VOLUME_BRICK), Math.ceil(dims[1] / VOLUME_BRICK), Math.ceil(dims[2] / VOLUME_BRICK)];
}

/** The pick grid of a scan of `dims`: each side at most PICK_MAX, the shape kept. */
export function pickDimsOf(dims: readonly number[]): [number, number, number] {
    const scale = Math.min(1, PICK_MAX / Math.max(dims[0], dims[1], dims[2]));
    return [0, 1, 2].map(a => Math.max(1, Math.round(dims[a] * scale))) as [number, number, number];
}

/** Whether `header` is a volume header this engine reads. */
export function isVolumeHeader(header: unknown): header is VolumeHeader {
    const h = header as VolumeHeader | null;
    const triple = (v: unknown) => Array.isArray(v) && v.length === 3 && v.every(x => typeof x === 'number' && x > 0 && Number.isFinite(x));
    return !!h && typeof h === 'object' && h.version === VOLUME_VERSION
        && triple(h.dims) && triple(h.spacing) && triple(h.bricks) && triple(h.pickDims)
        && Array.isArray(h.boxToLocal) && h.boxToLocal.length === 16
        && (h.precision === 16 || h.precision === 8)
        && typeof h.valueMin === 'number' && typeof h.valueMax === 'number' && h.valueMax >= h.valueMin
        && Array.isArray(h.histogram) && Array.isArray(h.windows) && Array.isArray(h.labels)
        && typeof h.hasLabels === 'boolean' && !!h.defaultWindow && typeof h.defaultIso === 'number';
}

/** A header from an older format: read no further, the scan has to be imported again. */
export function isOldVolumeHeader(header: unknown): boolean {
    const h = header as VolumeHeader | null;
    return !!h && typeof h === 'object' && typeof h.version === 'number' && h.version < VOLUME_VERSION;
}

/** The stored 0..1 a real value stands at. */
export function normalizedOf(header: Pick<VolumeHeader, 'valueMin' | 'valueMax'>, value: number): number {
    const span = header.valueMax - header.valueMin;
    return span > 0 ? (value - header.valueMin) / span : 0;
}

/** The real value a stored 0..1 stands for. */
export function realValueOf(header: Pick<VolumeHeader, 'valueMin' | 'valueMax'>, normalized: number): number {
    return header.valueMin + normalized * (header.valueMax - header.valueMin);
}

// --- The frames --------------------------------------------------------------------------------------------------

/**
 * The patient's frame (millimetres: x toward the left, y toward the back, z toward the head) to Cleo's (metres: the
 * left +X, the head +Y, the face +Z), column-major 4x4. A front view then shows the patient as a radiologist reads
 * them: their left on the viewer's right.
 */
export const PATIENT_TO_CLEO: readonly number[] = [
    0.001, 0, 0, 0,
    0, 0, -0.001, 0,
    0, 0.001, 0, 0,
    0, 0, 0, 1,
];

/** a * b, column-major 4x4. */
export function mul4(a: readonly number[], b: readonly number[]): number[] {
    const out = new Array<number>(16);
    for (let c = 0; c < 4; c++) {
        for (let r = 0; r < 4; r++) {
            out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
        }
    }
    return out;
}

/** Point `p` through column-major 4x4 `m`. */
export function transformPoint(m: readonly number[], p: readonly number[]): [number, number, number] {
    return [
        m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
        m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
        m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
    ];
}

/** The inverse of an affine column-major 4x4 (its last row 0 0 0 1), or null when it is singular. */
export function invertAffine(m: readonly number[]): number[] | null {
    const a = m[0], b = m[4], c = m[8], d = m[1], e = m[5], f = m[9], g = m[2], h = m[6], i = m[10];
    const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
    const det = a * A + b * B + c * C;
    if (!(Math.abs(det) > 1e-30)) return null;
    const k = 1 / det;
    const r = [
        A * k, (-(b * i - c * h)) * k, (b * f - c * e) * k,
        B * k, (a * i - c * g) * k, (-(a * f - c * d)) * k,
        C * k, (-(a * h - b * g)) * k, (a * e - b * d) * k,
    ];
    // Rows of the 3x3 inverse are r[0..2], r[3..5], r[6..8]; written column-major.
    const out = [
        r[0], r[3], r[6], 0,
        r[1], r[4], r[7], 0,
        r[2], r[5], r[8], 0,
        0, 0, 0, 1,
    ];
    const t = transformPoint(out, [m[12], m[13], m[14]]);
    out[12] = -t[0]; out[13] = -t[1]; out[14] = -t[2];
    return out;
}

/**
 * The unit box (texture coordinates less 0.5) of a grid of `dims` whose voxel indices go to the patient's frame
 * through `toPatient`, to the node's local frame: Cleo's axes, metres, the box's centre at the origin.
 */
export function boxToLocalOf(dims: readonly number[], toPatient: readonly number[]): number[] {
    // Box -0.5..0.5 to voxel index: i = (b + 0.5) * n - 0.5 (a voxel's centre is at texture coordinate (i + 0.5) / n).
    const boxToVoxel = [
        dims[0], 0, 0, 0,
        0, dims[1], 0, 0,
        0, 0, dims[2], 0,
        (dims[0] - 1) / 2, (dims[1] - 1) / 2, (dims[2] - 1) / 2, 1,
    ];
    const m = mul4(PATIENT_TO_CLEO, mul4(toPatient, boxToVoxel));
    // Centred: the box's centre (box origin) moves to the local origin.
    m[12] = 0; m[13] = 0; m[14] = 0;
    return m;
}

/** The local box a header's grid fills: the eight corners of its unit box, min and max. */
export function localBounds(boxToLocal: readonly number[]): { min: [number, number, number]; max: [number, number, number] } {
    const min: [number, number, number] = [Infinity, Infinity, Infinity];
    const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    for (let c = 0; c < 8; c++) {
        const p = transformPoint(boxToLocal, [c & 1 ? 0.5 : -0.5, c & 2 ? 0.5 : -0.5, c & 4 ? 0.5 : -0.5]);
        for (let a = 0; a < 3; a++) { min[a] = Math.min(min[a], p[a]); max[a] = Math.max(max[a], p[a]); }
    }
    return { min, max };
}

// --- Labels --------------------------------------------------------------------------------------------------------

/** Colours handed to labels a file names none for (display-encoded): distinct, and readable on grey. */
const LABEL_PALETTE: readonly [number, number, number][] = [
    [0.90, 0.30, 0.25], [0.30, 0.65, 0.90], [0.35, 0.80, 0.40], [0.95, 0.75, 0.25], [0.70, 0.45, 0.85],
    [0.95, 0.55, 0.70], [0.30, 0.80, 0.75], [0.85, 0.60, 0.35], [0.60, 0.75, 0.30], [0.55, 0.55, 0.95],
    [0.90, 0.40, 0.60], [0.45, 0.70, 0.55], [0.80, 0.80, 0.45], [0.50, 0.40, 0.70], [0.95, 0.65, 0.50],
];

/** A colour for label `value` (linear RGB), picked from a palette of distinct ones. */
export function labelColour(value: number): [number, number, number] {
    const c = LABEL_PALETTE[(Math.max(1, Math.round(value)) - 1) % LABEL_PALETTE.length];
    return [srgbToLinear(c[0]), srgbToLinear(c[1]), srgbToLinear(c[2])];
}

/** A display-encoded (sRGB) channel, 0..1, as linear light. */
export function srgbToLinear(c: number): number {
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** A linear channel, 0..1, display-encoded (sRGB). */
export function linearToSrgb(c: number): number {
    const v = Math.min(1, Math.max(0, c));
    return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}
